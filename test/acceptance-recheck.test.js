"use strict";

// Run from a Conductor checkout with `node --test <path-to-this-file>`.
// Only local temporary repositories and the project's mock worker are used.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const cp = require("node:child_process");
const { once } = require("node:events");

const repo = path.resolve(process.env.CONDUCTOR_REPO || process.cwd());
const source = (name) => path.join(repo, "src", name);
const fixture = path.join(repo, "test", "fixtures", "mock-codex.mjs");
assert.ok(fs.existsSync(fixture), "Run from the Conductor repo root or set CONDUCTOR_REPO.");
const { TaskStore } = require(source("store"));
const { TaskManager } = require(source("task-manager"));
const { createConductorServer } = require(source("server"));
const { evaluateCostComparison } = require(source("telemetry"));
const { snapshotGitWorkspace, computeGitDelta, captureTaskDiffSnapshot } = require(source("git-audit"));

// The Node test runner executes this file in a separate process.
process.env.GIT_CONFIG_GLOBAL = process.platform === "win32" ? "NUL" : os.devNull;
process.env.GIT_CONFIG_NOSYSTEM = "1";
for (const key of ["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE", "GIT_COMMON_DIR"]) delete process.env[key];

function scratch(t) {
  const parent = path.resolve(os.tmpdir());
  const folder = fs.mkdtempSync(path.join(parent, "cc-extra-"));
  t.after(() => {
    assert.equal(path.dirname(path.resolve(folder)), parent);
    assert.match(path.basename(folder), /^cc-extra-[a-z0-9]+$/i);
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  return folder;
}

function init(folder, name = "repo") {
  const cwd = path.join(folder, name);
  fs.mkdirSync(cwd);
  const git = (...args) => cp.execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=t@example.invalid",
    "-c", "commit.gpgSign=false", ...args], { cwd, encoding: "utf8", stdio: "pipe", windowsHide: true }).trim();
  const write = (text, file = "work.txt") => fs.writeFileSync(path.join(cwd, file), text, "utf8");
  git("init", "-q", "-b", "main");
  git("config", "core.autocrlf", "false");
  write("original\n");
  git("add", "--", "work.txt");
  git("commit", "-qm", "initial");
  return { cwd, git, write };
}

function harness(folder, options = {}) {
  const store = new TaskStore({ dataDir: path.join(folder, "data"), saveDelayMs: 0 });
  const log = path.join(folder, "mock.jsonl");
  const launches = [];
  const manager = new TaskManager({ store, ...options,
    resolver: () => ({ ok: true, executable: process.execPath, spawnCommand: process.execPath,
      spawnPrefixArgs: [fixture], needsShellFallback: false, source: "test-mock" }),
    spawnFn(cmd, args, opts) {
      assert.equal(cmd, process.execPath);
      assert.equal(args[0], fixture);
      launches.push(opts.cwd);
      return cp.spawn(cmd, args, { ...opts, env: { ...opts.env, MOCK_CODEX_LOG_ARGS: log } });
    },
  });
  const prompt = () => fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, "utf8").trim().split("\n").at(-1)).stdinPrompt : "";
  return { manager, store, launches, prompt };
}

async function mcpReview(t, prepare) {
  const folder = scratch(t);
  const work = init(folder);
  const scope = prepare(work) || {};
  const { store, manager, launches, prompt } = harness(folder);
  const api = createConductorServer({ store, taskManager: manager, autoCheckUpdates: false,
    healthInspector: async () => ({ ok: true }) });
  let id = 0;
  async function rpc(method, params) {
    const r = await api.handleMessage({ jsonrpc: "2.0", id: ++id, method, params });
    assert.ok(r.result, JSON.stringify(r.error));
    return r.result;
  }
  const call = (name, args) => rpc("tools/call", { name, arguments: args });
  try {
    await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    assert.ok(!(await call("codex_set_collab_mode", { enabled: true })).isError);
    const result = await call("codex_review", { cwd: work.cwd, mode: "structured", syncWaitMs: 15000, ...scope });
    if (result.isError) return { result, launches };
    const task = result.structuredContent?.task;
    assert.equal(task?.status, "completed", task?.error);
    const status = await call("codex_status", { taskId: task.taskId });
    assert.deepEqual(status.structuredContent?.task?.reviewAcceptance, task.reviewAcceptance);
    assert.deepEqual(status.structuredContent?.task?.reviewCoverage, task.reviewCoverage);
    const { status: coverage, complete, untrackedFiles } = task.reviewCoverage;
    const { approved } = task.reviewAcceptance;
    const input = prompt();
    t.diagnostic(JSON.stringify({ coverage, complete, approved, untrackedFiles,
      hasPatch: /^diff --git /m.test(input), includesNewText: input.includes(NEW_TEXT) }));
    return { result, launches, input, coverage, complete, approved, untrackedFiles };
  } finally {
    await api.close();
  }
}

const NEW_TEXT = "NEW_CONTENT_2938_omitted_if_filename_only";
function checkBlocked(r) {
  assert.ok(!r.result.isError, r.result.content?.[0]?.text);
  assert.deepEqual([r.complete, r.approved], [false, false]);
  assert.notEqual(r.coverage, "full");
}

test("R01 control - a missing branch is rejected before launch", async (t) => {
  const r = await mcpReview(t, () => ({ baseBranch: "missing-branch" }));
  assert.equal(r.result.isError, true);
  assert.match(r.result.content[0].text, /baseBranch|ref|branch/i);
  assert.equal(r.launches.length, 0);
});

test("R01 control - a clean workspace cannot pass", async (t) => {
  checkBlocked(await mcpReview(t, () => ({})));
});

test("R01 control - names alone cannot pass", async (t) => {
  const r = await mcpReview(t, ({ write }) => write(NEW_TEXT, "new.js"));
  if (!r.input.includes(NEW_TEXT)) checkBlocked(r);
  assert.ok(r.untrackedFiles.includes("new.js"));
});

test("R01 control - a real commit ignores unrelated working-tree files", async (t) => {
  const r = await mcpReview(t, ({ write, git }) => {
    write("changed_by_commit\n");
    git("commit", "-qam", "changed");
    write(NEW_TEXT, "outside.js");
    return { commitSha: git("rev-parse", "HEAD") };
  });
  assert.match(r.input, /^\+changed_by_commit$/m);
  assert.equal(r.input.includes(NEW_TEXT), false);
  assert.deepEqual([r.coverage, r.complete, r.approved], ["full", true, true]);
});

test("E1 R01-C - commit metadata alone is not a patch", async (t) => {
  const r = await mcpReview(t, ({ git }) => {
    git("commit", "--allow-empty", "-qm", "empty");
    assert.equal(git("diff", "HEAD^", "HEAD"), "");
    return { commitSha: git("rev-parse", "HEAD") };
  });
  assert.doesNotMatch(r.input, /^diff --git /m);
  checkBlocked(r);
});

test("E2 R01-C - tracked edits cannot mask name-only untracked files", async (t) => {
  const r = await mcpReview(t, ({ write }) => {
    write("changed_in_workspace\n");
    write(NEW_TEXT, "new.js");
  });
  assert.match(r.input, /^\+changed_in_workspace$/m);
  assert.ok(r.untrackedFiles.includes("new.js"));
  if (!r.input.includes(NEW_TEXT)) checkBlocked(r);
});

// Hold the real workspace lock in another Node process until the read finishes.
async function holdWorkspace(cwd) {
  const helper = `
    const { acquireWorkspaceLock } = require(process.argv[1]);
    acquireWorkspaceLock(process.cwd(), {taskId: 'other-instance'}).then(lock => {
      const release = () => { lock.release(); process.exit(0); };
      process.stdin.once('end', release).resume();
      setTimeout(release, 45000);
      process.stdout.write(lock.acquired ? 'ready' : 'failed');
    }).catch(e => { console.error(e); process.exit(1); });`;
  const proc = cp.spawn(process.execPath, ["-e", helper, source("file-lock")], {
    cwd, windowsHide: true, stdio: ["pipe", "pipe", "inherit"],
  });
  const exited = once(proc, "exit");
  const ready = await Promise.race([once(proc.stdout, "data").then(([b]) => String(b)), exited.then(() => "exited")]);
  if (ready !== "ready") proc.stdin.end();
  assert.equal(ready, "ready");
  return async () => { proc.stdin.end(); await exited; };
}

test("E3 R02/R04 - waiting for an external lock leaves capacity for unrelated reads", async (t) => {
  const folder = scratch(t);
  const a = init(folder, "a"), b = init(folder, "b");
  let reachedLock;
  const ready = new Promise(resolve => { reachedLock = resolve; });
  // The lock path resolver reads the Git directory and the top-level path in parallel.
  let gotGitDir = false, roots = 0;
  const { manager, store, launches } = harness(folder, { maxConcurrent: 1, workspaceLockTimeoutMs: 30000,
    execFileFn(file, args, opts, cb) {
      return cp.execFile(file, args, opts, (...values) => {
        cb(...values);
        if (args.includes("--git-dir")) gotGitDir = true;
        if (args.includes("--show-toplevel")) roots++;
        if (gotGitDir && roots >= 2) setImmediate(reachedLock);
      });
    },
  });
  const release = await holdWorkspace(a.cwd);
  const dispatch = async (cwd, role) => {
    const task = await manager.dispatch({ cwd, role, prompt: "local fixture", reuseSession: false });
    await manager.waitForTasks({ taskIds: [task.taskId], timeoutMs: 15000 });
    return store.getTask(task.taskId).status;
  };
  const write = dispatch(a.cwd, "implementer").catch(e => String(e));
  let timeout, read, writeStatus;
  try {
    await Promise.race([ready, new Promise((_, reject) => {
      timeout = setTimeout(() => reject(Error("workspace lock resolution was not reached")), 10000);
    })]);
    const waiting = { launches: launches.length, activeSlots: manager.scheduler.activeSlotCount() };
    assert.equal(waiting.launches, 0);
    read = await dispatch(b.cwd, "reviewer").catch(e => String(e));
    t.diagnostic(JSON.stringify({ ...waiting, read }));
  } finally {
    clearTimeout(timeout);
    await release();
    writeStatus = await write;
  }
  assert.equal(writeStatus, "completed");
  assert.equal(read, "completed");
});

async function change(t, initial, final) {
  const { cwd, write } = init(scratch(t));
  if (initial != null) write(initial);
  const before = await snapshotGitWorkspace(cwd, cp.execFile, { capturePreexistingBaselines: true });
  write(final);
  const after = await snapshotGitWorkspace(cwd);
  const delta = await computeGitDelta(before, after);
  assert.ok(delta.available);
  return exec => captureTaskDiffSnapshot(before, after, delta, { taskId: "trial" }, exec);
}

test("R05 control - a tracked text change is captured", async (t) => {
  const snapshot = await (await change(t, null, "expected_delta\n"))();
  assert.equal(snapshot.complete, true);
  assert.match(snapshot.patch, /^\+expected_delta$/m);
});

test("E4 R05-B - a failed per-file Git diff must identify the omitted patch", async (t) => {
  const capture = await change(t, null, "expected_delta\n");
  let injected = 0;
  const snap = await capture((file, args, opts, cb) => {
    if (!args.includes("diff")) return cp.execFile(file, args, opts, cb);
    injected++;
    process.nextTick(cb, Object.assign(new Error("simulated diff failure"), { code: 128 }), "", "simulated failure");
  });
  assert.ok(injected > 0);
  t.diagnostic(JSON.stringify({ complete: snap.complete, incompleteFiles: snap.incompleteFiles, patch: snap.patch }));
  if (snap.available === false) return assert.ok(snap.reason || snap.reasonCode);
  assert.equal(snap.complete, false);
  assert.ok(snap.incompleteFiles.some(f => f.path === "work.txt" && f.reason));
  assert.doesNotMatch(snap.patch, /File mode or index metadata changed/);
});

test("E5 R05-B - preserve hunk content that resembles file headers", async (t) => {
  const capture = await change(t, "-- old item\n", "++ new item\n");
  const snap = await capture();
  t.diagnostic(JSON.stringify({ complete: snap.complete, patch: snap.patch }));
  assert.equal(snap.complete, true);
  assert.match(snap.patch, /^--- old item\r?\n\+\+\+ new item$/m);
});

function compare(sample) {
  return evaluateCostComparison({
    baseline: { repoStartRef: "base", taskSpec: "trial", model: "mock", reasoningEffort: "high",
      acceptanceCriteria: "tests", pricingBasis: "fixture USD" },
    direct: [{ passed: true, durationMs: 20, billingComplete: true, costs: { worker: 1 } }],
    conductor: [{ passed: true, durationMs: 20, ...sample }],
  });
}

test("R06 control - a documented zero charge and an explicitly incomplete bill are distinct", () => {
  const zero = compare({ billingComplete: true, costs: { worker: 0 } });
  assert.deepEqual([zero.reportable, zero.savingsPercent], [true, 100]);
  const missing = compare({ billingComplete: false, costs: { worker: 0 } });
  assert.deepEqual([missing.reportable, missing.savingsPercent], [false, null]);
});

test("E6 R06-E - an empty cost object cannot support a savings claim", (t) => {
  const { reportable, savingsPercent, conductor } = compare({ costs: {} });
  t.diagnostic(JSON.stringify({ reportable, savingsPercent, billingComplete: conductor.billingComplete }));
  assert.deepEqual([reportable, savingsPercent, conductor.billingComplete], [false, null, false]);
});
