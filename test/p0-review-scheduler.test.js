"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { execFile, execFileSync, spawn } = require("node:child_process");

const { TaskStore } = require("../src/store");
const { SharedSessionStore } = require("../src/shared-session");
const { TaskManager } = require("../src/task-manager");
const { createConductorServer } = require("../src/server");

const MOCK_CODEX = path.resolve(__dirname, "fixtures", "mock-codex.mjs");

function makeResolver() {
  return () => ({
    ok: true,
    executable: process.execPath,
    spawnCommand: process.execPath,
    spawnPrefixArgs: [MOCK_CODEX],
    needsShellFallback: false,
    source: "test-mock",
  });
}

function initGitRepo(dir, files = { "README.md": "hello\n" }) {
  fs.mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, windowsHide: true });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: dir, windowsHide: true });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir, windowsHide: true });
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, "utf8");
  }
  execFileSync("git", ["add", "."], { cwd: dir, windowsHide: true });
  execFileSync("git", ["commit", "-m", "initial"], { cwd: dir, windowsHide: true });
}

function createFakeChild(opts = {}) {
  const child = new EventEmitter();
  child.pid = opts.pid || Math.floor(20000 + Math.random() * 10000);
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.stdinChunks = [];
  child.stdin.on("data", (c) => child.stdinChunks.push(Buffer.from(c)));
  child.killed = false;
  child.kill = () => {
    child.killed = true;
    return true;
  };
  child.getStdinText = () => Buffer.concat(child.stdinChunks).toString("utf8");
  return child;
}

function waitTick(ms = 20) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cleanupDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 12, retryDelay: 80 });
  } catch {
    // Ignore Windows transient antivirus/git handle locks on temp dir cleanup
  }
}

function createControllableHarness(tmpDir, { maxConcurrent = 4, execFileFn } = {}) {
  const store = new TaskStore({ dataDir: path.join(tmpDir, "data"), saveDelayMs: 0 });
  /** @type {Array<{ child: any, args: string[], cwd: string, startedAt: number, finishedAt: number | null }>} */
  const launches = [];
  let active = 0;
  let peak = 0;
  let nextPid = 41000;

  const spawnFn = (_cmd, args, opts) => {
    const child = createFakeChild({ pid: nextPid++ });
    const rec = { child, args: args.slice(), cwd: opts.cwd, startedAt: Date.now(), finishedAt: null };
    launches.push(rec);
    active += 1;
    if (active > peak) peak = active;

    let released = false;
    const markDone = () => {
      if (released) return;
      released = true;
      active -= 1;
      rec.finishedAt = Date.now();
    };
    child.once("close", markDone);
    child.once("error", markDone);

    child.finish = ({ code = 0, lastMessage = "ok", threadId = `th_${rec.child.pid}` } = {}) => {
      const outIdx = args.indexOf("-o");
      if (outIdx >= 0 && args[outIdx + 1]) {
        fs.mkdirSync(path.dirname(args[outIdx + 1]), { recursive: true });
        fs.writeFileSync(args[outIdx + 1], lastMessage, "utf8");
      }
      child.stdout.write(`${JSON.stringify({ type: "thread.started", thread_id: threadId })}\n`);
      child.stdout.write(`${JSON.stringify({ type: "turn.completed", usage: { input_tokens: 100, cached_input_tokens: 20, output_tokens: 10 } })}\n`);
      child.stdout.end();
      child.stderr.end();
      child.emit("close", code, null);
    };
    return child;
  };

  const manager = new TaskManager({
    store,
    resolver: makeResolver(),
    spawnFn,
    execFileFn: execFileFn || execFile,
    maxConcurrent,
  });
  manager._killProcessTree = async (_pid, child) => {
    if (child && typeof child.kill === "function") child.kill("SIGTERM");
  };

  return {
    store,
    manager,
    launches,
    getActive: () => active,
    getPeak: () => peak,
  };
}

// =========================================================================
// R01: Structured review input validation, coverage gating, result schema
// =========================================================================

test("R01-A: invalid baseBranch and invalid commitSha return isError, never spawn executor, and never approve", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-r01a-"));
  const repoDir = path.join(tmpDir, "repo");
  initGitRepo(repoDir);

  const store = new TaskStore({ dataDir: path.join(tmpDir, "data"), saveDelayMs: 0 });
  store.setCollaborationEnabled(true);
  let spawnCount = 0;
  const taskManager = new TaskManager({
    store,
    resolver: makeResolver(),
    spawnFn(...args) {
      spawnCount += 1;
      return spawn(...args);
    },
  });
  const server = createConductorServer({
    store,
    taskManager,
    autoCheckUpdates: false,
    healthInspector: async () => ({ ok: true }),
  });

  try {
    const badBranch = await server.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "codex_review",
        arguments: { cwd: repoDir, mode: "structured", baseBranch: "no-such-branch-999" },
      },
    });
    assert.equal(badBranch.result.isError, true, "nonexistent baseBranch must return isError=true");
    assert.match(badBranch.result.content[0].text, /baseBranch|branch|ref|invalid|not found/i);
    assert.equal(spawnCount, 0, "executor must not spawn on invalid baseBranch");

    const badCommit = await server.handleMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "codex_review",
        arguments: { cwd: repoDir, mode: "structured", commitSha: "deadbeef1234567890" },
      },
    });
    assert.equal(badCommit.result.isError, true, "nonexistent commitSha must return isError=true");
    assert.match(badCommit.result.content[0].text, /commitSha|commit|ref|invalid|not found/i);
    assert.equal(spawnCount, 0, "executor must not spawn on invalid commitSha");

    // Verify no task in store carries an approve verdict
    for (const t of store.listTasks({ limit: 20 })) {
      assert.notEqual(t.status, "completed");
      assert.equal(t.reviewResult, null);
    }
  } finally {
    await server.close();
    cleanupDir(tmpDir);
  }
});

test("R01-B: distinguishes git timeout, maxBuffer overflow, and non-repo directory with 0 spawns", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-r01b-"));
  const nonRepoDir = path.join(tmpDir, "plain-dir");
  fs.mkdirSync(nonRepoDir, { recursive: true });
  const repoDir = path.join(tmpDir, "repo");
  initGitRepo(repoDir);

  // 1. Non-git directory
  {
    const h = createControllableHarness(path.join(tmpDir, "h1"));
    await assert.rejects(
      h.manager.review({ cwd: nonRepoDir, mode: "structured" }),
      /not a git repository/i
    );
    assert.equal(h.launches.length, 0);
  }

  // 2. Simulated git timeout
  {
    const timeoutExec = (_cmd, args, _opts, cb) => {
      if (args.includes("--is-inside-work-tree")) {
        cb(null, "true\n", "");
        return;
      }
      if (args.includes("rev-parse") && args.includes("--verify")) {
        cb(null, "abc123\n", "");
        return;
      }
      const err = new Error("Command timed out");
      /** @type {any} */ (err).killed = true;
      /** @type {any} */ (err).signal = "SIGTERM";
      cb(err, "", "");
    };
    const h = createControllableHarness(path.join(tmpDir, "h2"), { execFileFn: timeoutExec });
    await assert.rejects(
      h.manager.review({ cwd: repoDir, mode: "structured" }),
      /timed? ?out/i
    );
    assert.equal(h.launches.length, 0);
  }

  // 3. Simulated maxBuffer overflow
  {
    const overflowExec = (_cmd, args, _opts, cb) => {
      if (args.includes("--is-inside-work-tree")) {
        cb(null, "true\n", "");
        return;
      }
      if (args.includes("rev-parse") && args.includes("--verify")) {
        cb(null, "abc123\n", "");
        return;
      }
      const err = new Error("stdout maxBuffer length exceeded");
      /** @type {any} */ (err).code = "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
      cb(err, "", "");
    };
    const h = createControllableHarness(path.join(tmpDir, "h3"), { execFileFn: overflowExec });
    await assert.rejects(
      h.manager.review({ cwd: repoDir, mode: "structured" }),
      /maxBuffer|buffer/i
    );
    assert.equal(h.launches.length, 0);
  }

  cleanupDir(tmpDir);
});

test("R01-C: valid branch diff passes coverage; empty diff and untracked-only block auto-approval", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-r01c-"));
  const repoDir = path.join(tmpDir, "repo");
  initGitRepo(repoDir, { "app.js": "module.exports = 1;\n" });
  const h = createControllableHarness(tmpDir);

  const validApproveJson = JSON.stringify({
    verdict: "approve",
    summary: "Looks good.",
    riskLevel: "low",
    findings: [],
  });

  // 1. Empty diff against main
  const emptyTask = await h.manager.review({ cwd: repoDir, mode: "structured", baseBranch: "main" });
  h.launches.at(-1).child.finish({ lastMessage: validApproveJson });
  await h.manager.waitForTasks({ taskIds: [emptyTask.taskId], timeoutMs: 3000 });
  const doneEmpty = h.store.getTask(emptyTask.taskId);
  assert.equal(doneEmpty.status, "completed");
  assert.equal(doneEmpty.reviewCoverage?.status, "empty");
  assert.equal(doneEmpty.reviewCoverage?.complete, false);
  assert.equal(doneEmpty.reviewAcceptance?.approved, false);

  // 2. Untracked-only workspace
  fs.writeFileSync(path.join(repoDir, "new-file.js"), "console.log('hi');\n", "utf8");
  const untrackedTask = await h.manager.review({ cwd: repoDir, mode: "structured" });
  h.launches.at(-1).child.finish({ lastMessage: validApproveJson });
  await h.manager.waitForTasks({ taskIds: [untrackedTask.taskId], timeoutMs: 3000 });
  const doneUntracked = h.store.getTask(untrackedTask.taskId);
  assert.equal(doneUntracked.status, "completed");
  assert.equal(doneUntracked.reviewCoverage?.status, "untracked_only");
  assert.equal(doneUntracked.reviewCoverage?.complete, false);
  assert.ok(doneUntracked.reviewCoverage?.untrackedFiles?.includes("new-file.js"));
  assert.equal(doneUntracked.reviewAcceptance?.approved, false);
  fs.rmSync(path.join(repoDir, "new-file.js"));

  // 3. Valid branch with real tracked diff
  execFileSync("git", ["checkout", "-b", "feat/change"], { cwd: repoDir, windowsHide: true });
  fs.writeFileSync(path.join(repoDir, "app.js"), "module.exports = 2;\n", "utf8");
  execFileSync("git", ["add", "app.js"], { cwd: repoDir, windowsHide: true });
  execFileSync("git", ["commit", "-m", "update app"], { cwd: repoDir, windowsHide: true });

  const realTask = await h.manager.review({ cwd: repoDir, mode: "structured", baseBranch: "main" });
  const stdinSent = h.launches.at(-1).child.getStdinText();
  assert.match(stdinSent, /\+module\.exports = 2;/);
  h.launches.at(-1).child.finish({ lastMessage: validApproveJson });
  await h.manager.waitForTasks({ taskIds: [realTask.taskId], timeoutMs: 3000 });
  const doneReal = h.store.getTask(realTask.taskId);
  assert.equal(doneReal.status, "completed");
  assert.equal(doneReal.reviewCoverage?.status, "full");
  assert.equal(doneReal.reviewCoverage?.complete, true);
  assert.equal(doneReal.reviewAcceptance?.approved, true);

  cleanupDir(tmpDir);
});

test("R01-D: Chinese diff crossing 120 KiB boundary truncates on valid UTF-8 boundary and blocks auto-approval", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-r01d-"));
  const repoDir = path.join(tmpDir, "repo");
  initGitRepo(repoDir, { "cn.txt": "初始内容\n" });
  // > 130 KiB of 3-byte Chinese characters so 120 KiB cuts mid-sequence if naive
  const bigCn = "中文测试数据行用于验证边界截断不会产生乱码字符。\n".repeat(2500);
  fs.writeFileSync(path.join(repoDir, "cn.txt"), bigCn, "utf8");

  const h = createControllableHarness(tmpDir);
  const task = await h.manager.review({ cwd: repoDir, mode: "structured" });
  const stdinSent = h.launches.at(-1).child.getStdinText();
  assert.ok(!stdinSent.includes("\uFFFD"), "truncated diff must not contain UTF-8 replacement char U+FFFD");

  const approveJson = JSON.stringify({
    verdict: "approve",
    summary: "Checked partial diff.",
    riskLevel: "low",
    findings: [],
  });
  h.launches.at(-1).child.finish({ lastMessage: approveJson });
  await h.manager.waitForTasks({ taskIds: [task.taskId], timeoutMs: 3000 });
  const done = h.store.getTask(task.taskId);
  assert.equal(done.reviewCoverage?.truncated, true);
  assert.equal(done.reviewCoverage?.complete, false);
  assert.equal(done.reviewAcceptance?.approved, false);

  cleanupDir(tmpDir);
});

test("R01-E: invalid JSON, missing fields, or illegal verdict marks review task failed with null reviewResult", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-r01e-"));
  const repoDir = path.join(tmpDir, "repo");
  initGitRepo(repoDir, { "a.js": "const x = 1;\n" });
  fs.writeFileSync(path.join(repoDir, "a.js"), "const x = 2;\n", "utf8");

  const h = createControllableHarness(tmpDir);
  const badOutputs = [
    "not-valid-json{{{",
    JSON.stringify({ verdict: "approve", summary: "missing fields" }),
    JSON.stringify({ verdict: "ship_it", summary: "bad verdict", riskLevel: "low", findings: [] }),
  ];

  for (const output of badOutputs) {
    const task = await h.manager.review({ cwd: repoDir, mode: "structured" });
    h.launches.at(-1).child.finish({ code: 0, lastMessage: output });
    await h.manager.waitForTasks({ taskIds: [task.taskId], timeoutMs: 3000 });
    const done = h.store.getTask(task.taskId);
    assert.equal(done.status, "failed", `Expected failed for invalid output: ${output}`);
    assert.equal(done.reviewResult, null, "invalid review must not publish reviewResult");
    assert.equal(done.reviewAcceptance?.approved, false);

    // Invalid review task must be rejected by rework()
    const baseImpl = h.store.putTask({
      taskId: `impl_${Math.random().toString(16).slice(2, 8)}`,
      status: "completed",
      codexThreadId: "th_impl_1",
      cwd: repoDir,
      role: "implementer",
      sandbox: "workspace-write",
    });
    await assert.rejects(
      h.manager.rework({ taskId: baseImpl.taskId, reviewTaskId: done.taskId }),
      /did not produce a valid structured review result/i
    );
  }

  // Valid request_changes structured review enters normal rework flow cleanly
  const goodRev = await h.manager.review({ cwd: repoDir, mode: "structured" });
  const validChanges = JSON.stringify({
    verdict: "request_changes",
    summary: "Fix null check.",
    riskLevel: "medium",
    findings: [
      {
        severity: "high",
        category: "bug",
        file: "a.js",
        line: 1,
        title: "Missing guard",
        detail: "x can be undefined",
        suggestion: "Check x before use",
      },
    ],
  });
  h.launches.at(-1).child.finish({ code: 0, lastMessage: validChanges });
  await h.manager.waitForTasks({ taskIds: [goodRev.taskId], timeoutMs: 3000 });
  const doneGood = h.store.getTask(goodRev.taskId);
  assert.equal(doneGood.status, "completed");
  assert.equal(doneGood.reviewResult?.verdict, "request_changes");
  const implOk = h.store.putTask({
    taskId: "impl_rework_ok",
    status: "completed",
    codexThreadId: "th_impl_ok",
    cwd: repoDir,
    role: "implementer",
    sandbox: "workspace-write",
  });
  const rwTask = await h.manager.rework({ taskId: implOk.taskId, reviewTaskId: doneGood.taskId });
  assert.equal(rwTask.reworkRound, 1);
  assert.equal(rwTask.reworkFindings.length, 1);
  h.launches.at(-1).child.finish({ code: 0, lastMessage: "Fixed null guard" });
  await h.manager.waitForTasks({ taskIds: [rwTask.taskId], timeoutMs: 3000 });

  cleanupDir(tmpDir);
});

// =========================================================================
// R02: Unified concurrency slot management
// =========================================================================

test("R02-A: 4 concurrent read-only and 4 concurrent worktree tasks all launch; maxConcurrent=1 allows 1st read-only", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-r02a-"));
  const repoDir = path.join(tmpDir, "repo");
  initGitRepo(repoDir);

  // 4 read-only
  {
    const h = createControllableHarness(path.join(tmpDir, "ro"), { maxConcurrent: 4 });
    const tasks = await Promise.all([
      h.manager.dispatch({ cwd: repoDir, role: "reviewer", prompt: "ro-1", reuseSession: false }),
      h.manager.dispatch({ cwd: repoDir, role: "reviewer", prompt: "ro-2", reuseSession: false }),
      h.manager.dispatch({ cwd: repoDir, role: "reviewer", prompt: "ro-3", reuseSession: false }),
      h.manager.dispatch({ cwd: repoDir, role: "reviewer", prompt: "ro-4", reuseSession: false }),
    ]);
    assert.equal(tasks.length, 4);
    assert.equal(h.getPeak(), 4, "4 read-only tasks must reach peak concurrency 4");
    for (const l of h.launches) l.child.finish();
    await h.manager.waitForTasks({ taskIds: tasks.map((t) => t.taskId), timeoutMs: 3000 });
  }

  // 4 isolated worktree
  {
    const h = createControllableHarness(path.join(tmpDir, "wt"), { maxConcurrent: 4 });
    const tasks = await Promise.all([
      h.manager.dispatch({ cwd: repoDir, role: "refactorer", worktree: true, prompt: "wt-1", reuseSession: false }),
      h.manager.dispatch({ cwd: repoDir, role: "refactorer", worktree: true, prompt: "wt-2", reuseSession: false }),
      h.manager.dispatch({ cwd: repoDir, role: "refactorer", worktree: true, prompt: "wt-3", reuseSession: false }),
      h.manager.dispatch({ cwd: repoDir, role: "refactorer", worktree: true, prompt: "wt-4", reuseSession: false }),
    ]);
    assert.equal(tasks.length, 4);
    assert.equal(h.getPeak(), 4, "4 worktree tasks must reach peak concurrency 4");
    for (const l of h.launches) l.child.finish();
    await h.manager.waitForTasks({ taskIds: tasks.map((t) => t.taskId), timeoutMs: 3000 });
  }

  // maxConcurrent=1 must launch 1st read-only
  {
    const h = createControllableHarness(path.join(tmpDir, "one"), { maxConcurrent: 1 });
    const t1 = await h.manager.dispatch({ cwd: repoDir, role: "reviewer", prompt: "single", reuseSession: false });
    assert.equal(h.getPeak(), 1);
    h.launches[0].child.finish();
    await h.manager.waitForTasks({ taskIds: [t1.taskId], timeoutMs: 3000 });
  }

  cleanupDir(tmpDir);
});

test("R02-B: 5 cross-repo in-place writes cap peak at 4, reject 5th, and allow retry after 1 finishes", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-r02b-"));
  const repos = [0, 1, 2, 3, 4].map((i) => {
    const r = path.join(tmpDir, `repo-${i}`);
    initGitRepo(r);
    return r;
  });

  const h = createControllableHarness(tmpDir, { maxConcurrent: 4 });
  const results = await Promise.allSettled(
    repos.map((r, i) =>
      h.manager.dispatch({ cwd: r, role: "implementer", worktree: false, prompt: `w-${i}`, reuseSession: false })
    )
  );
  const fulfilled = results
    .map((r, idx) => ({ r, idx }))
    .filter((x) => x.r.status === "fulfilled");
  const rejected = results
    .map((r, idx) => ({ r, idx }))
    .filter((x) => x.r.status === "rejected");

  assert.equal(h.getPeak(), 4, "cross-repo writes must never exceed maxConcurrent=4");
  assert.equal(fulfilled.length, 4, "exactly 4 cross-repo writes should launch");
  assert.equal(rejected.length, 1, "5th cross-repo write must be rejected with capacity error");
  assert.match(rejected[0].r.reason.message, /Max concurrent/i);

  // Release 1 slot and retry the specifically rejected repo
  const rejectedRepo = repos[rejected[0].idx];
  const firstLaunch = h.launches[0];
  const firstTask = fulfilled.find((x) => x.r.value.cwd === firstLaunch.cwd);
  firstLaunch.child.finish();
  await h.manager.waitForTasks({ taskIds: [firstTask.r.value.taskId], timeoutMs: 3000 });
  const retryTask = await h.manager.dispatch({ cwd: rejectedRepo, role: "implementer", worktree: false, prompt: "w-retry", reuseSession: false });
  assert.equal(retryTask.status, "running");

  for (const l of h.launches) {
    if (l.finishedAt === null) l.child.finish();
  }
  await h.manager.waitForTasks({
    taskIds: [...fulfilled.map((x) => x.r.value.taskId), retryTask.taskId],
    timeoutMs: 3000,
  });
  cleanupDir(tmpDir);
});

test("R02-C: 5 same-repo writes serialize FIFO (peak 1) while other repos still use remaining slots", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-r02c-"));
  const repoA = path.join(tmpDir, "repoA");
  const repoB = path.join(tmpDir, "repoB");
  const repoC = path.join(tmpDir, "repoC");
  initGitRepo(repoA);
  initGitRepo(repoB);
  initGitRepo(repoC);

  const h = createControllableHarness(tmpDir, { maxConcurrent: 4 });
  const aTasks = [];
  for (let i = 0; i < 5; i += 1) {
    aTasks.push(
      await h.manager.dispatch({ cwd: repoA, role: "implementer", worktree: false, prompt: `A-${i}`, reuseSession: false })
    );
  }
  assert.equal(aTasks[0].status, "running");
  assert.equal(aTasks[1].status, "queued");
  assert.equal(h.launches.filter((l) => l.cwd === repoA && l.finishedAt === null).length, 1);

  // Queued tasks in repoA must NOT hold global concurrency slots -> repoB & repoC can run immediately
  const bTask = await h.manager.dispatch({ cwd: repoB, role: "implementer", worktree: false, prompt: "B-0", reuseSession: false });
  const cTask = await h.manager.dispatch({ cwd: repoC, role: "implementer", worktree: false, prompt: "C-0", reuseSession: false });
  assert.equal(bTask.status, "running");
  assert.equal(cTask.status, "running");

  // Finish B and C
  for (const l of h.launches.filter((x) => x.cwd !== repoA)) l.child.finish();
  await h.manager.waitForTasks({ taskIds: [bTask.taskId, cTask.taskId], timeoutMs: 3000 });

  // Finish A tasks one by one and confirm FIFO order + peak 1 on repoA
  const finishOrder = [];
  for (let i = 0; i < 5; i += 1) {
    // Wait until next repoA child is spawned
    const deadline = Date.now() + 3000;
    while (h.launches.filter((x) => x.cwd === repoA).length <= i && Date.now() < deadline) {
      await waitTick(15);
    }
    const repoALive = h.launches.filter((x) => x.cwd === repoA && x.finishedAt === null);
    assert.equal(repoALive.length, 1, `repoA active writers must be 1 at step ${i}`);
    const currentLaunch = h.launches.filter((x) => x.cwd === repoA)[i];
    const m = currentLaunch.child.getStdinText().match(/A-(\d)/);
    finishOrder.push(Number(m[1]));
    currentLaunch.child.finish();
    await h.manager.waitForTasks({ taskIds: [aTasks[i].taskId], timeoutMs: 3000 });
  }
  assert.deepEqual(finishOrder, [0, 1, 2, 3, 4], "same-repo writes must execute strictly FIFO");

  cleanupDir(tmpDir);
});

// =========================================================================
// R03: Cancellation must prevent subsequent launch & preserve terminal state
// =========================================================================

test("R03-A: cancelling during git snapshot preparation prevents spawn and keeps status cancelled", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-r03a-"));
  const repoDir = path.join(tmpDir, "repo");
  initGitRepo(repoDir);

  let holdFirstStatus = true;
  let releaseSnapshotGate = null;
  const gatedExecFile = (cmd, args, opts, cb) => {
    if (holdFirstStatus && args.includes("--porcelain")) {
      holdFirstStatus = false;
      releaseSnapshotGate = () => execFile(cmd, args, opts, cb);
      return;
    }
    execFile(cmd, args, opts, cb);
  };

  const h = createControllableHarness(tmpDir, { maxConcurrent: 1, execFileFn: gatedExecFile });
  const dispatchPromise = h.manager.dispatch({ cwd: repoDir, role: "reviewer", prompt: "cancel-during-snap", reuseSession: false });

  // Wait until snapshotGitWorkspace reaches the gate
  const deadline = Date.now() + 3000;
  while (!releaseSnapshotGate && Date.now() < deadline) {
    await waitTick(10);
  }
  assert.ok(releaseSnapshotGate, "expected snapshotGitWorkspace to hit gate");

  const listed = h.store.listTasks({ limit: 10 });
  assert.equal(listed.length, 1);
  const taskId = listed[0].taskId;

  const cancelRes = await h.manager.cancelTask(taskId, "Cancelled mid-snapshot");
  assert.equal(cancelRes.cancelled, true);
  assert.equal(cancelRes.task.status, "cancelled");

  // Release the snapshot callback
  releaseSnapshotGate();
  await dispatchPromise;
  await waitTick(80);

  assert.equal(h.launches.length, 0, "cancelled task must NEVER spawn after snapshot resolves");
  assert.equal(h.store.getTask(taskId).status, "cancelled", "terminal cancelled status must stay unchanged");

  // Subsequent task must be able to acquire the released slot (maxConcurrent=1)
  const nextTask = await h.manager.dispatch({ cwd: repoDir, role: "reviewer", prompt: "after-cancel", reuseSession: false });
  assert.equal(nextTask.status, "running");
  assert.equal(h.launches.length, 1);
  h.launches[0].child.finish();
  await h.manager.waitForTasks({ taskIds: [nextTask.taskId], timeoutMs: 3000 });

  // Also test cancel while queued behind same-repo write lock
  const h2 = createControllableHarness(path.join(tmpDir, "q"), { maxConcurrent: 2 });
  const w1 = await h2.manager.dispatch({ cwd: repoDir, role: "implementer", worktree: false, prompt: "w1", reuseSession: false });
  const w2 = await h2.manager.dispatch({ cwd: repoDir, role: "implementer", worktree: false, prompt: "w2-cancel", reuseSession: false });
  const w3 = await h2.manager.dispatch({ cwd: repoDir, role: "implementer", worktree: false, prompt: "w3-after", reuseSession: false });
  assert.equal(w2.status, "queued");
  const qCancel = await h2.manager.cancelTask(w2.taskId, "Cancelled while waiting write lock");
  assert.equal(qCancel.cancelled, true);
  assert.equal(h2.store.getTask(w2.taskId).status, "cancelled");
  h2.launches[0].child.finish();
  await h2.manager.waitForTasks({ taskIds: [w1.taskId], timeoutMs: 3000 });
  const w3Deadline = Date.now() + 3000;
  while (h2.launches.length < 2 && Date.now() < w3Deadline) await waitTick(15);
  assert.equal(h2.launches.length, 2, "cancelled queued writer w2 must never spawn; w3 should run instead");
  assert.match(h2.launches[1].child.getStdinText(), /w3-after/);
  assert.equal(h2.store.getTask(w2.taskId).status, "cancelled");
  h2.launches[1].child.finish();
  await h2.manager.waitForTasks({ taskIds: [w3.taskId], timeoutMs: 3000 });

  cleanupDir(tmpDir);
});

test("R03-B: repeated cancel + late error/close events emit task_finished once and never revert cancelled status", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-r03b-"));
  const repoDir = path.join(tmpDir, "repo");
  initGitRepo(repoDir);

  const h = createControllableHarness(tmpDir, { maxConcurrent: 2 });
  const finishedEvents = [];
  h.manager.on("task_finished", (t) => finishedEvents.push({ taskId: t.taskId, status: t.status }));

  const t1 = await h.manager.dispatch({ cwd: repoDir, role: "reviewer", prompt: "double-cancel", reuseSession: false });
  const child = h.launches[0].child;

  const [c1, c2] = await Promise.all([
    h.manager.cancelTask(t1.taskId, "First cancel"),
    h.manager.cancelTask(t1.taskId, "Second cancel"),
  ]);
  assert.equal([c1.cancelled, c2.cancelled].filter(Boolean).length, 1, "only one cancel should transition state");

  // Emit error then late close(0)
  child.emit("error", new Error("late error"));
  child.emit("close", 0, null);
  const settleDeadline = Date.now() + 3000;
  while (h.manager.scheduler.hasTask(t1.taskId) && Date.now() < settleDeadline) {
    await waitTick(20);
  }
  await waitTick(50);

  const t1Events = finishedEvents.filter((e) => e.taskId === t1.taskId);
  assert.equal(t1Events.length, 1, "task_finished must be emitted exactly once");
  assert.equal(h.store.getTask(t1.taskId).status, "cancelled");

  // Verify slot count is clean: 2 tasks can run simultaneously, 3rd rejects
  const a = await h.manager.dispatch({ cwd: repoDir, role: "reviewer", prompt: "fill-1", reuseSession: false });
  const b = await h.manager.dispatch({ cwd: repoDir, role: "reviewer", prompt: "fill-2", reuseSession: false });
  await assert.rejects(
    h.manager.dispatch({ cwd: repoDir, role: "reviewer", prompt: "fill-3", reuseSession: false }),
    /Max concurrent/i
  );
  h.launches[1].child.finish();
  h.launches[2].child.finish();
  await h.manager.waitForTasks({ taskIds: [a.taskId, b.taskId], timeoutMs: 3000 });

  cleanupDir(tmpDir);
});

test("R03-C: spawn failure and idle timeout free slots; normal wait timeout leaves task running", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-r03c-"));
  const repoDir = path.join(tmpDir, "repo");
  initGitRepo(repoDir);

  // 1. Spawn failure frees slot
  {
    const store = new TaskStore({ dataDir: path.join(tmpDir, "d1"), saveDelayMs: 0 });
    let shouldThrow = true;
    let goodChild = null;
    const manager = new TaskManager({
      store,
      resolver: makeResolver(),
      maxConcurrent: 1,
      spawnFn() {
        if (shouldThrow) {
          shouldThrow = false;
          throw new Error("ENOENT simulated spawn boom");
        }
        goodChild = createFakeChild({ pid: 49001 });
        return goodChild;
      },
    });
    await assert.rejects(
      manager.dispatch({ cwd: repoDir, role: "reviewer", prompt: "boom", reuseSession: false }),
      /simulated spawn boom/
    );
    const t2 = await manager.dispatch({ cwd: repoDir, role: "reviewer", prompt: "after-boom", reuseSession: false });
    assert.equal(t2.status, "running");
    goodChild.emit("close", 0, null);
    await manager.waitForTasks({ taskIds: [t2.taskId], timeoutMs: 3000 });
  }

  // 2. Idle timeout frees slot + normal wait timeout keeps task running
  {
    const h = createControllableHarness(path.join(tmpDir, "d2"), { maxConcurrent: 1 });
    const idleTask = await h.manager.dispatch({
      cwd: repoDir,
      role: "reviewer",
      prompt: "idle-stall",
      idleTimeoutMs: 60,
      reuseSession: false,
    });
    // Simulate child exiting shortly after kill
    const origKill = h.manager._killProcessTree;
    h.manager._killProcessTree = async (pid, child) => {
      await origKill(pid, child);
      setTimeout(() => child.emit("close", 1, "SIGTERM"), 15);
    };
    const idleWait = await h.manager.waitForTasks({ taskIds: [idleTask.taskId], timeoutMs: 3000 });
    assert.equal(idleWait.settled, true);
    assert.equal(h.store.getTask(idleTask.taskId).status, "failed");

    // Slot is free now -> start a running task and hit normal wait timeout
    const runTask = await h.manager.dispatch({ cwd: repoDir, role: "reviewer", prompt: "wait-timeout", reuseSession: false });
    const shortWait = await h.manager.waitForTasks({ taskIds: [runTask.taskId], timeoutMs: 500 });
    assert.equal(shortWait.timedOut, true);
    assert.equal(shortWait.settled, false);
    assert.equal(h.store.getTask(runTask.taskId).status, "running");

    // Complete it after wait timeout
    h.launches.at(-1).child.finish({ lastMessage: "finished after wait timeout" });
    const doneWait = await h.manager.waitForTasks({ taskIds: [runTask.taskId], timeoutMs: 3000 });
    assert.equal(doneWait.settled, true);
    assert.equal(h.store.getTask(runTask.taskId).status, "completed");
  }

  cleanupDir(tmpDir);
});
