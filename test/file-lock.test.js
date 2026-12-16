"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const {
  LockTimeoutError,
  withFileLockSync,
  withFileLockAsync,
  resolveWorkspaceLockPath,
  acquireWorkspaceLock,
} = require("../src/file-lock");

function initGitRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, windowsHide: true });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir, windowsHide: true });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir, windowsHide: true });
  fs.writeFileSync(path.join(dir, "a.txt"), "hello\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: dir, windowsHide: true });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir, windowsHide: true });
}

test("withFileLockSync reclaims confirmed-dead lock holder and never steals live holder (R04-D)", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-lock-"));
  const lockPath = path.join(tmpDir, "state.json.lock");
  try {
    // 1. Dead PID lock -> reclaimed cleanly
    fs.writeFileSync(
      lockPath,
      JSON.stringify({
        lockId: "dead-1",
        pid: 999999,
        hostname: os.hostname(),
        purpose: "state",
        createdAt: new Date(Date.now() - 1000).toISOString(),
        updatedAt: new Date(Date.now() - 1000).toISOString(),
      }),
      "utf8"
    );
    const val = withFileLockSync(lockPath, () => "recovered", {
      timeoutMs: 200,
      isPidAliveFn: () => false,
    });
    assert.equal(val, "recovered");
    assert.equal(fs.existsSync(lockPath), false, "lock must be released after fn");

    // 2. Live long-running PID lock (even hours old) -> MUST NOT be stolen!
    const oldTs = new Date(Date.now() - 5 * 3600 * 1000).toISOString();
    fs.writeFileSync(
      lockPath,
      JSON.stringify({
        lockId: "alive-long-task",
        pid: process.pid,
        hostname: os.hostname(),
        purpose: "workspace-write",
        createdAt: oldTs,
        updatedAt: oldTs,
      }),
      "utf8"
    );
    assert.throws(
      () =>
        withFileLockSync(lockPath, () => "should-not-run", {
          timeoutMs: 80,
          retryDelayMs: 10,
          isPidAliveFn: () => true,
        }),
      (err) => err instanceof LockTimeoutError && err.code === "ELOCKTIMEOUT" && err.retryable === true
    );
    const stillThere = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    assert.equal(stillThere.lockId, "alive-long-task", "live holder lock must stay intact");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("resolveWorkspaceLockPath shares lock for same worktree and separates linked worktrees (R04-C)", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-wtlock-"));
  const repoDir = path.join(tmpDir, "repo");
  const subDir = path.join(repoDir, "nested", "dir");
  const linkedWt = path.join(tmpDir, "linked-wt");
  try {
    initGitRepo(repoDir);
    fs.mkdirSync(subDir, { recursive: true });
    execFileSync("git", ["worktree", "add", "-b", "wt-branch", linkedWt], { cwd: repoDir, windowsHide: true });

    const r1 = await resolveWorkspaceLockPath(repoDir);
    const r2 = await resolveWorkspaceLockPath(subDir);
    const r3 = await resolveWorkspaceLockPath(linkedWt);

    assert.equal(r1.lockPath, r2.lockPath, "repo root and subdir must share one lock file");
    assert.notEqual(r1.lockPath, r3.lockPath, "linked worktree must get an independent lock file");

    // Acquire lock on repoDir and linkedWt simultaneously -> both succeed!
    const h1 = await acquireWorkspaceLock(repoDir, { taskId: "t1", timeoutMs: 200 });
    const h3 = await acquireWorkspaceLock(linkedWt, { taskId: "t3", timeoutMs: 200 });
    assert.equal(h1.acquired, true);
    assert.equal(h3.acquired, true);

    // Second lock on same worktree (subDir) times out with retryable error while h1 is alive
    await assert.rejects(
      acquireWorkspaceLock(subDir, { taskId: "t2", timeoutMs: 120, retryIntervalMs: 15 }),
      (err) => err instanceof LockTimeoutError && err.retryable === true
    );

    // Git status must stay clean while locks are held
    const status = execFileSync("git", ["status", "--short"], { cwd: repoDir, encoding: "utf8", windowsHide: true });
    assert.equal(status.trim(), "");

    h1.release();
    h3.release();

    // After release, acquisition succeeds immediately
    const h2 = await acquireWorkspaceLock(subDir, { taskId: "t2-retry", timeoutMs: 200 });
    assert.equal(h2.acquired, true);
    h2.release();
  } finally {
    try { execFileSync("git", ["worktree", "remove", "--force", linkedWt], { cwd: repoDir, windowsHide: true }); } catch {}
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("stale lock reclamation uses atomic .reclaim guard and preserves mutual exclusion under concurrent reclaimers", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-reclaim-race-"));
  const repoDir = path.join(tmpDir, "repo");
  try {
    initGitRepo(repoDir);
    const { lockPath } = await resolveWorkspaceLockPath(repoDir);
    // Write a dead-PID lockfile
    fs.writeFileSync(
      lockPath,
      JSON.stringify({
        lockId: "dead-race-holder",
        pid: 999998,
        hostname: os.hostname(),
        purpose: "workspace-write",
        createdAt: new Date(Date.now() - 2000).toISOString(),
        updatedAt: new Date(Date.now() - 2000).toISOString(),
      }),
      "utf8"
    );

    // Pre-hold `.reclaim` with live PID -> reclaimer must NOT unlink lockPath
    const reclaimPath = `${lockPath}.reclaim`;
    fs.writeFileSync(
      reclaimPath,
      JSON.stringify({ pid: process.pid, hostname: os.hostname(), targetLockId: "dead-race-holder" }),
      "utf8"
    );
    await assert.rejects(
      acquireWorkspaceLock(repoDir, {
        taskId: "blocked-by-reclaim",
        timeoutMs: 80,
        retryIntervalMs: 15,
        isPidAliveFn: (pid) => pid === process.pid,
      }),
      (err) => err instanceof LockTimeoutError
    );
    assert.equal(fs.existsSync(lockPath), true, "lockPath must not be unlinked while another reclaimer holds .reclaim");
    fs.unlinkSync(reclaimPath);

    // Race two concurrent acquireWorkspaceLock calls against the dead lock: strictly 1 acquires while holding
    let activeCount = 0;
    let peakActive = 0;
    const runAcquirer = async (id) => {
      const h = await acquireWorkspaceLock(repoDir, {
        taskId: id,
        timeoutMs: 1500,
        retryIntervalMs: 10,
        isPidAliveFn: (pid) => pid === process.pid,
      });
      activeCount += 1;
      peakActive = Math.max(peakActive, activeCount);
      await new Promise((r) => setTimeout(r, 60));
      assert.equal(fs.existsSync(lockPath), true, "winner lockfile must still exist while held");
      const cur = JSON.parse(fs.readFileSync(lockPath, "utf8"));
      assert.equal(cur.lockId, h.lockId, "winner lockId must not be overwritten");
      activeCount -= 1;
      h.release();
    };
    await Promise.all([runAcquirer("r1"), runAcquirer("r2")]);
    assert.equal(peakActive, 1, "peak concurrent holders across competing stale-lock reclaimers must be 1");
    assert.equal(fs.existsSync(reclaimPath), false, ".reclaim guard must be cleaned up");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 12, retryDelay: 80 });
  }
});

test("withFileLockSync and withFileLockAsync refuse junction/symlink lock paths without invoking fn or creating target", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-lock-link-"));
  const targetDir = path.join(tmpDir, "missing-target");
  const linkPath = path.join(tmpDir, "link.lock");
  let madeLink = false;
  try {
    // Directory junctions work on Windows without admin/developer mode.
    fs.symlinkSync(targetDir, linkPath, "junction");
    madeLink = true;
  } catch {
    try {
      fs.symlinkSync(targetDir, linkPath);
      madeLink = true;
    } catch {
      // Fall back to a stubbed lstatSync below when symlinks are unavailable.
    }
  }
  const origLstatSync = fs.lstatSync;
  if (!madeLink) {
    fs.lstatSync = function (p, opts) {
      if (p === linkPath) {
        return {
          isSymbolicLink: () => true,
          isFile: () => false,
          isDirectory: () => false,
          mtimeMs: Date.now(),
        };
      }
      return origLstatSync.call(fs, p, opts);
    };
  }
  let fnCalled = 0;
  try {
    assert.throws(
      () => withFileLockSync(linkPath, () => { fnCalled += 1; return "x"; }, { timeoutMs: 200 }),
      /Refusing symlink lock file/
    );
    await assert.rejects(
      () => withFileLockAsync(linkPath, async () => { fnCalled += 1; return "x"; }, { timeoutMs: 200 }),
      /Refusing symlink lock file/
    );
    assert.equal(fnCalled, 0, "fn must not run for symlink/junction lock paths");
    assert.equal(fs.existsSync(targetDir), false, "must not create the missing symlink/junction target");
  } finally {
    fs.lstatSync = origLstatSync;
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 12, retryDelay: 80 });
  }
});
