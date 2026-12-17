"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  TaskStore,
  DEFAULT_UPDATE_CHECK_INTERVAL_HOURS,
  MIN_UPDATE_CHECK_INTERVAL_HOURS,
  MAX_UPDATE_CHECK_INTERVAL_HOURS,
} = require("../src/store");

test("TaskStore persists tasks atomically, appends events, and reconciles stale running tasks", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-store-"));
  try {
    const store1 = new TaskStore({ dataDir: tmpDir });
    store1.putTask({
      taskId: "t1",
      status: "running",
      pid: 99999999,
      serverPid: 88888888,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    store1.appendEvent("t1", { kind: "thread_started", threadId: "th_1" });
    store1.flush();

    const store2 = new TaskStore({ dataDir: tmpDir });
    const reconciled = store2.reconcileStaleTasks(process.pid);
    assert.deepEqual(reconciled, ["t1"]);
    assert.equal(store2.getTask("t1").status, "interrupted");
    assert.equal(store2.readEvents("t1").length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("TaskStore.ensureTaskDir rejects symlinked or non-directory task paths", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-store-dir-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const store = new TaskStore({ dataDir: path.join(tmpDir, "data") });
  const outside = path.join(tmpDir, "outside");
  fs.mkdirSync(outside, { recursive: true });
  fs.mkdirSync(store.tasksDir, { recursive: true });
  const linkDir = store.getTaskDir("t_link");
  try {
    fs.symlinkSync(outside, linkDir, process.platform === "win32" ? "junction" : "dir");
  } catch (err) {
    if (process.platform === "win32") {
      t.skip("Windows symlink or junction creation unavailable: " + err.message);
      return;
    }
    throw err;
  }
  assert.throws(() => store.ensureTaskDir("t_link"), /symlink|non-directory/i);
  const fileTask = store.getTaskDir("t_file");
  fs.writeFileSync(fileTask, "not a dir");
  assert.throws(() => store.ensureTaskDir("t_file"));
});

test("TaskStore.ensureTaskDir rejects a symlinked tasks directory and allows aliases above dataDir", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-store-tasks-link-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const store = new TaskStore({ dataDir: path.join(tmpDir, "data") });
  const outside = path.join(tmpDir, "outside-tasks");
  fs.mkdirSync(outside, { recursive: true });
  fs.rmSync(store.tasksDir, { recursive: true, force: true });
  try {
    fs.symlinkSync(outside, store.tasksDir, process.platform === "win32" ? "junction" : "dir");
  } catch (err) {
    if (process.platform === "win32") {
      t.skip("Windows symlink or junction creation unavailable: " + err.message);
      return;
    }
    throw err;
  }
  assert.throws(() => store.ensureTaskDir("t_escaped"), /symlink|non-directory/i);
  assert.equal(fs.existsSync(path.join(outside, "t_escaped")), false);

  const realParent = path.join(tmpDir, "real-parent");
  fs.mkdirSync(realParent, { recursive: true });
  const aliasParent = path.join(tmpDir, "alias-parent");
  fs.symlinkSync(realParent, aliasParent, process.platform === "win32" ? "junction" : "dir");
  const aliasedStore = new TaskStore({ dataDir: path.join(aliasParent, "data") });
  assert.doesNotThrow(() => aliasedStore.ensureTaskDir("t_alias"));
});

test("invalid map fields in state.json cannot silently drop tasks during the next save", (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-store-invalid-map-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const store = new TaskStore({ dataDir });
  store.commitTask({ taskId: "valid", status: "completed" });
  const invalidStates = ["tasks", "settings", "deletedTasks", "settingsFieldVersions"].map((field) => ({ [field]: [] }));
  for (const state of [...invalidStates, { tasks: { broken: null } }, { tasks: { broken: [] } }]) {
    const original = JSON.stringify(state);
    fs.writeFileSync(store.statePath, original);
    assert.equal(store.refreshIfChanged(), false);
    assert.equal(store.getHealth().stateLoadError.code, "EINVALIDSTATE");
    assert.equal(store.getTask("valid").status, "completed");
    assert.throws(() => store.save(), /Refusing to overwrite/);
    assert.equal(fs.readFileSync(store.statePath, "utf8"), original);
  }
  assert.equal(store.getTask("toString"), null);
});

test("TaskStore preserves unreadable state.json and reports its load and save errors", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-store-corrupt-"));
  try {
    const statePath = path.join(tmpDir, "state.json");
    const original = '{"settings":{"collaborationEnabled":true},"tasks":{"valuable":';
    fs.writeFileSync(statePath, original, "utf8");

    const store = new TaskStore({ dataDir: tmpDir, saveDelayMs: 0 });
    assert.equal(store.getSettings().collaborationEnabled, false, "invalid state should load defaults in memory");
    assert.equal(store.getHealth().dataDir, tmpDir, "health should expose the active data directory for local UI setup");
    assert.equal(store.getHealth().stateLoadError.code, "EINVALIDSTATE");
    assert.match(store.getHealth().stateLoadError.message, /JSON|Unexpected|end/i);

    const { createConductorServer } = require("../src/server");
    const server = createConductorServer({
      store,
      autoCheckUpdates: false,
      healthInspector: async () => ({
        ok: true,
        version: "codex-cli mock",
        binary: { ok: true, executable: "/usr/bin/codex", source: "PATH", needsShellFallback: false },
        auth: { configured: true, method: "codex-login" },
        git: { available: true, version: "git 2.x" },
        capabilities: { exec: true, appServer: true },
        warnings: [],
      }),
    });
    try {
      const doctor = await server.handleMessage({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "codex_doctor", arguments: {} },
      });
      assert.equal(doctor.result.structuredContent.store.stateLoadError.code, "EINVALIDSTATE");
      assert.match(doctor.result.content[0].text, /State file could not be loaded: EINVALIDSTATE/);
    } finally {
      await server.close();
    }

    assert.throws(() => store.setCollaborationEnabled(true), /Refusing to overwrite unreadable state\.json/);
    assert.equal(fs.readFileSync(statePath, "utf8"), original, "the unreadable file must remain untouched");
    assert.equal(store.getHealth().lastSaveError.code, "EINVALIDSTATE");
    assert.equal(store.getHealth().stateLoadError.code, "EINVALIDSTATE");
    assert.equal(store._timer, null, "corrupt state must not start an automatic retry loop");

    fs.writeFileSync(statePath, JSON.stringify({ settings: { collaborationEnabled: false }, tasks: {} }), "utf8");
    store.setCollaborationEnabled(true);
    assert.equal(store.getHealth().stateLoadError, null);
    assert.equal(JSON.parse(fs.readFileSync(statePath, "utf8")).settings.collaborationEnabled, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("TaskStore rejects valid JSON roots that cannot represent persisted state", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-store-invalid-root-"));
  try {
    const statePath = path.join(tmpDir, "state.json");
    fs.writeFileSync(statePath, "[]", "utf8");
    const store = new TaskStore({ dataDir: tmpDir, saveDelayMs: 0 });
    assert.equal(store.getHealth().stateLoadError.code, "EINVALIDSTATE");
    assert.throws(() => store.save(), /Refusing to overwrite unreadable state\.json/);
    assert.equal(fs.readFileSync(statePath, "utf8"), "[]");
    assert.equal(store._timer, null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("TaskStore defaults, persists, reloads, and validates updateCheckIntervalHours", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-store-update-interval-"));
  try {
    assert.equal(DEFAULT_UPDATE_CHECK_INTERVAL_HOURS, 6);
    assert.equal(MIN_UPDATE_CHECK_INTERVAL_HOURS, 0);
    assert.equal(MAX_UPDATE_CHECK_INTERVAL_HOURS, 168);

    const store = new TaskStore({ dataDir: tmpDir, saveDelayMs: 0 });
    assert.equal(store.getSettings().updateCheckIntervalHours, 6);

    for (const hours of [0, 2, 24, 168]) {
      const updated = store.updateSettings({ updateCheckIntervalHours: hours });
      assert.equal(updated.updateCheckIntervalHours, hours);
      const reloaded = new TaskStore({ dataDir: tmpDir, saveDelayMs: 0 });
      assert.equal(reloaded.getSettings().updateCheckIntervalHours, hours);
    }

    for (const invalid of [-1, 169, 1.5, "6"]) {
      assert.throws(
        () => store.updateSettings({ updateCheckIntervalHours: invalid }),
        /Invalid updateCheckIntervalHours/
      );
    }
    assert.equal(store.getSettings().updateCheckIntervalHours, 168);

    const statePath = path.join(tmpDir, "state.json");
    const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
    state.settings.updateCheckIntervalHours = 999;
    fs.writeFileSync(statePath, JSON.stringify(state), "utf8");
    assert.equal(
      new TaskStore({ dataDir: tmpDir, saveDelayMs: 0 }).getSettings().updateCheckIntervalHours,
      6
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("TaskStore clearFinished removes terminal tasks and preserves running ones", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-store-clear-"));
  try {
    const store = new TaskStore({ dataDir: tmpDir });
    store.putTask({ taskId: "run1", status: "running", createdAt: "2026-01-01T00:00:00.000Z" });
    store.putTask({ taskId: "done1", status: "completed", createdAt: "2026-01-01T00:00:01.000Z" });
    const removed = store.clearFinished();
    assert.equal(removed, 1);
    assert.ok(store.getTask("run1"));
    assert.equal(store.getTask("done1"), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("TaskStore clearTasksByProject validates blank input without trimming workspace names", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-store-project-"));
  try {
    const store = new TaskStore({ dataDir: tmpDir });
    const workspace = path.join(tmpDir, "project");
    const spacedWorkspace = `${workspace} `;
    store.putTask({ taskId: "plain", status: "completed", cwd: workspace });
    store.putTask({ taskId: "spaced", status: "completed", cwd: spacedWorkspace });
    store.putTask({ taskId: "running", status: "running", cwd: spacedWorkspace });
    store.putTask({ taskId: "current", status: "completed", cwd: process.cwd() });

    assert.equal(store.clearTasksByProject(" \t "), 0);
    assert.ok(store.getTask("current"));
    assert.equal(store.clearTasksByProject(spacedWorkspace), 1);
    assert.equal(store.getTask("spaced"), null);
    assert.ok(store.getTask("plain"));
    assert.ok(store.getTask("running"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("TaskStore persists preferredProvider and collaborationEnabled independently", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-store-prov-"));
  try {
    const store1 = new TaskStore({ dataDir: tmpDir });
    assert.equal(store1.getSettings().preferredProvider, null);
    assert.equal(store1.getSettings().collaborationEnabled, false);
    assert.equal(store1.getSettings().preferredServiceTier, null);
    assert.equal(store1.setPreferredProvider("magpie").preferredProvider, "magpie");
    assert.equal(store1.setCollaborationEnabled(true).collaborationEnabled, true);
    assert.equal(store1.setPreferredProvider("auto").preferredProvider, null);
    assert.equal(store1.getSettings().collaborationEnabled, true);

    const store2 = new TaskStore({ dataDir: tmpDir });
    assert.equal(store2.getSettings().preferredProvider, null);
    assert.equal(store2.getSettings().collaborationEnabled, true);
    assert.equal(store2.setCollaborationEnabled(false).collaborationEnabled, false);

    const updated = store2.updateSettings({
      defaultEphemeral: true,
      telemetryEnabled: false,
      hideTelemetryContent: true,
      showQuotaBanner: false,
      autoShareSession: false,
      quotaSaverMode: false,
    });
    assert.equal(updated.defaultEphemeral, true);
    assert.equal(updated.telemetryEnabled, false);
    assert.equal(updated.hideTelemetryContent, true);
    assert.equal(updated.showQuotaBanner, false);
    assert.equal(updated.autoShareSession, false);
    assert.equal(updated.quotaSaverMode, false);
    assert.equal(updated.collaborationEnabled, false);

    const modelUpdated = store2.setModelSettings({
      model: "gpt-5.3-codex",
      fastModel: "deepseek/deepseek-reasoner",
      reasoningEffort: "high",
      serviceTier: "fast",
    });
    assert.equal(modelUpdated.preferredModel, "gpt-5.3-codex");
    assert.equal(modelUpdated.fastModel, "deepseek/deepseek-reasoner");
    assert.equal(modelUpdated.preferredReasoningEffort, "high");
    assert.equal(modelUpdated.preferredServiceTier, "priority");

    const store3 = new TaskStore({ dataDir: tmpDir });
    assert.equal(store3.getSettings().defaultEphemeral, true);
    assert.equal(store3.getSettings().telemetryEnabled, false);
    assert.equal(store3.getSettings().hideTelemetryContent, true);
    assert.equal(store3.getSettings().showQuotaBanner, false);
    assert.equal(store3.getSettings().autoShareSession, false);
    assert.equal(store3.getSettings().quotaSaverMode, false);
    assert.equal(store3.getSettings().preferredModel, "gpt-5.3-codex");
    assert.equal(store3.getSettings().fastModel, "deepseek/deepseek-reasoner");
    assert.equal(store3.getSettings().preferredReasoningEffort, "high");
    assert.equal(store3.getSettings().preferredServiceTier, "priority");
    assert.throws(() => store3.updateSettings({ preferredServiceTier: "speedy" }), /Valid tiers/);

    store3.putTask({ taskId: "projA_done", status: "completed", cwd: path.join(tmpDir, "alpha"), createdAt: "2026-01-01T00:00:00Z" });
    store3.putTask({ taskId: "projB_done", status: "completed", cwd: path.join(tmpDir, "beta"), createdAt: "2026-01-01T00:00:01Z" });
    const removedProj = store3.clearTasksByProject(path.join(tmpDir, "alpha"));
    assert.equal(removedProj, 1);
    assert.equal(store3.getTask("projA_done"), null);
    assert.ok(store3.getTask("projB_done"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("TaskStore coalesces 1000 running putTask mutations in fixed window and flushes terminal transitions immediately", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-store-coalesce-"));
  try {
    const store = new TaskStore({ dataDir: tmpDir, saveDelayMs: 50 });
    const liveTask = {
      taskId: "t_stream",
      status: "running",
      createdAt: "2026-12-13T00:00:00.000Z",
      updatedAt: "2026-12-13T00:00:00.000Z",
      eventsCount: 0,
      recentEvents: [],
    };

    const startWrites = store.writeCount;
    for (let i = 0; i < 1000; i += 1) {
      liveTask.eventsCount = i + 1;
      liveTask.updatedAt = `2026-12-13T00:00:${String(i % 60).padStart(2, "0")}.000Z`;
      liveTask.recentEvents.push({ kind: "reasoning", seq: i });
      if (liveTask.recentEvents.length > 60) liveTask.recentEvents.shift();
      store.putTask(liveTask);
    }
    await new Promise((r) => setTimeout(r, 150));
    const burstWrites = store.writeCount - startWrites;
    assert.ok(burstWrites >= 1 && burstWrites <= 5, `Expected 1..5 writes, got ${burstWrites}`);

    // Verify compact JSON on disk (no pretty indentation)
    const rawState = fs.readFileSync(store.statePath, "utf8");
    assert.ok(!rawState.includes("\n  "), "state.json should be compact JSON");

    // In-place mutation of the same task object to completed triggers immediate flush (N13)
    const writesBeforeDone = store.writeCount;
    liveTask.status = "completed";
    liveTask.finishedAt = "2026-12-13T00:01:00.000Z";
    store.putTask(liveTask);
    assert.equal(store.writeCount, writesBeforeDone + 1, "completed transition must flush immediately");

    // Re-putting the same terminal object does not trigger another immediate synchronous flush
    const writesAfterDone = store.writeCount;
    liveTask.lastMessage = "post-terminal note";
    store.putTask(liveTask);
    assert.equal(store.writeCount, writesAfterDone, "repeat putTask on same terminal status must not immediately flush");

    // Interrupted transition also flushes immediately (N4)
    const interTask = { taskId: "t_inter", status: "running", createdAt: "2026-12-13T00:02:00.000Z", recentEvents: [] };
    store.putTask(interTask);
    const writesBeforeInter = store.writeCount;
    interTask.status = "interrupted";
    store.putTask(interTask);
    assert.equal(store.writeCount, writesBeforeInter + 1, "interrupted transition must flush immediately");

    // Fresh store instance reads completed status and full recentEvents from disk
    const reloaded = new TaskStore({ dataDir: tmpDir });
    assert.equal(reloaded.getTask("t_stream").status, "completed");
    assert.equal(reloaded.getTask("t_stream").recentEvents.length, 60);
    assert.equal(reloaded.getTask("t_stream").recentEvents[59].seq, 999);
    assert.equal(reloaded.getTask("t_inter").status, "interrupted");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("TaskStore saveDelayMs=0 rollback writes synchronously on every putTask", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-store-sync0-"));
  try {
    const store = new TaskStore({ dataDir: tmpDir, saveDelayMs: 0 });
    const task = { taskId: "t_sync", status: "running", eventsCount: 0 };
    for (let i = 1; i <= 5; i += 1) {
      task.eventsCount = i;
      store.putTask(task);
    }
    assert.equal(store.writeCount, 5);
    const reloaded = new TaskStore({ dataDir: tmpDir });
    assert.equal(reloaded.getTask("t_sync").eventsCount, 5);

    // Env CODEX_CONDUCTOR_SAVE_DELAY_MS=0 also disables coalescing; blank env uses default 400
    const envZero = new TaskStore({ dataDir: tmpDir, env: { CODEX_CONDUCTOR_SAVE_DELAY_MS: "0" } });
    assert.equal(envZero.saveDelayMs, 0);
    const envBlank = new TaskStore({ dataDir: tmpDir, env: { CODEX_CONDUCTOR_SAVE_DELAY_MS: "   " } });
    assert.equal(envBlank.saveDelayMs, 400);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("TaskStore records ENOSPC lastSaveError, applies exponential backoff up to 30s, resets on recovery, and surfaces in doctor", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-store-enospc-"));
  const origRenameSync = fs.renameSync;
  let shouldFail = true;
  t.mock.timers.enable({ apis: ["setTimeout"] });

  try {
    fs.renameSync = (...args) => {
      if (shouldFail) {
        const err = new Error("no space left on device");
        /** @type {any} */ (err).code = "ENOSPC";
        throw err;
      }
      return origRenameSync(...args);
    };

    const store = new TaskStore({ dataDir: tmpDir, saveDelayMs: 400 });
    const { createConductorServer } = require("../src/server");
    const server = createConductorServer({
      store,
      autoCheckUpdates: false,
      healthInspector: async () => ({
        ok: true,
        version: "codex-cli mock",
        binary: { ok: true, executable: "/usr/bin/codex", source: "PATH", needsShellFallback: false },
        auth: { configured: true, method: "codex-login" },
        git: { available: true, version: "git 2.x" },
        capabilities: { exec: true, appServer: true },
        warnings: [],
      }),
    });
    try {
      store.tasks.t_fail = { taskId: "t_fail", status: "running", pid: process.pid, serverPid: process.pid };
      store._dirty = true;

      assert.throws(() => store.flush(), /no space left/);
      assert.equal(store._dirty, true);
      assert.equal(store.lastSaveError.code, "ENOSPC");
      assert.ok(store.lastSaveError.at);

      // Inspect backoff progression via mocked timers: 400 -> 800 -> 1600 -> 3200 -> 6400 -> 12800 -> 25600 -> 30000 -> 30000
      const observedDelays = [store._retryDelayMs];
      for (let step = 0; step < 9; step += 1) {
        const waitMs = store._retryDelayMs;
        t.mock.timers.tick(waitMs);
        observedDelays.push(store._retryDelayMs);
      }
      assert.equal(observedDelays[0], 400);
      assert.equal(observedDelays[1], 800);
      assert.equal(observedDelays[2], 1600);
      assert.ok(observedDelays.every((d) => d <= 30000), `Expected all delays <= 30000, got ${observedDelays}`);
      assert.equal(observedDelays.at(-1), 30000);

      // Doctor JSON and text both expose store.lastSaveError
      const doc = await server.handleMessage({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "codex_doctor", arguments: {} },
      });
      assert.equal(doc.result.structuredContent.store.lastSaveError.code, "ENOSPC");
      assert.match(doc.result.content[0].text, /State save failing: ENOSPC/);

      // Recover disk space -> next flush clears error and resets backoff
      shouldFail = false;
      t.mock.timers.tick(30000);
      assert.equal(store._dirty, false);
      assert.equal(store.lastSaveError, null);
      assert.equal(store._retryDelayMs, 0);

      const docAfter = await server.handleMessage({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "codex_doctor", arguments: {} },
      });
      assert.equal(docAfter.result.structuredContent.store.lastSaveError, null);
      assert.doesNotMatch(docAfter.result.content[0].text, /State save failing/);
    } finally {
      await server.close();
    }
  } finally {
    fs.renameSync = origRenameSync;
    t.mock.timers.reset();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Stdio server flushes pending dirty TaskStore on stdin end and drains in-flight requests before exit", { timeout: 20000 }, async () => {
  const { spawn, execFileSync } = require("node:child_process");
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-stdio-flush-"));
  const serverPath = path.resolve(__dirname, "..", "src", "server.js");
  const mockCodex = path.resolve(__dirname, "fixtures", "mock-codex.mjs");
  const shimPath = process.platform === "win32"
    ? path.join(tmpDir, "mock-codex.cmd")
    : path.join(tmpDir, "mock-codex.sh");
  if (process.platform === "win32") {
    fs.writeFileSync(shimPath, `@echo off\r\n"${process.execPath}" "${mockCodex}" %*\r\n`, "utf8");
  } else {
    fs.writeFileSync(shimPath, `#!/usr/bin/env sh\nexec "${process.execPath}" "${mockCodex}" "$@"\n`, "utf8");
    fs.chmodSync(shimPath, 0o755);
  }
  const dataDir = path.join(tmpDir, "data");
  let proc = null;
  let workerPid = null;

  try {
    // Use huge saveDelayMs so running task putTask stays dirty in memory until stdin closes
    proc = spawn(process.execPath, [serverPath, `--data-dir=${dataDir}`], {
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        CODEX_PATH: shimPath,
        CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK: "1",
        CODEX_CONDUCTOR_SAVE_DELAY_MS: "60000",
      },
      windowsHide: true,
    });

    const responses = new Map();
    let buf = "";
    proc.stdout.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.id !== undefined && responses.has(msg.id)) {
          responses.get(msg.id)(msg);
          responses.delete(msg.id);
        }
      }
    });

    const send = (id, method, params) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timeout on ${method}`)), 8000);
      responses.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
      proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });

    await send(1, "initialize", { protocolVersion: "2025-11-25", capabilities: {} });
    await send(2, "tools/call", { name: "codex_set_collab_mode", arguments: { enabled: true } });

    // Send an async dispatch AND immediately close stdin before awaiting the response:
    // server must drain the in-flight request, write the response, and flush state.json before exiting.
    const delayTag = ["DELAY", "MS:1200"].join("_");
    const dispatchedPromise = send(3, "tools/call", {
      name: "codex_dispatch",
      arguments: { prompt: `${delayTag} stdin drain flush check`, cwd: process.cwd(), role: "reviewer", syncWaitMs: 0 },
    });
    const exitPromise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Server did not exit on stdin end")), 10000);
      proc.once("exit", (code) => { clearTimeout(timer); resolve(code); });
    });
    proc.stdin.end();

    const [dispatched, exitCode] = await Promise.all([dispatchedPromise, exitPromise]);
    assert.equal(exitCode, 0);
    const taskId = dispatched.result.structuredContent.task.taskId;
    assert.ok(taskId);

    const reloaded = new TaskStore({ dataDir });
    const saved = reloaded.getTask(taskId);
    assert.ok(saved, `Expected task ${taskId} to be flushed to state.json on stdin end`);
    workerPid = saved.pid || null;
  } finally {
    if (proc && proc.exitCode === null) {
      try { proc.stdin.end(); } catch {}
      try { proc.kill(); } catch {}
      await new Promise((resolve) => {
        const t = setTimeout(resolve, 1500);
        proc.once("exit", () => { clearTimeout(t); resolve(); });
      });
    }
    if (workerPid && workerPid > 0) {
      try {
        if (process.platform === "win32") {
          execFileSync("taskkill", ["/PID", String(workerPid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
        } else {
          process.kill(workerPid, "SIGKILL");
        }
      } catch {
        // Already exited
      }
    }
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test("Stdio server flushes pending dirty TaskStore on SIGTERM", { skip: process.platform === "win32", timeout: 20000 }, async () => {
  const { spawn } = require("node:child_process");
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-sigterm-flush-"));
  const serverPath = path.resolve(__dirname, "..", "src", "server.js");
  const mockCodex = path.resolve(__dirname, "fixtures", "mock-codex.mjs");
  const shimPath = path.join(tmpDir, "mock-codex.sh");
  fs.writeFileSync(shimPath, `#!/usr/bin/env sh\nexec "${process.execPath}" "${mockCodex}" "$@"\n`, "utf8");
  fs.chmodSync(shimPath, 0o755);
  const dataDir = path.join(tmpDir, "data");
  let proc = null;
  let workerPid = null;

  try {
    proc = spawn(process.execPath, [serverPath, `--data-dir=${dataDir}`], {
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        CODEX_PATH: shimPath,
        CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK: "1",
        CODEX_CONDUCTOR_SAVE_DELAY_MS: "60000",
      },
    });
    const responses = new Map();
    let buf = "";
    proc.stdout.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.id !== undefined && responses.has(msg.id)) {
          responses.get(msg.id)(msg);
          responses.delete(msg.id);
        }
      }
    });
    const send = (id, method, params) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timeout on ${method}`)), 8000);
      responses.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
      proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });

    await send(1, "initialize", { protocolVersion: "2025-11-25", capabilities: {} });
    await send(2, "tools/call", { name: "codex_set_collab_mode", arguments: { enabled: true } });
    const delayTag = ["DELAY", "MS:1200"].join("_");
    const dispatched = await send(3, "tools/call", {
      name: "codex_dispatch",
      arguments: { prompt: `${delayTag} sigterm flush check`, cwd: process.cwd(), role: "reviewer", syncWaitMs: 0 },
    });
    const taskId = dispatched.result.structuredContent.task.taskId;

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Server did not exit on SIGTERM")), 8000);
      proc.once("exit", () => { clearTimeout(timer); resolve(); });
      proc.kill("SIGTERM");
    });

    const reloaded = new TaskStore({ dataDir });
    const saved = reloaded.getTask(taskId);
    assert.ok(saved, `Expected task ${taskId} to be flushed on SIGTERM`);
    workerPid = saved.pid || null;
  } finally {
    if (proc && proc.exitCode === null) {
      try { proc.stdin.end(); } catch {}
      try { proc.kill("SIGKILL"); } catch {}
      await new Promise((resolve) => {
        const t = setTimeout(resolve, 1500);
        proc.once("exit", () => { clearTimeout(t); resolve(); });
      });
    }
    if (workerPid && workerPid > 0) {
      try { process.kill(workerPid, "SIGKILL"); } catch {}
    }
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test("TaskStore rotates logs at 2 MB, handles consecutive double rotations on Windows, and bounds readStderr/readEvents via readSync", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-log-rot-"));
  try {
    // 1. Default 2 MB rotation: write 2.5 MB -> .1 exists and current < 2 MB
    const storeDefault = new TaskStore({ dataDir: path.join(tmpDir, "def") });
    const chunk64k = `${"A".repeat(65535)}\n`;
    for (let i = 0; i < 40; i += 1) {
      storeDefault.appendStderr("t_big", chunk64k);
    }
    const bigStderr = path.join(storeDefault.getTaskDir("t_big"), "stderr.log");
    const bigRotated = `${bigStderr}.1`;
    assert.ok(fs.existsSync(bigRotated), "expected stderr.log.1 after writing 2.5 MB");
    assert.ok(fs.statSync(bigStderr).size < 2 * 1024 * 1024, "current stderr.log must stay under 2 MB");

    // 2. Consecutive double rotation with small maxBytes (critical Windows rename coverage)
    const storeSmall = new TaskStore({ dataDir: path.join(tmpDir, "small"), logMaxBytes: 512 });
    storeSmall.appendStderr("t_rot", `ROUND1_${"1".repeat(300)}\n`);
    storeSmall.appendStderr("t_rot", `ROUND2_${"2".repeat(300)}\n`); // triggers 1st rotation (ROUND1 -> .1)
    storeSmall.appendStderr("t_rot", `ROUND3_${"3".repeat(300)}\n`); // triggers 2nd rotation (ROUND2 -> .1, must remove old .1 first)
    const smallStderr = path.join(storeSmall.getTaskDir("t_rot"), "stderr.log");
    const smallRotated = `${smallStderr}.1`;
    assert.match(fs.readFileSync(smallRotated, "utf8"), /^ROUND2_/);
    assert.match(fs.readFileSync(smallStderr, "utf8"), /^ROUND3_/);

    // 3. Spy fs.readSync + fs.readFileSync on readStderr: read length <= maxChars*4 and readFileSync never called
    const origReadSync = fs.readSync;
    const origReadFileSync = fs.readFileSync;
    let totalReadBytes = 0;
    let readFileSyncCalls = 0;
    try {
      fs.readSync = (...args) => {
        const n = origReadSync(...args);
        totalReadBytes += n;
        return n;
      };
      fs.readFileSync = (...args) => {
        readFileSyncCalls += 1;
        return origReadFileSync(...args);
      };
      const tail = storeDefault.readStderr("t_big", 200);
      assert.equal(readFileSyncCalls, 0, "readStderr must not call readFileSync");
      assert.ok(totalReadBytes <= 200 * 4, `Expected readSync <= 800 bytes, got ${totalReadBytes}`);
      assert.match(tail, /^… \[truncated ~\d+ bytes\]\n/);
      assert.ok(tail.endsWith("A\n"));
    } finally {
      fs.readSync = origReadSync;
      fs.readFileSync = origReadFileSync;
    }

    // 4. UTF-8 Chinese & 4-byte emoji truncation boundaries never produce U+FFFD or lone surrogates
    const storeUtf8 = new TaskStore({ dataDir: path.join(tmpDir, "utf8") });
    const unit = "中文测试🚀🔥✅边界";
    storeUtf8.appendStderr("t_utf8", unit.repeat(500));
    for (const maxChars of [17, 33, 50, 101, 255]) {
      const out = storeUtf8.readStderr("t_utf8", maxChars);
      assert.ok(!out.includes("\uFFFD"), `Found U+FFFD replacement char at maxChars=${maxChars}`);
      for (let i = 0; i < out.length; i += 1) {
        const code = out.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
          const next = out.charCodeAt(i + 1);
          assert.ok(next >= 0xdc00 && next <= 0xdfff, `Lone high surrogate at maxChars=${maxChars}`);
          i += 1;
        } else {
          assert.ok(!(code >= 0xdc00 && code <= 0xdfff), `Lone low surrogate at maxChars=${maxChars}`);
        }
      }
    }

    // 5. readEvents rotates, tops up from .1, drops incomplete leading line, respects default 500 limit, never uses readFileSync
    const storeEv = new TaskStore({ dataDir: path.join(tmpDir, "events"), logMaxBytes: 15000 });
    for (let i = 0; i < 650; i += 1) {
      storeEv.appendEvent("t_ev", { seq: i, msg: `event_payload_${String(i).padStart(4, "0")}` });
    }
    const evPath = path.join(storeEv.getTaskDir("t_ev"), "events.jsonl");
    assert.ok(fs.existsSync(`${evPath}.1`), "expected events.jsonl.1 after rotation");

    let evReadFileCalls = 0;
    try {
      fs.readFileSync = (...args) => {
        evReadFileCalls += 1;
        return origReadFileSync(...args);
      };
      const defaultEvents = storeEv.readEvents("t_ev");
      assert.equal(evReadFileCalls, 0, "readEvents must not call readFileSync");
      assert.ok(defaultEvents.length <= 500 && defaultEvents.length > 0);
      assert.equal(defaultEvents.at(-1).seq, 649);
      assert.ok(defaultEvents.every((e) => typeof e.seq === "number"), "must drop incomplete leading JSON lines");

      const last10 = storeEv.readEvents("t_ev", { limit: 10 });
      assert.equal(last10.length, 10);
      assert.deepEqual(last10.map((e) => e.seq), [640, 641, 642, 643, 644, 645, 646, 647, 648, 649]);
    } finally {
      fs.readFileSync = origReadFileSync;
    }

    // 6. Edge-case hardening: write-time ENOSPC leaves zero .tmp files, oversized appends stay bounded,
    // post-rotation append failure preserves .1, lock fallback failure invalidates cache, maxChars=1 emoji has no lone surrogate
    const storeEdge = new TaskStore({ dataDir: path.join(tmpDir, "edge"), logMaxBytes: 256, saveDelayMs: 400 });
    storeEdge.putTask({ taskId: "seed", status: "completed" });
    const origWriteFileSync = fs.writeFileSync;
    try {
      fs.writeFileSync = (filePath, ...rest) => {
        if (String(filePath).includes("state.json.tmp-")) {
          // Simulate partial file creation followed by write-time ENOSPC
          origWriteFileSync(filePath, "partial", "utf8");
          const err = new Error("disk full during write");
          /** @type {any} */ (err).code = "ENOSPC";
          throw err;
        }
        return origWriteFileSync(filePath, ...rest);
      };
      storeEdge.tasks.t_new = { taskId: "t_new", status: "running" };
      storeEdge._dirty = true;
      assert.throws(() => storeEdge.flush(), /disk full during write/);
      assert.throws(() => storeEdge.flush(), /disk full during write/);
      const lingeringTmps = fs.readdirSync(storeEdge.dataDir).filter((f) => f.startsWith("state.json.tmp-"));
      assert.deepEqual(lingeringTmps, [], "write-time ENOSPC must clean up temp files on every retry");
    } finally {
      fs.writeFileSync = origWriteFileSync;
    }
    storeEdge.flush();
    assert.equal(storeEdge.lastSaveError, null);
    assert.ok(new TaskStore({ dataDir: storeEdge.dataDir }).getTask("seed"));

    // Oversized single stderr & event appends remain <= logMaxBytes
    storeEdge.appendStderr("t_over", "X".repeat(1000) + "TAIL_END");
    const overStderrPath = path.join(storeEdge.getTaskDir("t_over"), "stderr.log");
    assert.ok(fs.statSync(overStderrPath).size <= 256);
    assert.ok(fs.readFileSync(overStderrPath, "utf8").endsWith("TAIL_END"));

    storeEdge.appendEvent("t_over", { kind: "huge", payload: "Y".repeat(2000) });
    const overEvPath = path.join(storeEdge.getTaskDir("t_over"), "events.jsonl");
    assert.ok(fs.statSync(overEvPath).size <= 256);
    assert.equal(storeEdge.readEvents("t_over")[0].kind, "truncated_event");

    // Post-rotation appendFileSync failure does NOT wipe .1 on the subsequent retry
    storeEdge.appendStderr("t_keep1", "FIRST_ROUND_" + "A".repeat(180) + "\n");
    const origAppendFileSync = fs.appendFileSync;
    let failOnce = true;
    try {
      fs.appendFileSync = (...args) => {
        if (failOnce) {
          failOnce = false;
          const err = new Error("transient append ENOSPC");
          /** @type {any} */ (err).code = "ENOSPC";
          throw err;
        }
        return origAppendFileSync(...args);
      };
      assert.throws(() => storeEdge.appendStderr("t_keep1", "SECOND_ROUND_" + "B".repeat(180) + "\n"), /transient append/);
    } finally {
      fs.appendFileSync = origAppendFileSync;
    }
    storeEdge.appendStderr("t_keep1", "RETRY_SECOND\n");
    const keep1Path = path.join(storeEdge.getTaskDir("t_keep1"), "stderr.log");
    assert.match(fs.readFileSync(`${keep1Path}.1`, "utf8"), /^FIRST_ROUND_/, "rotated .1 must survive transient append failure");

    // Lock fallback: if copyFileSync succeeds but truncateSync fails, duplicate .1 is cleaned up and cache invalidated
    const storeLock = new TaskStore({ dataDir: path.join(tmpDir, "lock"), logMaxBytes: 100 });
    storeLock.appendStderr("t_lock", "L".repeat(80) + "\n");
    const origRename = fs.renameSync;
    const origTruncate = fs.truncateSync;
    try {
      fs.renameSync = () => { const e = new Error("busy"); /** @type {any} */ (e).code = "EBUSY"; throw e; };
      fs.truncateSync = () => { const e = new Error("locked"); /** @type {any} */ (e).code = "EPERM"; throw e; };
      storeLock.appendStderr("t_lock", "M".repeat(50) + "\n");
    } finally {
      fs.renameSync = origRename;
      fs.truncateSync = origTruncate;
    }
    const lockPath = path.join(storeLock.getTaskDir("t_lock"), "stderr.log");
    assert.equal(fs.existsSync(`${lockPath}.1`), false, "duplicate .1 must be removed if truncateSync failed");
    assert.equal(storeLock._logSizes.has(lockPath), false, "failed fallback must invalidate cached size");

    // Single-code-unit maxChars=1 on trailing emoji returns "" suffix (zero lone surrogate)
    storeEdge.appendStderr("t_em", "hello🚀");
    const oneChar = storeEdge.readStderr("t_em", 1);
    assert.match(oneChar, /^… \[truncated ~\d+ bytes\]\n$/);

    // Sparse huge JSONL file scan stays strictly capped by maxScanBytes
    const sparsePath = path.join(storeEdge.ensureTaskDir("t_sparse"), "events.jsonl");
    fs.writeFileSync(sparsePath, `${JSON.stringify({ kind: "big", pad: "Z".repeat(3 * 1024 * 1024) })}\n${JSON.stringify({ kind: "tail", ok: true })}\n`, "utf8");
    let maxSingleRead = 0;
    try {
      fs.readSync = (fd, buf, offset, length, position) => {
        if (length > maxSingleRead) maxSingleRead = length;
        return origReadSync(fd, buf, offset, length, position);
      };
      const sparseEvents = storeEdge.readEvents("t_sparse", { limit: 500 });
      assert.equal(sparseEvents.at(-1).kind, "tail");
      assert.ok(maxSingleRead <= 2 * 1024 * 1024, `sparse tail read exceeded 2 MB cap: ${maxSingleRead}`);
    } finally {
      fs.readSync = origReadSync;
    }

    // Rotated + current stderr concatenation keeps ALL newest current bytes before filling remaining budget from .1
    const storeCat = new TaskStore({ dataDir: path.join(tmpDir, "cat"), logMaxBytes: 512 });
    const catDir = storeCat.ensureTaskDir("t_cat");
    fs.writeFileSync(path.join(catDir, "stderr.log.1"), "A".repeat(100), "utf8");
    fs.writeFileSync(path.join(catDir, "stderr.log"), "B".repeat(100), "utf8");
    const catTail = storeCat.readStderr("t_cat", 150);
    assert.match(catTail, /^… \[truncated ~50 bytes\]\n/);
    assert.equal(catTail.split("\n")[1], "A".repeat(50) + "B".repeat(100));

    // Repeated terminal putTask stays coalesced when healthy, and flushes immediately when recovering from lastSaveError
    const storeRetry = new TaskStore({ dataDir: path.join(tmpDir, "term-retry"), saveDelayMs: 60000 });
    let retryWriteCalls = 0;
    let failWrite = false;
    try {
      fs.writeFileSync = (filePath, ...rest) => {
        if (String(filePath).includes("state.json.tmp-")) {
          retryWriteCalls += 1;
          if (failWrite) {
            const e = new Error("transient disk full");
            /** @type {any} */ (e).code = "ENOSPC";
            throw e;
          }
        }
        return origWriteFileSync(filePath, ...rest);
      };
      // 1st terminal transition flushes immediately
      storeRetry.putTask({ taskId: "t_term", status: "completed", lastMessage: "v1" });
      assert.equal(retryWriteCalls, 1);
      assert.equal(storeRetry.lastSaveError, null);

      // Healthy repeat terminal putTask (same status, no save error) must stay coalesced even if _dirty is already true
      storeRetry.putTask({ taskId: "t_term", status: "completed", lastMessage: "v1b" });
      storeRetry.putTask({ taskId: "t_term", status: "completed", lastMessage: "v1c" });
      assert.equal(retryWriteCalls, 1, "healthy repeat terminal putTask must stay coalesced");

      // Simulate flush failure -> sets lastSaveError
      failWrite = true;
      storeRetry.tasks.t_term.lastMessage = "v2";
      storeRetry._dirty = true;
      assert.throws(() => storeRetry.flush(true), /transient disk full/);
      assert.equal(storeRetry.lastSaveError.code, "ENOSPC");

      // Recovering from lastSaveError: same terminal status ("completed") must flush immediately
      failWrite = false;
      storeRetry.putTask({ taskId: "t_term", status: "completed", lastMessage: "v3" });
      assert.equal(storeRetry.lastSaveError, null);
      assert.equal(new TaskStore({ dataDir: storeRetry.dataDir }).getTask("t_term").lastMessage, "v3");
    } finally {
      fs.writeFileSync = origWriteFileSync;
      if (storeRetry._timer) {
        clearTimeout(storeRetry._timer);
        storeRetry._timer = null;
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
