"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile, execFileSync, spawn } = require("node:child_process");

const { TaskStore } = require("../src/store");
const { TelemetryStore } = require("../src/telemetry");
const { TaskManager } = require("../src/task-manager");
const { createConductorServer } = require("../src/server");
const { snapshotGitWorkspace, computeGitDelta, captureTaskDiffSnapshot } = require("../src/git-audit");

const MOCK_CODEX = path.resolve(__dirname, "fixtures", "mock-codex.mjs");

function cleanupDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 12, retryDelay: 80 });
  } catch {
    // Ignore transient Windows handle locks
  }
}

function initGitRepo(dir, files = { "note.txt": "initial\n" }) {
  fs.mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, windowsHide: true });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir, windowsHide: true });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir, windowsHide: true });
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, "utf8");
  }
  execFileSync("git", ["add", "."], { cwd: dir, windowsHide: true });
  execFileSync("git", ["commit", "-m", "initial"], { cwd: dir, windowsHide: true });
}

function makeMockResolver() {
  return () => ({
    ok: true,
    executable: process.execPath,
    spawnCommand: process.execPath,
    spawnPrefixArgs: [MOCK_CODEX],
    needsShellFallback: false,
    source: "test-mock",
  });
}

test("R05-A: snapshots preserve task A's diff after task B overwrites the same file and survive service restart; live shows B", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-r05a-"));
  const repoDir = path.join(tmpDir, "repo");
  const dataDir = path.join(tmpDir, "data");
  initGitRepo(repoDir, { "target.txt": "base\n" });

  try {
    // Service instance 1: enable saveDiffSnapshots, run Task A -> text A, then Task B -> text B
    const store1 = new TaskStore({ dataDir, saveDelayMs: 0 });
    const tel1 = new TelemetryStore({ dataDir });
    store1.setCollaborationEnabled(true);
    store1.updateSettings({ saveDiffSnapshots: true });
    const mgr1 = new TaskManager({
      store: store1,
      telemetry: tel1,
      resolver: makeMockResolver(),
      spawnFn: spawn,
    });
    const srv1 = createConductorServer({
      store: store1,
      telemetry: tel1,
      taskManager: mgr1,
      autoCheckUpdates: false,
      healthInspector: async () => ({ ok: true }),
    });

    const call1 = async (name, args) => {
      const r = await srv1.handleMessage({ jsonrpc: "2.0", id: Math.random(), method: "tools/call", params: { name, arguments: args } });
      return r.result;
    };

    const resA = await call1("codex_dispatch", {
      cwd: repoDir,
      role: "implementer",
      worktree: false,
      prompt: "TOUCH_FILE:target.txt=TEXT_FROM_TASK_A",
      syncWaitMs: 10000,
    });
    assert.equal(resA.structuredContent.task.status, "completed");
    const taskAId = resA.structuredContent.task.taskId;

    const resB = await call1("codex_dispatch", {
      cwd: repoDir,
      role: "implementer",
      worktree: false,
      prompt: "TOUCH_FILE:target.txt=TEXT_FROM_TASK_B",
      syncWaitMs: 10000,
    });
    assert.equal(resB.structuredContent.task.status, "completed");
    const taskBId = resB.structuredContent.task.taskId;

    // Ensure snapshot body is stored separately from state.json and NEVER leaks into telemetry.jsonl
    const parsedState = JSON.parse(fs.readFileSync(path.join(dataDir, "state.json"), "utf8"));
    assert.equal(Object.prototype.hasOwnProperty.call(parsedState.tasks[taskAId].diffSnapshotMeta, "patch"), false, "state.json must not embed diff snapshot patch body");
    assert.equal(fs.existsSync(store1.getDiffSnapshotPath(taskAId)), true, "diff-snapshot.json must exist separately under task dir");
    const rawTel = fs.readFileSync(path.join(dataDir, "telemetry.jsonl"), "utf8");
    assert.ok(!rawTel.includes("diff --git") && !rawTel.includes("diffSnapshot"), "diff snapshot must never enter telemetry.jsonl");

    await srv1.close();

    // Service instance 2 (restarted from disk)
    const store2 = new TaskStore({ dataDir, saveDelayMs: 0 });
    const mgr2 = new TaskManager({ store: store2, resolver: makeMockResolver(), spawnFn: spawn });
    const srv2 = createConductorServer({
      store: store2,
      taskManager: mgr2,
      autoCheckUpdates: false,
      healthInspector: async () => ({ ok: true }),
    });
    const call2 = async (name, args) => {
      const r = await srv2.handleMessage({ jsonrpc: "2.0", id: Math.random(), method: "tools/call", params: { name, arguments: args } });
      return r.result;
    };

    // Snapshot query for A still shows TEXT_FROM_TASK_A
    const snapA = (await call2("codex_status", { taskId: taskAId, includeDiff: true, diffSource: "snapshot" })).structuredContent.diff;
    assert.equal(snapA.available, true);
    assert.equal(snapA.source, "snapshot");
    assert.equal(snapA.taskId, taskAId);
    assert.ok(snapA.capturedAt);
    assert.ok(snapA.baseHead);
    assert.match(snapA.patch, /\+TEXT_FROM_TASK_A/);
    assert.ok(!snapA.patch.includes("TEXT_FROM_TASK_B"), "Task A snapshot must NOT contain Task B's later edit");

    // Snapshot query for B shows TEXT_FROM_TASK_B (and its diff vs Task A's pre-existing content!)
    const snapB = (await call2("codex_status", { taskId: taskBId, includeDiff: true, diffSource: "snapshot" })).structuredContent.diff;
    assert.equal(snapB.available, true);
    assert.equal(snapB.source, "snapshot");
    assert.match(snapB.patch, /\+TEXT_FROM_TASK_B/);

    // Live query (default) for Task A shows current workspace content (TEXT_FROM_TASK_B) with explicit live metadata
    const liveA = (await call2("codex_status", { taskId: taskAId, includeDiff: true })).structuredContent.diff;
    assert.equal(liveA.available, true);
    assert.equal(liveA.source, "live");
    assert.equal(liveA.sourceLabel, "current workspace");
    assert.ok(liveA.readAt);
    assert.match(liveA.patch, /\+TEXT_FROM_TASK_B/);

    await srv2.close();
  } finally {
    cleanupDir(tmpDir);
  }
});

test("R05-B: pre-existing dirty edits are not misattributed; untracked, binary, and oversized files are explicitly listed", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-r05b-"));
  const repoDir = path.join(tmpDir, "repo");
  const dataDir = path.join(tmpDir, "data");
  initGitRepo(repoDir, {
    "dirty.txt": "line1\nline2\n",
    "untouched-dirty.txt": "pre-old\n",
  });

  try {
    // Pre-existing uncommitted edits BEFORE task starts
    fs.writeFileSync(path.join(repoDir, "dirty.txt"), "line1\nPREEXISTING_EDIT\nline2\n", "utf8");
    fs.writeFileSync(path.join(repoDir, "untouched-dirty.txt"), "PREEXISTING_OTHER\n", "utf8");

    const store = new TaskStore({ dataDir, saveDelayMs: 0 });
    store.updateSettings({ saveDiffSnapshots: true });

    // Custom spawn that mutates dirty.txt (adding task line), creates untracked text, binary, and oversized files
    const { EventEmitter } = require("node:events");
    const { PassThrough } = require("node:stream");
    const manager = new TaskManager({
      store,
      resolver: makeMockResolver(),
      snapshotMaxFileBytes: 4096, // tight per-file cap to test oversized classification cleanly
      spawnFn(_cmd, args) {
        const child = new EventEmitter();
        child.pid = 55001;
        child.stdin = new PassThrough();
        child.stdout = new PassThrough();
        child.stderr = new PassThrough();
        child.kill = () => true;
        setImmediate(() => {
          // 1. Append task edit to pre-existing dirty.txt
          fs.writeFileSync(path.join(repoDir, "dirty.txt"), "line1\nPREEXISTING_EDIT\nline2\nTASK_ONLY_EDIT\n", "utf8");
          // 2. New untracked text file
          fs.writeFileSync(path.join(repoDir, "untracked.txt"), "brand new untracked\n", "utf8");
          // 3. Binary file (contains NUL bytes)
          fs.writeFileSync(path.join(repoDir, "asset.bin"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02, 0x03]));
          // 4. Oversized file (> 4096 bytes)
          fs.writeFileSync(path.join(repoDir, "huge.txt"), "X".repeat(6000) + "\n", "utf8");

          const outIdx = args.indexOf("-o");
          if (outIdx >= 0 && args[outIdx + 1]) {
            fs.writeFileSync(args[outIdx + 1], "Edited files", "utf8");
          }
          child.stdout.write(`${JSON.stringify({ type: "thread.started", thread_id: "th_r05b" })}\n`);
          child.stdout.end();
          child.emit("close", 0, null);
        });
        return child;
      },
    });

    const t = await manager.dispatch({ cwd: repoDir, role: "implementer", worktree: false, prompt: "edit mix", reuseSession: false });
    await manager.waitForTasks({ taskIds: [t.taskId], timeoutMs: 5000 });

    const snap = await manager.getTaskDiff(t.taskId, 32 * 1024, { diffSource: "snapshot" });
    assert.equal(snap.available, true);
    assert.equal(snap.source, "snapshot");
    assert.equal(snap.complete, false, "snapshot with binary & oversized files must be marked complete=false");
    assert.ok(!snap.patch.includes("No workspace changes"), "must never report no changes");

    // Pre-existing untouched dirty file excluded; pre-existing line in dirty.txt NOT shown as added (+)
    assert.ok(!snap.files.includes("untouched-dirty.txt"), "untouched pre-existing dirty file must not be attributed");
    assert.match(snap.patch, /\+TASK_ONLY_EDIT/);
    assert.ok(!snap.patch.includes("+PREEXISTING_EDIT"), "pre-existing edit must NOT be misattributed as added line");

    // Untracked text captured
    assert.match(snap.patch, /\+brand new untracked/);

    // Binary and oversized files listed explicitly in incompleteFiles
    const byPath = new Map(snap.incompleteFiles.map((f) => [f.path, f]));
    assert.equal(byPath.get("asset.bin")?.reason, "binary");
    assert.equal(byPath.get("huge.txt")?.reason, "oversized");
  } finally {
    cleanupDir(tmpDir);
  }
});

test("R05-C: deleted worktree preserves snapshot review, refuses live main-workspace fallback, handles legacy task, and cleans up fully", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-r05c-"));
  const mainRepo = path.join(tmpDir, "main-repo");
  const linkedWt = path.join(tmpDir, "isolated-wt");
  const dataDir = path.join(tmpDir, "data");
  initGitRepo(mainRepo, { "shared.txt": "main-base\n" });
  execFileSync("git", ["worktree", "add", "-b", "wt-snap", linkedWt], { cwd: mainRepo, windowsHide: true });

  try {
    // Also modify mainRepo so we can prove live diff does NOT leak mainRepo's edits!
    fs.writeFileSync(path.join(mainRepo, "shared.txt"), "MAIN_WORKSPACE_SECRET\n", "utf8");

    const store = new TaskStore({ dataDir, saveDelayMs: 0 });
    store.updateSettings({ saveDiffSnapshots: true });

    const { EventEmitter } = require("node:events");
    const { PassThrough } = require("node:stream");
    const manager = new TaskManager({
      store,
      resolver: makeMockResolver(),
      spawnFn(_cmd, args) {
        const child = new EventEmitter();
        child.pid = 55002;
        child.stdin = new PassThrough();
        child.stdout = new PassThrough();
        child.stderr = new PassThrough();
        child.kill = () => true;
        setImmediate(() => {
          if (fs.existsSync(linkedWt)) {
            fs.writeFileSync(path.join(linkedWt, "shared.txt"), "WORKTREE_EDIT_CONTENT\n", "utf8");
          }
          const outIdx = args.indexOf("-o");
          if (outIdx >= 0 && args[outIdx + 1]) {
            fs.writeFileSync(args[outIdx + 1], "Done in worktree", "utf8");
          }
          child.stdout.write(`${JSON.stringify({ type: "thread.started", thread_id: "th_wt", worktree_path: linkedWt })}\n`);
          child.stdout.end();
          child.emit("close", 0, null);
        });
        return child;
      },
    });

    const wtTask = await manager.dispatch({ cwd: mainRepo, role: "refactorer", worktree: true, prompt: "wt edit", reuseSession: false });
    await manager.waitForTasks({ taskIds: [wtTask.taskId], timeoutMs: 5000 });

    // Remove the isolated worktree completely
    execFileSync("git", ["worktree", "remove", "--force", linkedWt], { cwd: mainRepo, windowsHide: true });
    assert.equal(fs.existsSync(linkedWt), false);

    // 1. Saved snapshot MUST STILL be reviewable after worktree deletion
    const snap = await manager.getTaskDiff(wtTask.taskId, 32 * 1024, { diffSource: "snapshot" });
    assert.equal(snap.available, true);
    assert.equal(snap.source, "snapshot");
    assert.match(snap.patch, /\+WORKTREE_EDIT_CONTENT/);
    assert.ok(!snap.patch.includes("MAIN_WORKSPACE_SECRET"));

    // 2. Live query on deleted worktree MUST return unavailable and MUST NOT fall back to mainRepo!
    const live = await manager.getTaskDiff(wtTask.taskId, 32 * 1024, { diffSource: "live" });
    assert.equal(live.available, false);
    assert.equal(live.source, "live");
    assert.equal(live.reasonCode, "worktree_deleted");
    assert.ok(!live.patch.includes("MAIN_WORKSPACE_SECRET"), "live query must never read main workspace after worktree deletion");

    // 3. Legacy task without snapshot returns unavailable with explicit reason, preserves task status, allows switching to live
    store.putTask({
      taskId: "cdx_legacy_task",
      status: "completed",
      cwd: mainRepo,
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    const legacySnap = await manager.getTaskDiff("cdx_legacy_task", 32 * 1024, { diffSource: "snapshot" });
    assert.equal(legacySnap.available, false);
    assert.equal(legacySnap.source, "snapshot");
    assert.equal(legacySnap.reasonCode, "not_captured");
    assert.equal(legacySnap.canSwitchToLive, true);
    assert.equal(store.getTask("cdx_legacy_task").status, "completed");

    // 4. Clearing finished task history deletes BOTH snapshot body file and task index record
    const snapFilePath = store.getDiffSnapshotPath(wtTask.taskId);
    assert.equal(fs.existsSync(snapFilePath), true);
    const removed = store.clearFinished();
    assert.ok(removed >= 2);
    assert.equal(fs.existsSync(snapFilePath), false, "snapshot body file must be deleted on clearFinished");
    assert.equal(store.getTask(wtTask.taskId), null, "task index record must be removed on clearFinished");

    // 5. Worktree task whose worktreePath was never captured (or removed before finalize) MUST NOT misattribute main-workspace dirty changes
    const uncapturedTask = await manager.dispatch({ cwd: mainRepo, role: "refactorer", worktree: true, prompt: "uncaptured wt", reuseSession: false });
    // Note: spawnFn above always wrote linkedWt (which no longer exists!) -> worktree_deleted before finalize
    await manager.waitForTasks({ taskIds: [uncapturedTask.taskId], timeoutMs: 5000 });
    const uncapSnap = await manager.getTaskDiff(uncapturedTask.taskId, 32 * 1024, { diffSource: "snapshot" });
    assert.equal(uncapSnap.available, false);
    assert.equal(uncapSnap.reasonCode, "worktree_deleted");
    assert.ok(!uncapSnap.patch.includes("MAIN_WORKSPACE_SECRET"));
  } finally {
    try { execFileSync("git", ["worktree", "remove", "--force", linkedWt], { cwd: mainRepo, windowsHide: true }); } catch {}
    cleanupDir(tmpDir);
  }
});

test("E4 & E5: detects single-side staged/unstaged diff failures, --no-index errors, and preserves hunk header-like lines verbatim", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-e4e5-"));
  const unbornRepo = path.join(tmpDir, "unborn");
  const dirtyRepo = path.join(tmpDir, "dirty");
  try {
    // 1. Unborn repo: app.txt created, staged, and further edited during task; single-side diff failure marks git_diff_failed
    fs.mkdirSync(unbornRepo, { recursive: true });
    execFileSync("git", ["init", "-b", "main"], { cwd: unbornRepo, windowsHide: true });
    const beforeUnborn = await snapshotGitWorkspace(unbornRepo, execFile);
    fs.writeFileSync(path.join(unbornRepo, "app.txt"), "staged-v1\n", "utf8");
    execFileSync("git", ["add", "app.txt"], { cwd: unbornRepo, windowsHide: true });
    fs.writeFileSync(path.join(unbornRepo, "app.txt"), "staged-v1\nunstaged-v2\n", "utf8");
    const afterUnborn = await snapshotGitWorkspace(unbornRepo, execFile);
    const deltaUnborn = await computeGitDelta(beforeUnborn, afterUnborn, execFile);

    const snapUnstagedFail = await captureTaskDiffSnapshot(
      beforeUnborn,
      afterUnborn,
      deltaUnborn,
      { taskId: "e4-unstaged-fail" },
      (file, args, opts, cb) => {
        if (args.includes("diff") && !args.includes("--cached")) {
          const e = Object.assign(new Error("unstaged git error"), { code: 128 });
          return process.nextTick(cb, e, "", "fatal: unstaged diff error");
        }
        return execFile(file, args, opts, cb);
      }
    );
    assert.equal(snapUnstagedFail.complete, false);
    assert.ok(snapUnstagedFail.incompleteFiles.some((f) => f.path === "app.txt" && f.reason === "git_diff_failed" && /unstaged/i.test(f.detail)));
    assert.doesNotMatch(snapUnstagedFail.patch, /File mode or index metadata changed/);

    // Reverse: staged fails with exit 128, unstaged succeeds -> also marks git_diff_failed
    const snapStagedFail = await captureTaskDiffSnapshot(
      beforeUnborn,
      afterUnborn,
      deltaUnborn,
      { taskId: "e4-staged-fail" },
      (file, args, opts, cb) => {
        if (args.includes("diff") && args.includes("--cached")) {
          const e = Object.assign(new Error("staged git error"), { code: 128 });
          return process.nextTick(cb, e, "", "fatal: staged diff error");
        }
        return execFile(file, args, opts, cb);
      }
    );
    assert.equal(snapStagedFail.complete, false);
    assert.ok(snapStagedFail.incompleteFiles.some((f) => f.path === "app.txt" && f.reason === "git_diff_failed" && /staged/i.test(f.detail)));

    // 2. Pre-existing dirty file: --no-index exit 1 succeeds preserving "--- "/"+++ "/"diff --git " hunk content; exit 2 fails cleanly
    initGitRepo(dirtyRepo, { "doc.md": "base\n" });
    fs.writeFileSync(path.join(dirtyRepo, "doc.md"), "-- old item\n  keep indent\n", "utf8");
    const beforeDirty = await snapshotGitWorkspace(dirtyRepo, execFile, { capturePreexistingBaselines: true });
    fs.writeFileSync(path.join(dirtyRepo, "doc.md"), "++ new item\n  keep indent\ndiff --git literal body\n", "utf8");
    const afterDirty = await snapshotGitWorkspace(dirtyRepo, execFile);
    const deltaDirty = await computeGitDelta(beforeDirty, afterDirty, execFile);

    const snapOk = await captureTaskDiffSnapshot(beforeDirty, afterDirty, deltaDirty, { taskId: "e5-ok" }, execFile);
    assert.equal(snapOk.complete, true);
    assert.match(snapOk.patch, /^--- a\/doc\.md\r?\n\+\+\+ b\/doc\.md$/m);
    assert.match(snapOk.patch, /^--- old item\r?\n\+\+\+ new item$/m);
    assert.match(snapOk.patch, /^   keep indent$/m);
    assert.match(snapOk.patch, /^\+diff --git literal body$/m);

    const snapNoIndexErr = await captureTaskDiffSnapshot(
      beforeDirty,
      afterDirty,
      deltaDirty,
      { taskId: "e4-noindex-err" },
      (file, args, opts, cb) => {
        if (args.includes("--no-index")) {
          const e = Object.assign(new Error("no-index fatal"), { code: 128 });
          return process.nextTick(cb, e, "", "fatal: no-index error");
        }
        return execFile(file, args, opts, cb);
      }
    );
    assert.equal(snapNoIndexErr.complete, false);
    assert.ok(snapNoIndexErr.incompleteFiles.some((f) => f.path === "doc.md" && f.reason === "git_diff_failed"));
  } finally {
    cleanupDir(tmpDir);
  }
});
