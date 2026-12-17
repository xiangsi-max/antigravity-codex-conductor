"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { execFileSync, spawn } = require("node:child_process");

const { TaskStore, ConflictError } = require("../src/store");
const { SharedSessionStore, SessionConflictError } = require("../src/shared-session");
const { LockTimeoutError, acquireWorkspaceLock } = require("../src/file-lock");
const { createConductorServer } = require("../src/server");

const SERVER_PATH = path.resolve(__dirname, "..", "src", "server.js");
const MOCK_CODEX = path.resolve(__dirname, "fixtures", "mock-codex.mjs");

function cleanupDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 12, retryDelay: 80 });
  } catch {
    // Ignore transient Windows handles
  }
}

function createMockShim(tmpDir) {
  const shimPath =
    process.platform === "win32"
      ? path.join(tmpDir, "mock-codex.cmd")
      : path.join(tmpDir, "mock-codex.sh");
  if (process.platform === "win32") {
    fs.writeFileSync(shimPath, `@echo off\r\n"${process.execPath}" "${MOCK_CODEX}" %*\r\n`, "utf8");
  } else {
    fs.writeFileSync(shimPath, `#!/usr/bin/env sh\nexec "${process.execPath}" "${MOCK_CODEX}" "$@"\n`, "utf8");
    fs.chmodSync(shimPath, 0o755);
  }
  return shimPath;
}

function initGitRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, windowsHide: true });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir, windowsHide: true });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir, windowsHide: true });
  fs.writeFileSync(path.join(dir, "file.txt"), "base\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: dir, windowsHide: true });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir, windowsHide: true });
}

function spawnMcpServer(dataDir, extraEnv = {}) {
  const proc = spawn(process.execPath, [SERVER_PATH, `--data-dir=${dataDir}`], {
    stdio: ["pipe", "pipe", "pipe"],
    env: {
      ...process.env,
      CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK: "1",
      ...extraEnv,
    },
    windowsHide: true,
  });

  let buf = "";
  let nextId = 1;
  const pending = new Map();

  proc.stdout.setEncoding("utf8").on("data", (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const entry = pending.get(msg.id);
        pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) entry.reject(new Error(msg.error.message || "RPC error"));
        else entry.resolve(msg.result);
      }
    }
  });

  function request(method, params = {}, timeoutMs = 15000) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timeout waiting for ${method}`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  async function init() {
    await request("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "multi-instance-test", version: "1.0.0" },
    });
  }

  async function close() {
    try { proc.stdin.end(); } catch {}
    await new Promise((resolve) => {
      const t = setTimeout(() => {
        try { proc.kill(); } catch {}
        resolve();
      }, 2000);
      proc.once("exit", () => {
        clearTimeout(t);
        resolve();
      });
    });
  }

  return { proc, request, init, close };
}

async function withLiveProcess(fn) {
  const child = spawn(process.execPath, ["-e", "process.stdin.resume()"], {
    stdio: ["pipe", "ignore", "ignore"],
    windowsHide: true,
  });
  try {
    await once(child, "spawn");
    assert.ok(child.pid > 0);
    await fn(child.pid);
  } finally {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
  }
}

test("Reconcile preserves live peer running, preparing, and queued tasks through subsequent saves", () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-reconcile-peer-"));
  try {
    const storeA = new TaskStore({ dataDir, saveDelayMs: 0 });
    const tasks = [
      { taskId: "running", status: "running", pid: process.pid },
      { taskId: "preparing", status: "running", pid: null },
      { taskId: "queued", status: "queued", pid: null },
      { taskId: "child-exited", status: "running", pid: 99999998 },
    ].map(task => ({
      ...task,
      serverPid: process.pid,
      createdAt: "2026-12-14T10:00:00.000Z",
      updatedAt: "2026-12-14T10:00:00.000Z",
    }));
    for (const task of tasks) storeA.commitTask(task);

    const storeB = new TaskStore({ dataDir, saveDelayMs: 0 });
    const before = fs.readFileSync(storeB.statePath, "utf8");
    assert.deepEqual(storeB.reconcileStaleTasks(99999997), []);
    assert.equal(storeB.writeCount, 0, "skipped tasks must not trigger a write");
    assert.equal(fs.readFileSync(storeB.statePath, "utf8"), before);
    for (const task of tasks) assert.deepEqual(storeB.getTask(task.taskId), task);

    storeA.putTask({ ...tasks[0], eventsCount: 1, updatedAt: "2026-12-14T10:00:01.000Z" });
    storeA.flush();
    // Force B to merge its stale snapshot with A's new progress on disk.
    storeB.updateSettings({ preferredModel: "gpt-5.3-codex" });
    let disk = JSON.parse(fs.readFileSync(storeA.statePath, "utf8"));
    assert.equal(disk.tasks.running.status, "running");
    assert.equal(disk.tasks.running.eventsCount, 1);
    assert.equal(disk.tasks.queued.status, "queued");

    storeA.commitTask({
      ...storeA.getTask("running"),
      status: "completed",
      updatedAt: "2026-12-14T10:00:02.000Z",
      finishedAt: "2026-12-14T10:00:02.000Z",
    });
    storeB.save();
    disk = JSON.parse(fs.readFileSync(storeA.statePath, "utf8"));
    assert.equal(disk.tasks.running.status, "completed");
    assert.equal(disk.tasks.running.error, undefined);
    assert.equal(disk.tasks.preparing.status, "running");
    assert.equal(disk.tasks.queued.status, "queued");
  } finally {
    cleanupDir(dataDir);
  }
});

test("Reconcile preserves a live child with a dead server owner across disk merges", () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-reconcile-child-"));
  try {
    const storeA = new TaskStore({ dataDir, saveDelayMs: 0 });
    const task = {
      taskId: "orphan-live-child",
      status: "running",
      serverPid: 99999998,
      pid: process.pid,
      updatedAt: "2026-12-14T10:00:00.000Z",
    };
    storeA.commitTask(task);
    const storeB = new TaskStore({ dataDir, saveDelayMs: 0 });
    assert.deepEqual(storeB.reconcileStaleTasks(99999997), []);
    assert.deepEqual(storeB.getTask(task.taskId), task);
    assert.equal(storeB.writeCount, 0);
    storeB.updateSettings({ preferredModel: "gpt-5.3-codex" });
    storeA.putTask({ ...task, eventsCount: 2, updatedAt: "2026-12-14T10:00:01.000Z" });
    storeA.flush();
    storeB.save();
    const fresh = new TaskStore({ dataDir }).getTask(task.taskId);
    assert.equal(fresh.status, "running");
    assert.equal(fresh.eventsCount, 2);
    assert.equal(fresh.finishedAt, undefined);
    assert.equal(fresh.error, undefined);
  } finally {
    cleanupDir(dataDir);
  }
});

test("Reconcile interrupts crashed peers while preserving a separate live peer process", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-reconcile-crashed-"));
  try {
    await withLiveProcess(async (livePid) => {
      const storeA = new TaskStore({ dataDir, saveDelayMs: 0 });
      const tasks = [
        { taskId: "dead-running", status: "running", serverPid: 99999998, pid: 99999999 },
        { taskId: "dead-queued", status: "queued", serverPid: 99999998, pid: null },
        { taskId: "live-peer", status: "running", serverPid: livePid, pid: null },
      ];
      for (const task of tasks) storeA.commitTask(task);
      const storeB = new TaskStore({ dataDir, saveDelayMs: 0 });
      assert.deepEqual(storeB.reconcileStaleTasks(process.pid).sort(), ["dead-queued", "dead-running"]);
      const fresh = new TaskStore({ dataDir });
      for (const id of ["dead-running", "dead-queued"]) {
        assert.equal(fresh.getTask(id).status, "interrupted");
        assert.ok(fresh.getTask(id).finishedAt);
        assert.equal(fresh.getTask(id).updatedAt, fresh.getTask(id).finishedAt);
        assert.match(fresh.getTask(id).error, /Previous conductor server exited/);
      }
      assert.deepEqual(fresh.getTask("live-peer"), tasks[2]);
      assert.deepEqual(storeB.reconcileStaleTasks(process.pid), [], "reconciliation is idempotent");
    });
  } finally {
    cleanupDir(dataDir);
  }
});

test("Reconcile checks separate OS processes for live owners and live children", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-reconcile-process-"));
  try {
    await withLiveProcess(async (livePid) => {
      const storeA = new TaskStore({ dataDir, saveDelayMs: 0 });
      const tasks = [
        { taskId: "peer-running", status: "running", serverPid: livePid, pid: null },
        { taskId: "peer-queued", status: "queued", serverPid: livePid, pid: null },
        { taskId: "orphan-child", status: "running", serverPid: 99999998, pid: livePid },
      ];
      for (const task of tasks) storeA.commitTask(task);
      const storeB = new TaskStore({ dataDir, saveDelayMs: 0 });
      assert.deepEqual(storeB.reconcileStaleTasks(), []);
      storeB.save();
      const fresh = new TaskStore({ dataDir });
      for (const task of tasks) assert.deepEqual(fresh.getTask(task.taskId), task);
    });
    // The helper has exited, so both owner-only tasks and the orphaned child are now stale.
    const restarted = new TaskStore({ dataDir });
    assert.deepEqual(restarted.reconcileStaleTasks().sort(), ["orphan-child", "peer-queued", "peer-running"]);
    const fresh = new TaskStore({ dataDir });
    for (const id of ["orphan-child", "peer-queued", "peer-running"]) {
      assert.equal(fresh.getTask(id).status, "interrupted");
    }
  } finally {
    cleanupDir(dataDir);
  }
});

test("Reconcile treats self and absent owners as stale only when their children are dead or absent", () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-reconcile-startup-"));
  try {
    const store = new TaskStore({ dataDir, saveDelayMs: 0 });
    for (const serverPid of [process.pid, null]) {
      for (const status of ["running", "queued"]) {
        for (const pid of [process.pid, 99999999, null]) {
          store.commitTask({ taskId: [serverPid, status, pid].join("_"), serverPid, status, pid });
        }
      }
    }
    const expected = Object.values(store.tasks).filter(task => task.pid !== process.pid).map(task => task.taskId);
    assert.deepEqual(store.reconcileStaleTasks().sort(), expected.sort());
    const fresh = new TaskStore({ dataDir });
    for (const task of Object.values(fresh.tasks)) {
      const originalStatus = task.taskId.includes("_queued_") ? "queued" : "running";
      assert.equal(task.status, task.pid === process.pid ? originalStatus : "interrupted");
    }
  } finally {
    cleanupDir(dataDir);
  }
});

test("a settings conflict preserves pending task writes and a read refresh preserves local edits", (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-refresh-"));
  t.after(() => cleanupDir(dataDir));
  const a = new TaskStore({ dataDir, saveDelayMs: 60_000 });
  const b = new TaskStore({ dataDir });
  a.putTask({ taskId: "pending", status: "running", eventsCount: 1 });
  b.setPreferredProvider("peer");
  assert.throws(() => a.setPreferredProvider("mine"), ConflictError);
  assert.equal(a.getHealth().dirty, true);
  assert.ok(a._timer, "the coalesced save must still be scheduled");
  b.commitTask({ taskId: "other", status: "completed" });
  assert.equal(a.refreshIfChanged(), true);
  assert.equal(a.refreshIfChanged(), false);
  assert.equal(a.getSettings().preferredProvider, "peer");
  assert.equal(a.getTask("other").status, "completed");
  assert.equal(a.getTask("pending").eventsCount, 1);
  assert.equal(a.getHealth().writeCount, 0, "refresh is read-only");
  assert.equal(a.flush(), true);
  assert.equal(b.refreshIfChanged(), true);
  assert.equal(b.getTask("pending").eventsCount, 1);
  assert.equal(b.getSettings().preferredProvider, "peer");

  a.putTask({ taskId: "other", status: "running", eventsCount: 2 });
  b.clearFinished();
  a.refreshIfChanged();
  assert.equal(a.getTask("other"), null);
  a.flush();
  assert.equal(new TaskStore({ dataDir }).getTask("other"), null);
});

test("an idle instance cannot restore deleted tasks after deletion records are capped", (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-old-deletions-"));
  t.after(() => cleanupDir(dataDir));
  const tasks = {};
  for (let i = 0; i < 501; i++) {
    const taskId = "done_" + i;
    tasks[taskId] = { taskId, status: "completed" };
  }
  const idle = new TaskStore({ dataDir, maxTasks: 501 });
  idle.tasks = tasks;
  idle.save();
  const active = new TaskStore({ dataDir });
  assert.equal(active.clearFinished(), 501);
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(active.statePath, "utf8")).deletedTasks).length, 500);
  idle.setPreferredProvider("mine");
  assert.deepEqual(new TaskStore({ dataDir }).listTasks(), []);
});

test("a live MCP peer sees committed settings and tasks and can wait for completion without claiming ownership", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-watch-peer-"));
  t.after(() => cleanupDir(dataDir));
  const server = spawnMcpServer(dataDir, { CODEX_PATH: createMockShim(dataDir) });
  const call = (name, args = {}) => server.request("tools/call", { name, arguments: args });
  try {
    await server.init();
    const peer = new TaskStore({ dataDir });
    peer.setCollaborationEnabled(true);
    const task = { taskId: "peer", status: "queued", serverPid: process.pid, cwd: dataDir };
    peer.commitTask(task);
    const snapshot = (await call("codex_ui_snapshot")).structuredContent;
    assert.equal(snapshot.settings.collaborationEnabled, true);
    assert.equal(snapshot.tasks[0].status, "queued");
    const cancelled = await call("codex_cancel", { taskId: task.taskId });
    assert.equal(cancelled.isError, true);
    assert.match(cancelled.content[0].text, /another Conductor instance/);
    assert.equal(new TaskStore({ dataDir }).getTask(task.taskId).status, "queued");

    const waiting = call("codex_wait", { taskIds: ["peer"], timeoutMs: 8000 });
    await call("codex_list_tasks"); // Ensure the server has received the pending wait.
    peer.commitTask({ ...task, status: "completed", lastMessage: "处理完成" });
    const result = (await waiting).structuredContent;
    assert.equal(result.settled, true);
    assert.equal(result.timedOut, false);
    assert.equal(result.tasks[0].lastMessage, "处理完成");
    peer.clearFinished();
    assert.deepEqual((await call("codex_list_tasks")).structuredContent.tasks, []);
  } finally {
    await server.close();
  }
});

test("R04-A: two live MCP servers on shared dataDir preserve disjoint model settings and detect stale same-field conflict", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-r04a-"));
  const sharedDataDir = path.join(tmpDir, "shared-data");
  const srvA = spawnMcpServer(sharedDataDir);
  const srvB = spawnMcpServer(sharedDataDir);
  try {
    await Promise.all([srvA.init(), srvB.init()]);

    // A sets default model; B concurrently/subsequently sets ONLY fastModel
    const resA = await srvA.request("tools/call", {
      name: "codex_set_model",
      arguments: { model: "gpt-5.3-codex" },
    });
    assert.equal(resA.isError, undefined);
    assert.equal(resA.structuredContent.settings.preferredModel, "gpt-5.3-codex");

    const resB = await srvB.request("tools/call", {
      name: "codex_set_model",
      arguments: { fastModel: "o3" },
    });
    assert.equal(resB.isError, undefined);
    assert.equal(resB.structuredContent.settings.preferredModel, "gpt-5.3-codex", "B must preserve A's preferredModel");
    assert.equal(resB.structuredContent.settings.fastModel, "o3");

    // Stale server A (did not see B's update to fastModel) trying to overwrite the SAME field fastModel detects conflict!
    const conflictA = await srvA.request("tools/call", {
      name: "codex_set_model",
      arguments: { fastModel: "gpt-4o-mini" },
    });
    assert.equal(conflictA.isError, true, "stale client overwriting same field must be rejected as conflict");
    assert.match(conflictA.content[0].text, /conflict/i);

    await srvA.close();
    await srvB.close();

    // Fresh third process reads both preserved settings intact
    const srvC = spawnMcpServer(sharedDataDir);
    try {
      await srvC.init();
      const doc = await srvC.request("tools/call", { name: "codex_doctor", arguments: {} });
      assert.equal(doc.structuredContent.settings.preferredModel, "gpt-5.3-codex");
      assert.equal(doc.structuredContent.settings.fastModel, "o3");
    } finally {
      await srvC.close();
    }

    // Store-level explicit expectedSettingsVersion conflict check
    const s1 = new TaskStore({ dataDir: sharedDataDir });
    assert.throws(
      () => s1.updateSettings({ preferredModel: "other-model" }, { expectedSettingsVersion: 0 }),
      (err) => err instanceof ConflictError && err.code === "ECONFLICT" && err.field === "preferredModel"
    );
  } finally {
    await srvA.close();
    await srvB.close();
    cleanupDir(tmpDir);
  }
});

test("R04-B: multi-instance coalesced tasks & briefs merge cleanly without terminal regression or deleted resurrection", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-r04b-"));
  const sharedDataDir = path.join(tmpDir, "data");
  try {
    const storeA = new TaskStore({ dataDir: sharedDataDir, saveDelayMs: 40 });
    const storeB = new TaskStore({ dataDir: sharedDataDir, saveDelayMs: 40 });
    const sessA = new SharedSessionStore({ dataDir: sharedDataDir });
    const sessB = new SharedSessionStore({ dataDir: sharedDataDir });

    // Both save distinct tasks under delayed coalescing
    storeA.putTask({
      taskId: "task_A",
      status: "running",
      createdAt: "2026-12-13T10:00:00.000Z",
      updatedAt: "2026-12-13T10:00:01.000Z",
    });
    storeB.putTask({
      taskId: "task_B",
      status: "running",
      createdAt: "2026-12-13T10:00:00.000Z",
      updatedAt: "2026-12-13T10:00:02.000Z",
    });
    // Both save distinct workspace briefs
    sessA.upsertBrief("proj-alpha", { goal: "Goal Alpha" });
    sessB.upsertBrief("proj-beta", { goal: "Goal Beta" });

    // Wait for delayed coalesced flushes
    await new Promise((r) => setTimeout(r, 120));

    // Terminal monotonicity: storeA marks task_A completed; stale storeB tries to write task_A as running
    storeA.commitTask({
      taskId: "task_A",
      status: "completed",
      createdAt: "2026-12-13T10:00:00.000Z",
      updatedAt: "2026-12-13T10:00:05.000Z",
      finishedAt: "2026-12-13T10:00:05.000Z",
    });
    storeB.putTask({
      taskId: "task_A",
      status: "running",
      createdAt: "2026-12-13T10:00:00.000Z",
      updatedAt: "2026-12-13T10:00:06.000Z",
    });
    storeB.flush(true);

    // Deletion non-resurrection: storeA clears completed task_A & sessA clears proj-alpha; stale storeB/sessB flush
    storeB.putTask({
      taskId: "task_C",
      status: "completed",
      createdAt: "2026-12-13T10:00:00.000Z",
      updatedAt: "2026-12-13T10:00:07.000Z",
    });
    storeA.load();
    assert.equal(storeA.getTask("task_A").status, "completed", "terminal state must never regress to running");
    storeA.clearFinished(); // deletes task_A and task_C
    sessA.clearSession("proj-alpha");

    // Stale storeB still had task_C in memory; writing another task must NOT resurrect task_A or task_C
    storeB.putTask({
      taskId: "task_D",
      status: "completed",
      createdAt: "2026-12-13T10:01:00.000Z",
      updatedAt: "2026-12-13T10:01:00.000Z",
    });
    storeB.flush(true);

    // Restart with fresh stores
    const freshStore = new TaskStore({ dataDir: sharedDataDir });
    const freshSess = new SharedSessionStore({ dataDir: sharedDataDir });
    assert.ok(freshStore.getTask("task_B"), "task_B must survive restart");
    assert.ok(freshStore.getTask("task_D"), "task_D must survive restart");
    assert.equal(freshStore.getTask("task_A"), null, "deleted task_A must not resurrect");
    assert.equal(freshStore.getTask("task_C"), null, "deleted task_C must not resurrect");
    assert.equal(freshSess.getSession("proj-alpha"), null, "cleared session must stay deleted");
    assert.equal(freshSess.getSession("proj-beta")?.goal, "Goal Beta", "proj-beta brief must survive");

    // Stale brief conflict detection on SharedSessionStore
    const sessC = new SharedSessionStore({ dataDir: sharedDataDir });
    sessB.upsertBrief("proj-beta", { goal: "Goal Beta v2" });
    assert.throws(
      () => sessC.upsertBrief("proj-beta", { goal: "Stale overwrite" }),
      (err) => err instanceof SessionConflictError && err.code === "ECONFLICT"
    );
  } finally {
    cleanupDir(tmpDir);
  }
});

test("R04-C: two servers with different dataDirs serialize same-worktree writes (peak=1) and overlap across linked worktrees (peak=2)", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-r04c-"));
  const repoDir = path.join(tmpDir, "repo");
  const linkedWt = path.join(tmpDir, "linked-wt");
  const dataA = path.join(tmpDir, "data-a");
  const dataB = path.join(tmpDir, "data-b");
  const logSame = path.join(tmpDir, "same.jsonl");
  const logDiff = path.join(tmpDir, "diff.jsonl");

  initGitRepo(repoDir);
  execFileSync("git", ["worktree", "add", "-b", "wt-parallel", linkedWt], { cwd: repoDir, windowsHide: true });
  const shimPath = createMockShim(tmpDir);

  const srvA = spawnMcpServer(dataA, { CODEX_PATH: shimPath, MOCK_CODEX_LOG_ARGS: logSame });
  const srvB = spawnMcpServer(dataB, { CODEX_PATH: shimPath, MOCK_CODEX_LOG_ARGS: logSame });

  try {
    await Promise.all([srvA.init(), srvB.init()]);
    await Promise.all([
      srvA.request("tools/call", { name: "codex_set_collab_mode", arguments: { enabled: true } }),
      srvB.request("tools/call", { name: "codex_set_collab_mode", arguments: { enabled: true } }),
    ]);

    // 1. Same worktree from two different MCP server processes with different dataDirs -> peak concurrency = 1!
    const [dA, dB] = await Promise.all([
      srvA.request("tools/call", {
        name: "codex_dispatch",
        arguments: { cwd: repoDir, role: "implementer", worktree: false, prompt: "DELAY_MS:450 same-A", syncWaitMs: 12000 },
      }),
      srvB.request("tools/call", {
        name: "codex_dispatch",
        arguments: { cwd: repoDir, role: "implementer", worktree: false, prompt: "DELAY_MS:450 same-B", syncWaitMs: 12000 },
      }),
    ]);
    assert.equal(dA.structuredContent.task.status, "completed");
    assert.equal(dB.structuredContent.task.status, "completed");

    const sameRecords = fs
      .readFileSync(logSame, "utf8")
      .trim()
      .split(/\r?\n/)
      .map((l) => JSON.parse(l))
      .sort((a, b) => a.startedAtMs - b.startedAtMs);
    assert.equal(sameRecords.length, 2);
    assert.ok(
      sameRecords[1].startedAtMs >= sameRecords[0].finishedAtMs - 15,
      `Expected serialized non-overlapping writes on same worktree, got ${JSON.stringify(sameRecords.map((r) => [r.startedAtMs, r.finishedAtMs]))}`
    );

    await srvA.close();
    await srvB.close();

    // 2. Separate linked worktrees from two different MCP servers -> MUST overlap concurrently (peak = 2)!
    const srvC = spawnMcpServer(dataA, { CODEX_PATH: shimPath, MOCK_CODEX_LOG_ARGS: logDiff });
    const srvD = spawnMcpServer(dataB, { CODEX_PATH: shimPath, MOCK_CODEX_LOG_ARGS: logDiff });
    try {
      await Promise.all([srvC.init(), srvD.init()]);
      const [dC, dD] = await Promise.all([
        srvC.request("tools/call", {
          name: "codex_dispatch",
          arguments: { cwd: repoDir, role: "implementer", worktree: false, prompt: "DELAY_MS:700 wt-main", syncWaitMs: 12000 },
        }),
        srvD.request("tools/call", {
          name: "codex_dispatch",
          arguments: { cwd: linkedWt, role: "implementer", worktree: false, prompt: "DELAY_MS:700 wt-linked", syncWaitMs: 12000 },
        }),
      ]);
      assert.equal(dC.structuredContent.task.status, "completed");
      assert.equal(dD.structuredContent.task.status, "completed");

      const diffRecords = fs
        .readFileSync(logDiff, "utf8")
        .trim()
        .split(/\r?\n/)
        .map((l) => JSON.parse(l))
        .sort((a, b) => a.startedAtMs - b.startedAtMs);
      assert.equal(diffRecords.length, 2);
      assert.ok(
        diffRecords[1].startedAtMs < diffRecords[0].finishedAtMs,
        `Expected overlapping execution across independent linked worktrees, got ${JSON.stringify(diffRecords.map((r) => [r.startedAtMs, r.finishedAtMs]))}`
      );
    } finally {
      await srvC.close();
      await srvD.close();
    }
  } finally {
    await srvA.close();
    await srvB.close();
    try { execFileSync("git", ["worktree", "remove", "--force", linkedWt], { cwd: repoDir, windowsHide: true }); } catch {}
    cleanupDir(tmpDir);
  }
});

test("R04-D: recovers after holder exit, fails cleanly on disk write error preserving previous version, and never steals active lock", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-r04d-"));
  const dataDir = path.join(tmpDir, "data");
  const repoDir = path.join(tmpDir, "repo");
  initGitRepo(repoDir);

  try {
    // 1. Disk write failure must NOT report success and previous intact version must remain readable
    const store = new TaskStore({ dataDir, saveDelayMs: 0 });
    store.updateSettings({ preferredModel: "good-v1" });
    const origRename = fs.renameSync;
    try {
      fs.renameSync = () => {
        const err = new Error("simulated disk I/O error");
        /** @type {any} */ (err).code = "EIO";
        throw err;
      };
      assert.throws(() => store.updateSettings({ preferredModel: "broken-v2" }), /simulated disk I\/O error/);
    } finally {
      fs.renameSync = origRename;
    }
    assert.equal(store.getSettings().preferredModel, "good-v1", "failed update must roll back in-memory settings");
    const reread = new TaskStore({ dataDir });
    assert.equal(reread.getSettings().preferredModel, "good-v1", "previous valid version on disk must stay intact");

    // 2. Dead holder process exit -> lock recovers automatically
    const deadChild = spawn(process.execPath, ["-e", "process.exit(0)"], { windowsHide: true });
    const deadPid = deadChild.pid;
    await new Promise((resolve) => deadChild.once("exit", resolve));

    const lockProbe = await acquireWorkspaceLock(repoDir, { taskId: "probe", timeoutMs: 200 });
    const lockPath = lockProbe.lockPath;
    lockProbe.release();

    fs.writeFileSync(
      lockPath,
      JSON.stringify({
        lockId: "crashed-holder",
        pid: deadPid,
        hostname: os.hostname(),
        purpose: "workspace-write",
        taskId: "dead-task",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
      "utf8"
    );
    const recovered = await acquireWorkspaceLock(repoDir, { taskId: "recovered-task", timeoutMs: 300 });
    assert.equal(recovered.acquired, true, "lock from exited process must be recovered");
    recovered.release();

    // 3. Active long-running process holding lock -> must NOT lose lock; competitor gets retryable timeout
    const liveHolder = spawn(process.execPath, ["-e", "setTimeout(() => {}, 10000)"], { windowsHide: true });
    try {
      fs.writeFileSync(
        lockPath,
        JSON.stringify({
          lockId: "live-long-holder",
          pid: liveHolder.pid,
          hostname: os.hostname(),
          purpose: "workspace-write",
          taskId: "active-long-task",
          createdAt: new Date(Date.now() - 3 * 3600 * 1000).toISOString(),
          updatedAt: new Date(Date.now() - 3 * 3600 * 1000).toISOString(),
        }),
        "utf8"
      );
      await assert.rejects(
        acquireWorkspaceLock(repoDir, { taskId: "competitor", timeoutMs: 150, retryIntervalMs: 20 }),
        (err) => err instanceof LockTimeoutError && err.retryable === true
      );
      const stillHeld = JSON.parse(fs.readFileSync(lockPath, "utf8"));
      assert.equal(stillHeld.lockId, "live-long-holder", "active task must never lose its lock");
    } finally {
      liveHolder.kill();
      await new Promise((resolve) => liveHolder.once("exit", resolve));
      try { fs.unlinkSync(lockPath); } catch {}
    }
  } finally {
    cleanupDir(tmpDir);
  }
});

test("Legacy data upgrade & restart: preserves v0.9-format state.json and sessions.json without data loss and stays rollback-compatible", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-legacy-upgrade-"));
  const dataDir = path.join(tmpDir, "data");
  const repoDir = path.join(tmpDir, "repo");
  initGitRepo(repoDir);
  fs.mkdirSync(dataDir, { recursive: true });

  // Seed legacy v0.9-format state.json & sessions.json (no writeNonce, settingsVersion, deletedTasks, saveDiffSnapshots, diffSnapshotMeta, or deletedSessions)
  const legacyState = {
    version: 1,
    settings: {
      collaborationMode: true,
      defaultProvider: "auto",
      preferredModel: "gpt-5.3-codex",
      fastModel: "gpt-5.1-codex-mini",
      preferredReasoningEffort: "medium",
      preferredServiceTier: "auto",
      quotaSaverMode: true,
      autoShareSession: true,
      telemetryEnabled: true,
      telemetryIncludeContent: true,
      showQuotaBanner: true,
      locale: "zh-CN",
      theme: "dark",
    },
    tasks: {
      cdx_legacy_001: {
        taskId: "cdx_legacy_001",
        status: "completed",
        mode: "dispatch",
        role: "implementer",
        title: "Legacy completed task",
        cwd: repoDir,
        effectiveCwd: repoDir,
        sandbox: "workspace-write",
        worktree: false,
        codexThreadId: "thr_legacy_001",
        createdAt: "2026-12-12T10:00:00.000Z",
        updatedAt: "2026-12-12T10:05:00.000Z",
        finishedAt: "2026-12-12T10:05:00.000Z",
        lastMessage: "Completed legacy work cleanly.",
        gitDelta: {
          available: true,
          repoRoot: repoDir,
          changedFiles: ["seed.txt"],
          createdFiles: [],
          modifiedFiles: ["seed.txt"],
          deletedFiles: [],
          committedFiles: [],
        },
      },
    },
  };
  const legacyWorkspaceKey = process.platform === "win32" ? path.resolve(repoDir).toLowerCase() : path.resolve(repoDir);
  const legacySessions = {
    version: 1,
    sessions: {
      [legacyWorkspaceKey]: {
        workspaceKey: legacyWorkspaceKey,
        cwd: repoDir,
        goal: "Legacy persistent goal",
        decisions: ["Use zero runtime dependencies"],
        constraints: ["Preserve backward compatibility"],
        activeThreadId: "thr_legacy_001",
        activeProvider: "auto",
        activeModel: "gpt-5.3-codex",
        activeSandbox: "workspace-write",
        briefRevision: 3,
        updatedAt: "2026-12-12T10:05:00.000Z",
        recentHandoffs: [],
      },
    },
  };
  fs.writeFileSync(path.join(dataDir, "state.json"), JSON.stringify(legacyState, null, 2), "utf8");
  fs.writeFileSync(path.join(dataDir, "sessions.json"), JSON.stringify(legacySessions, null, 2), "utf8");

  const server1 = createConductorServer({ dataDir, autoCheckUpdates: false, openWorldHint: false });
  try {
    await server1.handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25" } });

    // Legacy task loads cleanly; live diff works, snapshot explicitly reports unavailable without auto-fallback
    const liveStatus = await server1.handleMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "codex_status", arguments: { taskId: "cdx_legacy_001", includeDiff: true, diffSource: "live" } },
    });
    assert.ok(!liveStatus.result.isError);
    assert.equal(liveStatus.result.structuredContent.task.status, "completed");
    assert.equal(liveStatus.result.structuredContent.diff.source, "live");

    const snapStatus = await server1.handleMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "codex_status", arguments: { taskId: "cdx_legacy_001", includeDiff: true, diffSource: "snapshot" } },
    });
    assert.ok(!snapStatus.result.isError);
    assert.equal(snapStatus.result.structuredContent.task.status, "completed");
    assert.equal(snapStatus.result.structuredContent.diff.available, false);
    assert.equal(snapStatus.result.structuredContent.diff.source, "snapshot");
    assert.equal(snapStatus.result.structuredContent.diff.reasonCode, "not_captured");

    // Legacy session brief preserved
    const sessRead = await server1.handleMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "codex_sync_context", arguments: { cwd: repoDir, action: "get" } },
    });
    assert.equal(sessRead.result.structuredContent.session.goal, "Legacy persistent goal");
    assert.equal(sessRead.result.structuredContent.session.activeThreadId, "thr_legacy_001");

    // Settings update & saveDiffSnapshots default (false)
    assert.equal(server1.store.getSettings().saveDiffSnapshots, false);
    await server1.handleMessage({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "codex_set_model", arguments: { model: "gpt-5.4" } },
    });
    await server1.handleMessage({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "codex_sync_context", arguments: { cwd: repoDir, action: "update", appendDecision: "Keep rollback schema compatible" } },
    });
  } finally {
    await server1.close();
  }

  // Restart with a fresh server instance and verify persistence + rollback schema compatibility
  const server2 = createConductorServer({ dataDir, autoCheckUpdates: false, openWorldHint: false });
  try {
    assert.equal(server2.store.getSettings().preferredModel, "gpt-5.4");
    assert.equal(server2.store.getSettings().fastModel, "gpt-5.1-codex-mini");
    assert.equal(server2.store.getTask("cdx_legacy_001")?.status, "completed");
    const briefAfter = server2.sharedSessions.getSession(repoDir);
    assert.equal(briefAfter?.goal, "Legacy persistent goal");
    assert.ok(briefAfter?.decisions.includes("Use zero runtime dependencies"));
    assert.ok(briefAfter?.decisions.includes("Keep rollback schema compatible"));

    const rawState = JSON.parse(fs.readFileSync(path.join(dataDir, "state.json"), "utf8"));
    const rawSessions = JSON.parse(fs.readFileSync(path.join(dataDir, "sessions.json"), "utf8"));
    assert.equal(rawState.version, 1);
    assert.ok(rawState.settings && rawState.tasks && rawState.tasks.cdx_legacy_001);
    assert.equal(rawSessions.version, 1);
    assert.ok(rawSessions.sessions && typeof rawSessions.sessions === "object");
  } finally {
    await server2.close();
    cleanupDir(tmpDir);
  }
});

test("Deferred artifact cleanup on failed persist and SharedSessionStore.save() disk merge", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-atomic-cleanup-"));
  const dataDir = path.join(tmpDir, "data");
  try {
    // 1. If clearFinished() fails to persist state.json, task directory + diff snapshot MUST remain intact
    const store = new TaskStore({ dataDir, saveDelayMs: 0, maxTasks: 2 });
    store.commitTask({
      taskId: "t_keep_on_err",
      status: "completed",
      createdAt: "2026-12-13T10:00:00.000Z",
      updatedAt: "2026-12-13T10:00:01.000Z",
    });
    store.writeDiffSnapshot("t_keep_on_err", { available: true, patch: "important diff" });
    const snapPath = store.getDiffSnapshotPath("t_keep_on_err");
    assert.equal(fs.existsSync(snapPath), true);

    const origRename = fs.renameSync;
    try {
      fs.renameSync = () => {
        const e = new Error("simulated persist error");
        /** @type {any} */ (e).code = "EIO";
        throw e;
      };
      assert.throws(() => store.clearFinished(), /simulated persist error/);
    } finally {
      fs.renameSync = origRename;
    }
    assert.ok(store.getTask("t_keep_on_err"), "task record must be restored on clearFinished failure");
    assert.equal(fs.existsSync(snapPath), true, "snapshot file must NOT be deleted when state.json write fails");

    // 2. SharedSessionStore.save() merges newer disk sessions & tombstones instead of overwriting them
    const sessA = new SharedSessionStore({ dataDir });
    const sessB = new SharedSessionStore({ dataDir });
    sessA.upsertBrief("proj-a", { goal: "Alpha" });
    sessB.upsertBrief("proj-b", { goal: "Beta" });
    // Stale sessA calls save() directly; proj-b from sessB MUST survive!
    sessA.save();
    const sessCheck = new SharedSessionStore({ dataDir });
    assert.equal(sessCheck.getSession("proj-a")?.goal, "Alpha");
    assert.equal(sessCheck.getSession("proj-b")?.goal, "Beta");
  } finally {
    cleanupDir(tmpDir);
  }
});
