"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const {
  buildWorkerSpawnOptions,
  stripEnvKey,
  killProcessTree,
  signalProcessTreeSync,
} = require("../src/process-control");
const { AppServerClient } = require("../src/app-server-client");
const { DYNAMIC_PROVIDER_ENV_KEY } = require("../src/external-providers");
const { TaskStore } = require("../src/store");
const { TaskManager } = require("../src/task-manager");

const MOCK_CODEX = path.resolve(__dirname, "fixtures", "mock-codex.mjs");

test("P1-2: buildWorkerSpawnOptions enables detached process group on POSIX and preserves injected env", () => {
  const customEnv = { CUSTOM_FLAG: "yes", NO_PROXY: "internal.local" };
  const posixOpts = buildWorkerSpawnOptions({ cwd: "/tmp/repo", env: customEnv, platform: "linux" });
  assert.equal(posixOpts.detached, true);
  assert.equal(posixOpts.env.CUSTOM_FLAG, "yes");
  assert.match(posixOpts.env.NO_PROXY, /127\.0\.0\.1/);

  const winOpts = buildWorkerSpawnOptions({ cwd: "D:\\repo", env: customEnv, platform: "win32" });
  assert.equal(winOpts.detached, undefined);
  assert.equal(winOpts.windowsHide, true);
  assert.equal(winOpts.env.CUSTOM_FLAG, "yes");
});

test("P1-2: killProcessTree signals POSIX process group (-pid) with SIGTERM -> SIGKILL and falls back on ESRCH", async () => {
  const calls = [];
  await killProcessTree(4242, null, {
    platform: "linux",
    graceMs: 10,
    killFn: (targetPid, sig) => {
      calls.push([targetPid, sig]);
      if (sig === 0) return true;
    },
  });
  assert.deepEqual(calls, [
    [-4242, "SIGTERM"],
    [-4242, "SIGKILL"],
    [4242, 0],
    [4242, "SIGKILL"],
  ]);

  // Fallback to child.kill when process group -pid returns ESRCH
  const fallbackSignals = [];
  const mockChild = {
    kill: (sig) => { fallbackSignals.push(sig); },
  };
  await killProcessTree(9999, mockChild, {
    platform: "darwin",
    graceMs: 5,
    killFn: (targetPid, sig) => {
      if (targetPid < 0) {
        const err = new Error("no such group");
        err.code = "ESRCH";
        throw err;
      }
      if (sig === 0) {
        const err = new Error("exited");
        err.code = "ESRCH";
        throw err;
      }
    },
  });
  assert.deepEqual(fallbackSignals, ["SIGTERM"]);

  // Sync helper targets -pid on POSIX and honors explicit SIGKILL escalation
  const syncCalls = [];
  signalProcessTreeSync(5555, null, {
    platform: "linux",
    killFn: (p, s) => syncCalls.push([p, s]),
  });
  signalProcessTreeSync(5555, null, {
    platform: "linux",
    signal: "SIGKILL",
    killFn: (p, s) => syncCalls.push([p, s]),
  });
  assert.deepEqual(syncCalls, [
    [-5555, "SIGTERM"],
    [-5555, "SIGKILL"],
  ]);
});

test("Shutdown quiescing prevents queued and preparing tasks from launching during shutdown", async () => {
  const { TaskScheduler } = require("../src/task-scheduler");
  const scheduler = new TaskScheduler({ maxConcurrent: 2 });
  let releaseFirst;
  const firstRunDone = new Promise((resolve) => { releaseFirst = resolve; });
  let releasePrep;
  const prepDone = new Promise((resolve) => { releasePrep = resolve; });
  let secondLaunched = false;
  let prepTaskLaunched = false;

  await scheduler.schedule({
    taskId: "t1",
    lockKey: "repo-lock",
    onCreate: () => ({ taskId: "t1", status: "running" }),
    getTask: () => ({ taskId: "t1", status: "running" }),
    launch: () => ({ run: () => firstRunDone }),
  });
  await scheduler.schedule({
    taskId: "t2",
    lockKey: "repo-lock",
    onCreate: () => ({ taskId: "t2", status: "queued" }),
    getTask: () => ({ taskId: "t2", status: "queued" }),
    launch: () => {
      secondLaunched = true;
      return { run: async () => {} };
    },
  });
  const prepSchedule = scheduler.schedule({
    taskId: "t_prep",
    onCreate: () => ({ taskId: "t_prep", status: "preparing" }),
    getTask: () => ({ taskId: "t_prep", status: "preparing" }),
    prepare: () => prepDone,
    launch: () => {
      prepTaskLaunched = true;
      return { run: async () => {} };
    },
  });

  scheduler.quiesceForShutdown();
  await assert.rejects(
    () => scheduler.schedule({
      taskId: "t3",
      onCreate: () => ({ taskId: "t3" }),
      getTask: () => ({ taskId: "t3" }),
      launch: () => ({ run: async () => {} }),
    }),
    /shutting down/i
  );
  releasePrep();
  await prepSchedule;
  releaseFirst();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(secondLaunched, false, "queued task must never launch after quiesceForShutdown()");
  assert.equal(prepTaskLaunched, false, "preparing task must never launch after quiesceForShutdown()");
  assert.equal(scheduler.activeSlotCount(), 0);
});

test("P1-2 (live POSIX): detached worker and spawned grandchild both exit on killProcessTree", { skip: process.platform === "win32" }, async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-p12-posix-"));
  const childPidFile = path.join(tmpDir, "grandchild.pid");
  const script = `
    const fs = require("fs");
    const { spawn } = require("child_process");
    const gc = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    fs.writeFileSync(${JSON.stringify(childPidFile)}, String(gc.pid), "utf8");
    setInterval(() => {}, 1000);
  `;
  const proc = spawn(process.execPath, ["-e", script], buildWorkerSpawnOptions({ cwd: tmpDir }));
  try {
    const deadline = Date.now() + 5000;
    while (!fs.existsSync(childPidFile) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25));
    }
    const gcPid = Number(fs.readFileSync(childPidFile, "utf8").trim());
    assert.ok(Number.isInteger(gcPid) && gcPid > 0);
    await killProcessTree(proc.pid, proc, { graceMs: 100 });
    await new Promise((r) => setTimeout(r, 150));
    assert.throws(() => process.kill(gcPid, 0), { code: "ESRCH" });
  } finally {
    try { process.kill(-proc.pid, "SIGKILL"); } catch {}
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("P3-3: TaskManager uses injected this.env for CODEX_IDLE_TIMEOUT_MS and worker spawn environment", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-p33-env-"));
  try {
    const store = new TaskStore({ dataDir: tmpDir, saveDelayMs: 0 });
    let capturedEnv = null;
    const manager = new TaskManager({
      store,
      env: {
        ...process.env,
        CODEX_IDLE_TIMEOUT_MS: "12345",
        CODEX_TEST_INJECTED_MARKER: "from-di-env",
      },
      resolver: () => ({
        ok: true,
        executable: process.execPath,
        spawnCommand: process.execPath,
        spawnPrefixArgs: [MOCK_CODEX],
        needsShellFallback: false,
        source: "test-mock",
      }),
      spawnFn: (cmd, args, opts) => {
        capturedEnv = opts.env;
        return spawn(cmd, args, opts);
      },
    });
    assert.equal(manager.defaultIdleTimeoutMs, 12345);
    const task = await manager.dispatch({ cwd: tmpDir, role: "reviewer", prompt: "env di check" });
    await manager.waitForTasks({ taskIds: [task.taskId], timeoutMs: 8000 });
    assert.ok(capturedEnv);
    assert.equal(capturedEnv.CODEX_TEST_INJECTED_MARKER, "from-di-env");
    assert.match(capturedEnv.NO_PROXY, /127\.0\.0\.1/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("stripEnvKey and AppServerClient scrub ambient provider API keys (case-insensitively on win32)", async () => {
  const winOpts = buildWorkerSpawnOptions({
    cwd: "D:\\repo",
    env: { codex_conductor_provider_api_key: "stale-lower", OTHER: "keep" },
    extraEnv: { [DYNAMIC_PROVIDER_ENV_KEY]: undefined },
    platform: "win32",
  });
  assert.equal(Object.keys(winOpts.env).some((k) => k.toLowerCase() === DYNAMIC_PROVIDER_ENV_KEY.toLowerCase()), false);
  assert.equal(winOpts.env.OTHER, "keep");

  const winOverride = buildWorkerSpawnOptions({
    cwd: "D:\\repo",
    env: { codex_conductor_provider_api_key: "stale-lower" },
    extraEnv: { [DYNAMIC_PROVIDER_ENV_KEY]: "sk-fresh-1" },
    platform: "win32",
  });
  assert.equal(winOverride.env.codex_conductor_provider_api_key, undefined);
  assert.equal(winOverride.env[DYNAMIC_PROVIDER_ENV_KEY], "sk-fresh-1");

  const posixEnv = { codex_conductor_provider_api_key: "other-case", [DYNAMIC_PROVIDER_ENV_KEY]: "stale" };
  stripEnvKey(posixEnv, DYNAMIC_PROVIDER_ENV_KEY, "linux");
  assert.equal(posixEnv[DYNAMIC_PROVIDER_ENV_KEY], undefined);
  assert.equal(posixEnv.codex_conductor_provider_api_key, "other-case");

  const prevVal = process.env[DYNAMIC_PROVIDER_ENV_KEY];
  process.env[DYNAMIC_PROVIDER_ENV_KEY] = "sk-ambient-leak-9999";
  let capturedAppEnv = null;
  const client = new AppServerClient({
    resolver: () => ({
      ok: true,
      executable: process.execPath,
      spawnCommand: process.execPath,
      spawnPrefixArgs: [MOCK_CODEX],
      needsShellFallback: false,
      source: "test-mock",
    }),
    spawnFn: (cmd, args, opts) => {
      capturedAppEnv = opts.env;
      return spawn(cmd, args, opts);
    },
  });
  try {
    const listed = await client.listModels({ forceRefresh: true });
    assert.equal(listed.ok, true);
    assert.ok(capturedAppEnv);
    assert.equal(
      Object.keys(capturedAppEnv).some((k) => k.toLowerCase() === DYNAMIC_PROVIDER_ENV_KEY.toLowerCase()),
      false,
      "codex app-server must not inherit ambient CODEX_CONDUCTOR_PROVIDER_API_KEY"
    );
  } finally {
    await client.close();
    if (prevVal === undefined) delete process.env[DYNAMIC_PROVIDER_ENV_KEY];
    else process.env[DYNAMIC_PROVIDER_ENV_KEY] = prevVal;
  }
});
