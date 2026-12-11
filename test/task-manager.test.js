"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const { TaskStore } = require("../src/store");
const { TaskManager, mergeLocalNoProxy } = require("../src/task-manager");
const { resolveRoleOptions } = require("../src/roles");

const MOCK_CODEX = path.resolve(__dirname, "fixtures", "mock-codex.mjs");

function createTestManager(tmpDir, extraEnv = {}) {
  const store = new TaskStore({ dataDir: path.join(tmpDir, "data") });
  const logFile = path.join(tmpDir, "args.jsonl");
  const resolver = () => ({
    ok: true,
    executable: process.execPath,
    spawnCommand: process.execPath,
    spawnPrefixArgs: [MOCK_CODEX],
    needsShellFallback: false,
    source: "test-mock",
  });
  const { spawn } = require("node:child_process");
  const spawnFn = (cmd, args, opts) =>
    spawn(cmd, args, {
      ...opts,
      env: { ...process.env, MOCK_CODEX_LOG_ARGS: logFile, ...extraEnv },
    });
  const manager = new TaskManager({ store, resolver, spawnFn });
  return { store, manager, logFile };
}

test("resolveRoleOptions enforces read-only never receives autoApprove=true", () => {
  const rev = resolveRoleOptions("reviewer", { autoApprove: true });
  assert.equal(rev.sandbox, "read-only");
  assert.equal(rev.autoApprove, false);

  const imp = resolveRoleOptions("implementer");
  assert.equal(imp.sandbox, "workspace-write");
  assert.equal(imp.autoApprove, true);
});

test("TaskManager dispatch, wait, resume, fork, and structured review end-to-end", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-tm-"));
  const repoDir = path.join(tmpDir, "repo");
  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync("git", ["init"], { cwd: repoDir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoDir, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: repoDir, stdio: "ignore" });
  fs.writeFileSync(path.join(repoDir, "app.js"), "console.log('v1');\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: repoDir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir, stdio: "ignore" });
  fs.writeFileSync(path.join(repoDir, "app.js"), "console.log('v2');\n", "utf8");

  try {
    const { manager, logFile } = createTestManager(tmpDir);

    const t1 = await manager.dispatch({
      prompt: "Build feature X",
      cwd: repoDir,
      role: "implementer",
      worktree: true,
    });
    const w1 = await manager.waitForTasks({ taskIds: [t1.taskId], mode: "all", timeoutMs: 8000 });
    assert.equal(w1.settled, true);
    assert.equal(w1.tasks[0].status, "completed");
    assert.equal(w1.tasks[0].codexThreadId, "thread-exec-001");
    assert.equal(w1.tasks[0].commandsRunCount, 1);

    const t2 = await manager.resume({ taskId: t1.taskId, prompt: "Fix test failure" });
    const w2 = await manager.waitForTasks({ taskIds: [t2.taskId], mode: "all", timeoutMs: 8000 });
    assert.equal(w2.tasks[0].status, "completed");
    assert.equal(w2.tasks[0].parentThreadId, "thread-exec-001");

    const t3 = await manager.fork({ taskId: t1.taskId, prompt: "Explore plan B" });
    const w3 = await manager.waitForTasks({ taskIds: [t3.taskId], mode: "all", timeoutMs: 8000 });
    assert.equal(w3.tasks[0].status, "completed");
    assert.equal(w3.tasks[0].codexThreadId, "thread-forked-002");

    const rev = await manager.review({ cwd: repoDir, mode: "structured" });
    const wRev = await manager.waitForTasks({ taskIds: [rev.taskId], mode: "all", timeoutMs: 8000 });
    assert.equal(wRev.tasks[0].status, "completed");
    assert.equal(wRev.tasks[0].reviewResult.verdict, "approve");

    const diff = await manager.getTaskDiff(t1.taskId);
    assert.equal(diff.available, true);
    assert.match(diff.patch, /console\.log\('v2'\)/);

    // Verify CLI flags: resume & fork must NOT include -C or -s or --approve-for-me
    const invocations = fs
      .readFileSync(logFile, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    const resumeCall = invocations.find((c) => c.args[1] === "resume");
    const forkCall = invocations.find((c) => c.args[1] === "fork");
    assert.ok(resumeCall && !resumeCall.args.includes("-C") && !resumeCall.args.includes("-s"));
    assert.ok(forkCall && !forkCall.args.includes("-C") && !forkCall.args.includes("-s"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("TaskManager cancelTask terminates slow worker cleanly", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-cancel-"));
  try {
    const { manager } = createTestManager(tmpDir);
    const slow = await manager.dispatch({
      prompt: "SLOW_TASK stay busy",
      cwd: tmpDir,
      role: "reviewer",
    });
    await new Promise((r) => setTimeout(r, 250));
    const res = await manager.cancelTask(slow.taskId, "test abort");
    assert.equal(res.cancelled, true);
    assert.equal(res.task.status, "cancelled");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("mergeLocalNoProxy preserves existing entries and adds loopback bypasses", () => {
  const merged = mergeLocalNoProxy({ NO_PROXY: "internal.corp,127.0.0.1", HTTP_PROXY: "http://127.0.0.1:57921" });
  assert.equal(merged.HTTP_PROXY, "http://127.0.0.1:57921");
  assert.equal(merged.NO_PROXY, "internal.corp,127.0.0.1,localhost,::1");
  assert.equal(merged.no_proxy, merged.NO_PROXY);
});

test("TaskManager dispatch passes -c model_provider when provider is specified", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-prov-"));
  try {
    const { manager, logFile } = createTestManager(tmpDir);
    const t = await manager.dispatch({
      prompt: "Check provider arg",
      cwd: tmpDir,
      role: "reviewer",
      provider: "custom",
    });
    await manager.waitForTasks({ taskIds: [t.taskId], mode: "all", timeoutMs: 5000 });
    const invocations = fs
      .readFileSync(logFile, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    const idx = invocations[0].args.indexOf('model_provider="custom"');
    assert.ok(idx > 0 && invocations[0].args[idx - 1] === "-c");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("TaskManager uses store preferredProvider unless overridden explicitly", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-pref-prov-"));
  try {
    const { store, manager, logFile } = createTestManager(tmpDir);
    store.setPreferredProvider("magpie");

    const t1 = await manager.dispatch({ prompt: "Use default preferred", cwd: tmpDir, role: "reviewer" });
    await manager.waitForTasks({ taskIds: [t1.taskId], mode: "all", timeoutMs: 5000 });
    assert.equal(t1.provider, "magpie");

    const t2 = await manager.dispatch({
      prompt: "Override explicitly",
      cwd: tmpDir,
      role: "reviewer",
      provider: "custom",
    });
    await manager.waitForTasks({ taskIds: [t2.taskId], mode: "all", timeoutMs: 5000 });
    assert.equal(t2.provider, "custom");

    const invocations = fs
      .readFileSync(logFile, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    assert.ok(invocations[0].args.includes('model_provider="magpie"'));
    assert.ok(invocations[1].args.includes('model_provider="custom"'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
