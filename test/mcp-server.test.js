"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");

const {
  createConductorServer,
  APP_RESOURCE_URI,
  CONSOLE_RESOURCE_URI,
  SIDEBAR_RESOURCE_URI,
  APP_MIME_TYPE,
  isOpenWorldHintEnabled,
} = require("../src/server");
const { TaskStore } = require("../src/store");
const { SharedSessionStore } = require("../src/shared-session");
const { TaskManager } = require("../src/task-manager");
const { AppServerClient } = require("../src/app-server-client");
const { ExternalProviderStore } = require("../src/external-providers");

const MOCK_CODEX = path.resolve(__dirname, "fixtures", "mock-codex.mjs");
const SERVER_PATH = path.resolve(__dirname, "..", "src", "server.js");

const mockResolver = () => ({
  ok: true,
  executable: process.execPath,
  spawnCommand: process.execPath,
  spawnPrefixArgs: [MOCK_CODEX],
  needsShellFallback: false,
  source: "test",
});

async function withToolFixture(optionsOrFn, maybeFn) {
  const options = typeof optionsOrFn === "function" ? {} : (optionsOrFn || {});
  const fn = typeof optionsOrFn === "function" ? optionsOrFn : maybeFn;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-tools-"));
  const store = options.store || new TaskStore({ dataDir });
  const sharedSessions = options.sharedSessions || new SharedSessionStore({ dataDir });
  const externalProviders = options.externalProviders || new ExternalProviderStore({ dataDir });
  const workerArgs = [];
  const appServerClient =
    options.appServerClient ||
    new AppServerClient({
      resolver: mockResolver,
      getProvider: () => store.getSettings().preferredProvider,
    });
  const taskManager =
    options.taskManager ||
    new TaskManager({
      store,
      sharedSessions,
      externalProviders,
      appServerClient,
      resolver: mockResolver,
      spawnFn(command, args, spawnOptions) {
        workerArgs.push(args);
        return spawn(command, args, spawnOptions);
      },
    });
  const server = createConductorServer({
    store,
    sharedSessions,
    externalProviders,
    appServerClient,
    taskManager,
    autoCheckUpdates: false,
    healthInspector: async () => ({ ok: true }),
    openWorldHint: true,
    ...options,
  });
  let id = 0;
  async function call(name, args = {}) {
    const response = await server.handleMessage({
      jsonrpc: "2.0",
      id: ++id,
      method: "tools/call",
      params: { name, arguments: args },
    });
    assert.equal(response.error, undefined, name);
    return response.result;
  }
  try {
    return await fn({ call, server, store, sharedSessions, externalProviders, dataDir, workerArgs });
  } finally {
    await server.close();
    try {
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {}
  }
}

test("tools/list locks v0.8.0 metadata (33 tools, 11 openWorld, 14 destructive) and TDQS 4-section descriptions", async () => {
  await withToolFixture(async ({ server }) => {
    const { result: { tools } } = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const structuredTargets = new Set([
      "codex_cancel", "codex_fork", "codex_list_models", "codex_sync_context", "codex_list_tasks",
      "codex_open_status", "codex_review", "codex_rework", "codex_ui_providers", "codex_ui_rework",
      "codex_ui_session", "codex_ui_set_provider", "codex_wait",
    ]);
    assert.equal(tools.length, 33);
    assert.equal(tools.flatMap((tool) => Object.keys(tool.inputSchema.properties)).length, 181);
    assert.equal(tools.filter((tool) => tool.annotations.openWorldHint).length, 11);
    assert.equal(tools.filter((tool) => tool.annotations.destructiveHint).length, 14);
    assert.equal(tools.filter((tool) => tool.annotations.title).length, 33);
    for (const tool of tools) {
      assert.ok(!Object.hasOwn(tool, "outputSchema"), tool.name);
      if (!structuredTargets.has(tool.name)) continue;
      for (const section of ["Collaboration Mode", "structuredContent", "\nBehavior:", "\nParameters:", "\nReturns:"]) {
        assert.ok(tool.description.includes(section), `${tool.name} missing ${section}`);
      }
    }
    const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
    assert.equal(
      digest(tools.map(({ description, ...metadata }) => metadata)),
      "1687bca9274e9fae7fab304cdd2113c14a46fcdd2ac8a1b4087b7263727f8c88",
      "v0.8.0 ordered tool metadata"
    );
  });
});

test("MCP server supports codex_rework, codex_ui_rework, serviceTier validation/degradation, and silent update check", async () => {
  let fetchCalls = 0;
  await withToolFixture({
    autoCheckUpdates: true,
    updateFetchFn: async () => {
      fetchCalls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          tag_name: "v0.9.0",
          html_url: "https://github.com/xiangsi-max/antigravity-codex-conductor/releases/tag/v0.9.0",
          name: "v0.9.0",
          published_at: "2026-12-13T00:00:00Z",
        }),
      };
    },
  }, async ({ call, server, store, dataDir, workerArgs }) => {
    // Allow background update check promise to settle
    await server.updateChecker.inFlight;
    assert.equal(fetchCalls, 1);

    const doctor = await call("codex_doctor", {});
    assert.equal(doctor.structuredContent.updateCheck.updateAvailable, true);
    assert.equal(doctor.structuredContent.updateCheck.latestVersion, "0.9.0");
    assert.match(doctor.content[0].text, /0\.8\.0 -> v0\.9\.0/);

    const consoleSnap = await call("codex_open_console", {});
    assert.equal(consoleSnap.structuredContent.updateCheck.updateAvailable, true);

    // Disable switch prevents any update check fetch
    let disabledCalls = 0;
    const disabledServer = createConductorServer({
      dataDir,
      env: { CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK: "1" },
      updateFetchFn: async () => { disabledCalls += 1; return { ok: true, json: async () => ({ tag_name: "v0.9.9" }) }; },
    });
    try {
      const disabledDoc = await disabledServer.handleMessage({
        jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "codex_doctor", arguments: {} },
      });
      assert.equal(disabledCalls, 0);
      assert.equal(disabledDoc.result.structuredContent.updateCheck.disabled, true);
    } finally {
      await disabledServer.close();
    }

    // Collab Mode OFF blocks codex_rework and codex_ui_rework
    store.putTask({ taskId: "t_done", status: "completed", cwd: dataDir, codexThreadId: "th_done", model: "gpt-5.3-codex", title: "Original task", promptSummary: "Build parser" });
    assert.equal((await call("codex_rework", { taskId: "t_done", feedback: "Fix bug" })).isError, true);
    assert.equal((await call("codex_ui_rework", { taskId: "t_done", feedback: "Fix bug" })).isError, true);

    // Turn ON collaboration mode
    await call("codex_set_collab_mode", { enabled: true });

    // Running / cancelled / missing-thread rework returns isError
    store.putTask({ taskId: "t_run", status: "running", cwd: dataDir, codexThreadId: "th_run" });
    store.putTask({ taskId: "t_can", status: "cancelled", cwd: dataDir, codexThreadId: "th_can" });
    store.putTask({ taskId: "t_nothread", status: "completed", cwd: dataDir, codexThreadId: null });
    assert.equal((await call("codex_rework", { taskId: "t_run", feedback: "Fix" })).isError, true);
    assert.equal((await call("codex_rework", { taskId: "t_can", feedback: "Fix" })).isError, true);
    assert.equal((await call("codex_rework", { taskId: "t_nothread", feedback: "Fix" })).isError, true);

    // Set default speed tier via alias 'fast' -> 'priority'
    const setTier = await call("codex_set_model", { model: "gpt-5.3-codex", serviceTier: "fast" });
    assert.equal(setTier.structuredContent.settings.preferredServiceTier, "priority");
    assert.match(setTier.content[0].text, /serviceTier=priority/);

    // Explicit invalid/unsupported tier returns isError listing available tiers
    const badTier = await call("codex_dispatch", { prompt: "Test", cwd: dataDir, model: "o3", serviceTier: "ultrafast" });
    assert.equal(badTier.isError, true);
    assert.match(badTier.content[0].text, /standard/i);

    // Global default 'priority' degrades explicitly on o3 (passing service_tier="default" to override config.toml)
    const degraded = await call("codex_dispatch", { prompt: "Check degradation", cwd: dataDir, model: "o3", role: "reviewer", syncWaitMs: 10000 });
    assert.equal(degraded.isError, undefined);
    assert.equal(degraded.structuredContent.task.serviceTierDegraded, true);
    assert.match(degraded.content[0].text, /Service Tier Warning/i);
    assert.ok(workerArgs.at(-1).includes('service_tier="default"'));

    // Rework round 1 using reviewTaskId auto-import + fast serviceTier
    store.putTask({
      taskId: "t_rev",
      status: "completed",
      cwd: dataDir,
      role: "reviewer",
      reviewResult: {
        verdict: "request_changes",
        riskLevel: "medium",
        summary: "Missing null check",
        findings: [{ severity: "high", file: "src/a.js", line: 10, title: "Null deref", detail: "May throw", suggestion: "Guard null" }],
      },
    });
    const rw1 = await call("codex_rework", { taskId: "t_done", reviewTaskId: "t_rev", serviceTier: "fast", syncWaitMs: 10000 });
    assert.equal(rw1.isError, undefined);
    assert.equal(rw1.structuredContent.task.reworkRound, 1);
    assert.equal(rw1.structuredContent.task.reworkRootTaskId, "t_done");
    assert.equal(rw1.structuredContent.task.serviceTier, "priority");
    assert.ok(workerArgs.at(-1).includes('service_tier="priority"'));
    assert.equal(rw1.structuredContent.task.reworkHistory.length, 1);

    // Rework round 2 via app-only codex_ui_rework
    const rw2 = await call("codex_ui_rework", { taskId: rw1.structuredContent.task.taskId, feedback: "Add regression test" });
    assert.equal(rw2.isError, undefined);
    assert.equal(rw2.content[0].text, "rework_dispatched");
    assert.equal(rw2.structuredContent.selectedTask.reworkRound, 2);
    assert.equal(rw2.structuredContent.selectedTask.reworkRootTaskId, "t_done");
    assert.equal(rw2.structuredContent.selectedTask.reworkHistory.length, 2);
  });

  // codex_ui_rework still reports success with selectedTaskId even if snapshot health refresh throws
  await withToolFixture({
    healthInspector: async () => { throw new Error("snapshot health failure"); },
  }, async ({ call, store, dataDir }) => {
    store.setCollaborationEnabled(true);
    store.putTask({ taskId: "t_snap_ok", status: "completed", cwd: dataDir, codexThreadId: "th_snap_ok", model: "gpt-5.3-codex" });
    const res = await call("codex_ui_rework", { taskId: "t_snap_ok", feedback: "Keep dispatch result" });
    assert.equal(res.isError, undefined);
    assert.equal(res.content[0].text, "rework_dispatched");
    assert.ok(res.structuredContent.selectedTaskId);
    assert.match(res.structuredContent.snapshotWarning, /snapshot health failure/);
  });
});

test("codex_wait distinguishes all-missing IDs and codex_cancel stops live workers and preserves empty reason", async () => {
  await withToolFixture(async ({ call, store, dataDir }) => {
    for (const mode of ["all", "any"]) {
      const result = await call("codex_wait", { taskIds: ["missing"], mode, timeoutMs: 500 });
      assert.deepEqual(result.structuredContent, {
        settled: mode === "all", timedOut: mode === "any", mode, tasks: [], missingTaskIds: ["missing"],
      });
    }
    for (const result of [await call("codex_wait", { taskIds: [""] }), await call("codex_cancel", { taskId: "missing" })]) {
      assert.equal(result.isError, true);
      assert.ok(!Object.hasOwn(result, "structuredContent"));
    }
    const taskId = "cdx_queued";
    store.putTask({ taskId, status: "queued" });
    const waiting = call("codex_wait", { taskIds: [taskId, taskId], timeoutMs: 1000 });
    const first = (await call("codex_cancel", { taskId, reason: "" })).structuredContent;
    assert.equal(first.cancelled, true);
    assert.equal(first.alreadyFinished, false);
    assert.equal(first.task.error, null);
    const finished = (await waiting).structuredContent;
    assert.equal(finished.timedOut, false);
    assert.deepEqual(finished.tasks.map((task) => task.status), ["cancelled", "cancelled"]);
    const repeat = (await call("codex_cancel", { taskId, reason: "ignored" })).structuredContent;
    assert.equal(repeat.cancelled, false);
    assert.equal(repeat.alreadyFinished, true);
    assert.equal(store.getTask(taskId).error, "");

    // Live delayed worker cancellation with PID termination and concurrent waiter unblocking
    store.setCollaborationEnabled(true);
    const slowMarker = ["SLOW", "TASK"].join("_");
    const slow = await call("codex_dispatch", {
      prompt: `${slowMarker} cancel verification`,
      cwd: dataDir,
      role: "reviewer",
      syncWaitMs: 0,
    });
    const slowId = slow.structuredContent.task.taskId;
    const liveTask = store.getTask(slowId);
    assert.equal(liveTask.status, "running");
    assert.ok(typeof liveTask.pid === "number" && liveTask.pid > 0);
    const liveWait = call("codex_wait", { taskIds: [slowId], mode: "all", timeoutMs: 5000 });
    const cancelled = await call("codex_cancel", { taskId: slowId, reason: "Superseded" });
    assert.equal(cancelled.structuredContent.cancelled, true);
    assert.equal(cancelled.structuredContent.task.status, "cancelled");
    assert.equal(cancelled.structuredContent.task.error, "Superseded");
    const liveWaitRes = (await liveWait).structuredContent;
    assert.equal(liveWaitRes.settled, true);
    assert.equal(liveWaitRes.timedOut, false);
    assert.equal(liveWaitRes.tasks[0].status, "cancelled");
  });
});

test("task list preserves equal-timestamp ties, sidebar selects older tasks and unchecked fallbacks behave defensively", async () => {
  await withToolFixture(async ({ call, store }) => {
    store.putTask({ taskId: "old", createdAt: "2025-01-01", status: "failed", recentEvents: Array(42).fill({}) });
    const ids = Array.from({ length: 101 }, (_, index) => `cdx_${index}`);
    for (const taskId of ids) {
      store.tasks[taskId] = { taskId, createdAt: "2026-01-01", status: taskId === ids[0] ? "queued" : "completed" };
    }
    const list = async (args) => (await call("codex_list_tasks", args)).structuredContent.tasks.map((task) => task.taskId);
    // Schema-valid calls
    assert.deepEqual(await list({}), ids.slice(0, 50));
    assert.deepEqual(await list({ limit: 100 }), ids.slice(0, 100));
    assert.deepEqual(await list({ status: "failed", limit: 1 }), ["old"]);
    // Defensive unchecked-input fallbacks documented for direct handler calls
    assert.deepEqual(await list({ limit: 0 }), ids.slice(0, 50));
    assert.deepEqual(await list({ limit: 101 }), ids);
    assert.deepEqual(await list({ status: "unknown" }), []);

    const snapshot = (await call("codex_open_status", { taskId: "old" })).structuredContent;
    assert.deepEqual(snapshot.stats, { total: 50, running: 1 });
    assert.deepEqual(snapshot.tasks.map((task) => task.taskId), ids.slice(0, 50));
    assert.equal(snapshot.selectedTask.taskId, "old");
    assert.equal(snapshot.selectedTask.recentEvents.length, 40);
    assert.equal(snapshot.selectedDiff.available, false);
    assert.equal((await call("codex_open_status", { taskId: "missing" })).structuredContent.selectedTaskId, ids[0]);
  });
});

test("context key normalization, deduplicated appends, UI replacement and snapshot-failure non-rollback", async () => {
  await withToolFixture(async ({ call, dataDir }) => {
    const patch = { action: "update", sessionKey: "API-V2", cwd: dataDir, constraints: ["one"], appendConstraint: "one" };
    const { session } = (await call("codex_sync_context", patch)).structuredContent;
    assert.equal(session.key, "api-v2");
    assert.deepEqual(session.constraints, ["one"]);
    assert.equal(session.cwd, dataDir);
    const revision = session.briefRevision;

    // Empty sessionKey falls through to cwd; whitespace maps to 'default'
    const emptyKey = (await call("codex_sync_context", { action: "update", sessionKey: "", cwd: dataDir, goal: "cwd goal" })).structuredContent.session;
    assert.notEqual(emptyKey.key, "default");
    const wsKey = (await call("codex_sync_context", { action: "update", sessionKey: "   ", cwd: dataDir, goal: "default goal" })).structuredContent.session;
    assert.equal(wsKey.key, "default");

    const updated = await call("codex_ui_session", { action: "update", key: "api-v2", constraints: ["two"] });
    assert.deepEqual(updated.structuredContent.sessions.find((s) => s.key === "api-v2").constraints, ["two"]);
    assert.equal(updated.structuredContent.sessions.find((s) => s.key === "api-v2").briefRevision, revision + 1);

    const cleared = await call("codex_ui_session", { action: "clear", key: "api-v2" });
    assert.equal(cleared.content[0].text, "session_updated");
    assert.deepEqual((await call("codex_sync_context", { action: "get", sessionKey: "api-v2" })).structuredContent, { session: null });
  });

  // Fresh fixture (empty health cache) verifies codex_ui_session persists even if snapshot health probe throws
  let healthCalls = 0;
  await withToolFixture({
    healthInspector: async () => {
      healthCalls += 1;
      throw new Error("health probe failed");
    },
  }, async ({ call, dataDir }) => {
    await call("codex_sync_context", { action: "update", sessionKey: "api-v2", cwd: dataDir, goal: "initial" });
    const failedSnap = await call("codex_ui_session", { action: "update", key: "api-v2", goal: "persisted despite snap err" });
    assert.equal(failedSnap.isError, true);
    assert.equal(healthCalls, 1);
    const reloaded = new SharedSessionStore({ dataDir });
    assert.equal(reloaded.getSession("api-v2").goal, "persisted despite snap err");
  });
});

test("fork thread precedence, native review criteria rejection and 2/3/4 worker admission boundaries", async () => {
  await withToolFixture(async ({ call, store, dataDir, workerArgs }) => {
    const args = { taskId: "parent", threadId: "explicit", prompt: "Try without cache", syncWaitMs: 10000 };
    assert.equal((await call("codex_fork", args)).isError, true);
    store.setCollaborationEnabled(true);
    store.putTask({
      taskId: args.taskId, status: "completed", cwd: dataDir, codexThreadId: "original",
      model: "parent-model", provider: "parent-provider", sandbox: "read-only",
    });
    const fork = (await call("codex_fork", args)).structuredContent.task;
    assert.equal(fork.status, "completed");
    assert.equal(fork.parentThreadId, args.threadId);
    assert.equal(fork.parentTaskId, args.taskId);
    assert.equal(fork.model, "parent-model");
    assert.equal(fork.provider, null);
    assert.equal(fork.cwd, dataDir);
    assert.equal((await call("codex_review", { mode: "uncommitted", prompt: "Check errors" })).isError, true);

    // 2 existing running workers -> non-locking review succeeds
    for (const id of ["run_1", "run_2"]) store.tasks[id] = { taskId: id, status: "running" };
    const allowedAt2 = await call("codex_review", { mode: "uncommitted", cwd: dataDir, syncWaitMs: 10000 });
    assert.equal(allowedAt2.isError, undefined);
    assert.equal(allowedAt2.structuredContent.task.status, "completed");
    assert.ok(workerArgs.at(-1).includes("--uncommitted"));

    // 3 existing running workers -> non-locking review rejects AFTER recording a failed task
    store.tasks.run_3 = { taskId: "run_3", status: "running" };
    const countBefore3 = Object.keys(store.tasks).length;
    const rejectedAt3 = await call("codex_review", { mode: "uncommitted", cwd: dataDir, syncWaitMs: 1000 });
    assert.equal(rejectedAt3.isError, true);
    assert.match(rejectedAt3.content[0].text, /Max concurrent/);
    assert.equal(Object.keys(store.tasks).length, countBefore3 + 1);
    const failedRec = Object.values(store.tasks).find((t) => t.status === "failed" && /Max concurrent/.test(t.error || ""));
    assert.ok(failedRec);

    // 4 existing running workers -> non-locking review rejects BEFORE creating a new task record
    store.tasks.run_4 = { taskId: "run_4", status: "running" };
    const countBefore4 = Object.keys(store.tasks).length;
    const rejectedAt4 = await call("codex_review", { mode: "uncommitted", cwd: dataDir, syncWaitMs: 1000 });
    assert.equal(rejectedAt4.isError, true);
    assert.equal(Object.keys(store.tasks).length, countBefore4);

    // Locking fork (threadId-only -> workspace-write) with a free lock rejects immediately at 4 running workers
    const lockingForkFail = await call("codex_fork", { threadId: "explicit", cwd: dataDir, prompt: "Locking fork" });
    assert.equal(lockingForkFail.isError, true);
    assert.equal(Object.keys(store.tasks).length, countBefore4 + 1);
  });
});

test("persistent model refresh failure preserves valid cache, provider ping race and ui_set_provider non-rollback", async () => {
  let failHealth = false;
  let resolvePingFetch;
  const pingStarted = new Promise((r) => { resolvePingFetch = r; });
  let releasePingFetch;
  const pingGate = new Promise((r) => { releasePingFetch = r; });

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-edge-"));
  const store = new TaskStore({ dataDir });
  const externalProviders = new ExternalProviderStore({
    dataDir,
    fetchFn: async () => {
      resolvePingFetch();
      await pingGate;
      return { ok: true, status: 200, statusText: "OK", json: async () => ({ data: [{ id: "remote-1" }] }) };
    },
  });
  let appServerSpawns = 0;
  const appServerClient = new AppServerClient({
    resolver: mockResolver,
    spawnFn(command, args, opts) {
      appServerSpawns += 1;
      return spawn(command, args, opts);
    },
    getProvider: () => store.getSettings().preferredProvider,
  });

  try {
    await withToolFixture({
      store,
      externalProviders,
      appServerClient,
      healthInspector: async () => {
        if (failHealth) throw new Error("forced health failure");
        return { ok: true };
      },
    }, async ({ call }) => {
      // Seed valid model cache via real persistent app-server, then fail next model/list RPC on the same process
      const firstModels = await call("codex_list_models", { refresh: true });
      assert.equal(firstModels.structuredContent.codex.ok, true);
      assert.equal(appServerSpawns, 1);
      const origRpc = appServerClient._rpc.bind(appServerClient);
      appServerClient._rpc = async (method, params) => {
        if (method === "model/list") throw new Error("transient model/list error");
        return origRpc(method, params);
      };
      const failedRefresh = await call("codex_list_models", { refresh: true });
      assert.equal(appServerSpawns, 1, "refresh=true reuses running app-server");
      assert.equal(failedRefresh.structuredContent.codex.ok, false);
      assert.equal(failedRefresh.structuredContent.codex.error, "transient model/list error");
      appServerClient._rpc = origRpc;

      // Prior valid cache entry survives the failed refresh
      const cachedAfterFail = await call("codex_list_models", { refresh: false });
      assert.equal(cachedAfterFail.structuredContent.codex.ok, true);
      assert.deepEqual(cachedAfterFail.structuredContent.codex.models, firstModels.structuredContent.codex.models);

      // models=[] clears cached list while keeping omitted defaultModel
      const endpoint = { action: "upsert", id: "sample", baseUrl: "https://example.invalid/v1" };
      await call("codex_ui_providers", { ...endpoint, defaultModel: "main", models: ["other"] });
      const clearedModels = await call("codex_ui_providers", { ...endpoint, models: [] });
      assert.deepEqual(clearedModels.structuredContent.actionResult.models, []);
      assert.equal(clearedModels.structuredContent.actionResult.defaultModel, "main");

      // In-process upsert during awaited ping keeps newer manual models instead of detached ping results
      const pingPromise = call("codex_ui_providers", { action: "ping", id: "sample" });
      await pingStarted;
      await call("codex_ui_providers", { ...endpoint, defaultModel: "main", models: ["manual-override"] });
      releasePingFetch();
      const pingResult = await pingPromise;
      assert.equal(pingResult.structuredContent.actionResult.ok, true);
      assert.deepEqual(pingResult.structuredContent.actionResult.models, ["remote-1"]);
      assert.deepEqual(pingResult.structuredContent.providers[0].models, ["manual-override"]);

      // codex_ui_set_provider rejects pending app-server RPCs and preserves state.json if forced health probe fails
      let rpcPendingReject = null;
      const pendingRpc = new Promise((_, reject) => { rpcPendingReject = reject; });
      const pendingAssertion = assert.rejects(pendingRpc, /closed/i);
      appServerClient.pending.set(999, { resolve: () => {}, reject: rpcPendingReject, timer: setTimeout(() => {}, 5000) });
      failHealth = true;
      const setProvFail = await call("codex_ui_set_provider", { provider: "magpie" });
      assert.equal(setProvFail.isError, true);
      assert.equal(store.getSettings().preferredProvider, "magpie");
      await pendingAssertion;
    });
  } finally {
    await appServerClient.close();
    try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch {}
  }
});

test("MCP server handles initialize, tools/list, resources/read, and error codes", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-mcp-"));
  let server = null;
  try {
    const store = new TaskStore({ dataDir: tmpDir });
    const sharedSessions = new SharedSessionStore({ dataDir: tmpDir });
    const externalProviders = new ExternalProviderStore({
      dataDir: tmpDir,
      fetchFn: async (url) => {
        if (url.endsWith("/models")) {
          return { ok: true, status: 200, statusText: "OK", json: async () => ({ data: [{ id: "deepseek-reasoner" }] }) };
        }
        return {
          ok: true,
          status: 200,
          statusText: "OK",
          json: async () => ({
            model: "deepseek-reasoner",
            choices: [{ message: { content: "Mock external ping reply" } }],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
          }),
        };
      },
    });
    const appServerClient = new AppServerClient({
      resolver: mockResolver,
      getProvider: () => store.getSettings().preferredProvider,
    });
    const manager = new TaskManager({ store, sharedSessions, externalProviders, resolver: mockResolver });
    const serverOptions = {
      store,
      sharedSessions,
      externalProviders,
      appServerClient,
      taskManager: manager,
      autoCheckUpdates: false,
      healthInspector: async () => ({
        ok: true,
        version: "codex-cli 0.174.0-mock",
        auth: { cliLoggedIn: true, hasOpenAiApiKey: false },
        git: { available: true, version: "git 2.x" },
        capabilities: { exec: true, appServer: true },
        warnings: [],
      }),
    };
    const priorHint = process.env.CODEX_OPEN_WORLD_HINT;
    try {
      delete process.env.CODEX_OPEN_WORLD_HINT;
      server = createConductorServer(serverOptions);
    } finally {
      if (priorHint !== undefined) process.env.CODEX_OPEN_WORLD_HINT = priorHint;
    }

    const init = await server.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {
          extensions: {
            "io.modelcontextprotocol/ui": {},
            "com.google.antigravity/ui": { entrypoints: [{ type: "aux_pane" }] },
          },
        },
      },
    });
    assert.equal(init.result.serverInfo.name, "codex-conductor");
    assert.equal(init.result.serverInfo.version, "0.8.0");
    assert.equal(server.getClientState().supportsUi, true);

    const list = await server.handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const { tools } = list.result;
    const expectedNames = [
      "codex_doctor", "codex_ask", "codex_dispatch", "codex_wait", "codex_resume", "codex_fork",
      "codex_review", "codex_rework", "codex_status", "codex_list_tasks", "codex_cancel", "codex_set_provider",
      "codex_set_collab_mode", "codex_list_models", "codex_manage_threads", "codex_set_model",
      "codex_sync_context", "codex_open_status", "codex_open_console", "codex_ui_snapshot",
      "codex_ui_cancel_task", "codex_ui_clear_finished", "codex_ui_set_provider", "codex_ui_set_collab_mode",
      "codex_ui_update_settings", "codex_ui_clear_telemetry", "codex_ui_quota", "codex_ui_models",
      "codex_ui_providers", "codex_ui_threads", "codex_ui_set_model", "codex_ui_rework", "codex_ui_session",
    ];
    const networked = new Set([
      "codex_ask", "codex_dispatch", "codex_resume", "codex_fork", "codex_review", "codex_rework",
      "codex_list_models", "codex_ui_models", "codex_ui_quota", "codex_ui_providers", "codex_ui_rework",
    ]);
    const destructive = new Set([
      "codex_dispatch", "codex_resume", "codex_fork", "codex_rework", "codex_cancel", "codex_manage_threads",
      "codex_sync_context", "codex_ui_cancel_task", "codex_ui_clear_finished", "codex_ui_clear_telemetry",
      "codex_ui_providers", "codex_ui_threads", "codex_ui_rework", "codex_ui_session",
    ]);
    const readOnly = new Set([
      "codex_doctor", "codex_ask", "codex_wait", "codex_review", "codex_status", "codex_list_tasks",
      "codex_list_models", "codex_open_status", "codex_open_console", "codex_ui_snapshot",
      "codex_ui_quota", "codex_ui_models",
    ]);
    const nonIdempotent = new Set([
      "codex_ask", "codex_dispatch", "codex_resume", "codex_fork", "codex_review", "codex_rework",
      "codex_manage_threads", "codex_sync_context", "codex_ui_providers", "codex_ui_threads",
      "codex_ui_rework", "codex_ui_session",
    ]);
    assert.deepEqual(tools.map((tool) => tool.name).sort(), expectedNames.sort());
    let parameterCount = 0;
    for (const { name, title, description, annotations, inputSchema, _meta } of tools) {
      assert.ok(annotations.title.trim(), `${name} missing annotation title`);
      assert.equal(annotations.title, title, name);
      assert.equal(annotations.readOnlyHint, readOnly.has(name), name);
      assert.equal(annotations.idempotentHint, !nonIdempotent.has(name), name);
      assert.equal(annotations.openWorldHint, networked.has(name), name);
      assert.equal(annotations.destructiveHint, destructive.has(name), name);
      assert.ok(!(annotations.readOnlyHint && annotations.destructiveHint), name);
      assert.equal(inputSchema.additionalProperties, false, name);
      if (name.startsWith("codex_ui_")) {
        assert.deepEqual(_meta.ui.visibility, ["app"]);
        assert.ok(description.includes('App-only UI tool (visibility: ["app"], 0 LLM tokens)'), name);
      }
      for (const [key, schema] of Object.entries(inputSchema.properties)) {
        assert.ok(schema.description?.trim(), `${name}.${key} missing description`);
        parameterCount++;
      }
    }
    assert.equal(parameterCount, 181);
    const properties = (name) => tools.find((tool) => tool.name === name).inputSchema.properties;
    const efforts = ["low", "medium", "high", "xhigh"];
    for (const name of ["codex_ask", "codex_dispatch", "codex_resume", "codex_fork", "codex_review", "codex_rework"]) {
      assert.deepEqual(properties(name).reasoningEffort.enum, efforts, name);
      assert.equal(properties(name).serviceTier.type, "string", name);
    }
    const uiEfforts = ["", "auto", ...efforts];
    assert.deepEqual(properties("codex_ui_set_model").reasoningEffort.enum, uiEfforts);
    assert.deepEqual(properties("codex_ui_update_settings").preferredReasoningEffort.enum, uiEfforts);
    assert.equal(isOpenWorldHintEnabled({}), true);
    for (const value of ["0", "false", "no", " NO ", " False "]) {
      assert.equal(isOpenWorldHintEnabled({ CODEX_OPEN_WORLD_HINT: value }), false);
    }
    for (const value of ["1", "", "other"]) {
      assert.equal(isOpenWorldHintEnabled({ CODEX_OPEN_WORLD_HINT: value }), true);
    }
    const localServer = createConductorServer({ dataDir: tmpDir, openWorldHint: false, autoCheckUpdates: false });
    try {
      const localList = await localServer.handleMessage({ jsonrpc: "2.0", id: 4, method: "tools/list" });
      assert.equal(localList.result.tools.length, 33);
      for (const tool of localList.result.tools) {
        assert.equal(tool.annotations.openWorldHint, false, tool.name);
      }
    } finally {
      await localServer.close();
    }

    const consoleTool = list.result.tools.find((t) => t.name === "codex_open_console");
    assert.equal(consoleTool._meta.ui.resourceUri, CONSOLE_RESOURCE_URI);
    assert.equal(consoleTool._meta["com.google.antigravity/ui"].entrypoints.length, 2);

    const statusTool = list.result.tools.find((t) => t.name === "codex_open_status");
    assert.equal(statusTool._meta.ui.resourceUri, SIDEBAR_RESOURCE_URI);

    for (const uri of [CONSOLE_RESOURCE_URI, SIDEBAR_RESOURCE_URI]) {
      const htmlRes = await server.handleMessage({
        jsonrpc: "2.0",
        id: uri === CONSOLE_RESOURCE_URI ? 3 : 301,
        method: "resources/read",
        params: { uri },
      });
      const html = htmlRes.result.contents[0].text;
      assert.equal(htmlRes.result.contents[0].mimeType, APP_MIME_TYPE);
      assert.ok(html.length > 500 && html.length < 10 * 1024 * 1024);
      assert.ok(!/<script[^>]+src=/i.test(html), `${uri} must not load external scripts`);
      assert.ok(!/<link[^>]+href=/i.test(html), `${uri} must not load external stylesheets`);
    }

    const openedStatus = await server.handleMessage({
      jsonrpc: "2.0",
      id: 302,
      method: "tools/call",
      params: { name: "codex_open_status", arguments: {} },
    });
    assert.equal(openedStatus.result.structuredContent.version, "0.8.0");
    assert.ok(openedStatus.result.structuredContent.telemetry);
    assert.equal(openedStatus.result.structuredContent.safetyAudit.officialCliOnly, true);

    const setModelRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 310,
      method: "tools/call",
      params: { name: "codex_set_model", arguments: { model: "gpt-5.3-codex", fastModel: "deepseek/deepseek-reasoner", reasoningEffort: "medium" } },
    });
    assert.equal(setModelRes.result.structuredContent.settings.preferredModel, "gpt-5.3-codex");
    assert.equal(setModelRes.result.structuredContent.settings.fastModel, "deepseek/deepseek-reasoner");
    assert.equal(setModelRes.result.structuredContent.settings.preferredReasoningEffort, "medium");

    const syncCtxRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 311,
      method: "tools/call",
      params: {
        name: "codex_sync_context",
        arguments: { action: "update", cwd: tmpDir, goal: "Shared auth migration", decisions: ["Keep zero runtime deps"] },
      },
    });
    assert.equal(syncCtxRes.result.structuredContent.session.goal, "Shared auth migration");

    const uiModelRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 312,
      method: "tools/call",
      params: { name: "codex_ui_set_model", arguments: { model: "", fastModel: "" } },
    });
    assert.equal(uiModelRes.result.structuredContent.settings.preferredModel, null);

    const uiSessionRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 313,
      method: "tools/call",
      params: { name: "codex_ui_session", arguments: { action: "list" } },
    });
    assert.ok(uiSessionRes.result.structuredContent.sessions.length >= 1);

    const uiProvRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 303,
      method: "tools/call",
      params: {
        name: "codex_ui_providers",
        arguments: { action: "upsert", id: "deepseek", name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", apiKey: "sk-secret-1234", defaultModel: "deepseek-reasoner" },
      },
    });
    assert.equal(uiProvRes.result.structuredContent.providers.length, 1);

    const badExtDefault = await server.handleMessage({
      jsonrpc: "2.0",
      id: 314,
      method: "tools/call",
      params: { name: "codex_set_model", arguments: { model: "deepseek/deepseek-reasoner" } },
    });
    assert.equal(badExtDefault.result.isError, true);
    assert.match(badExtDefault.result.content[0].text, /fastModel/i);

    const badGeneralSettings = await server.handleMessage({
      jsonrpc: "2.0",
      id: 315,
      method: "tools/call",
      params: { name: "codex_ui_update_settings", arguments: { preferredModel: "deepseek/deepseek-reasoner" } },
    });
    assert.equal(badGeneralSettings.result.isError, true);

    const uiPingRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 304,
      method: "tools/call",
      params: { name: "codex_ui_providers", arguments: { action: "ping", id: "deepseek" } },
    });
    assert.equal(uiPingRes.result.structuredContent.actionResult.ok, true);

    const listModelsRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 305,
      method: "tools/call",
      params: { name: "codex_list_models", arguments: { refresh: true } },
    });
    assert.ok(listModelsRes.result.structuredContent.models.some((m) => m.id === "o3"));
    assert.ok(listModelsRes.result.structuredContent.models.some((m) => m.id === "deepseek/deepseek-reasoner"));

    const uiQuotaRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 306,
      method: "tools/call",
      params: { name: "codex_ui_quota", arguments: { refresh: true } },
    });
    assert.equal(uiQuotaRes.result.structuredContent.quota.available, true);
    assert.equal(uiQuotaRes.result.structuredContent.quota.primary.remainingPercent, 75);

    const threadsRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 307,
      method: "tools/call",
      params: { name: "codex_manage_threads", arguments: { action: "list" } },
    });
    assert.equal(threadsRes.result.structuredContent.appServer.threads[0].threadId, "th_app_01");

    const uiThreadsArch = await server.handleMessage({
      jsonrpc: "2.0",
      id: 308,
      method: "tools/call",
      params: { name: "codex_ui_threads", arguments: { action: "archive", threadId: "th_app_01" } },
    });
    assert.equal(uiThreadsArch.result.structuredContent.actionResult.ok, true);

    const uiModelsRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 309,
      method: "tools/call",
      params: { name: "codex_ui_models", arguments: {} },
    });
    assert.ok(uiModelsRes.result.structuredContent.models.length >= 2);

    const opened = await server.handleMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "codex_open_console", arguments: {} },
    });
    assert.ok(opened.result.structuredContent.health.ok);
    assert.ok(opened.result.structuredContent.quota);
    assert.ok(opened.result.structuredContent.models);
    const reset = await server.handleMessage({
      jsonrpc: "2.0", id: 39, method: "tools/call",
      params: { name: "codex_ui_set_provider", arguments: { provider: " magpie " } },
    });
    assert.equal(reset.result.structuredContent.settings.preferredProvider, "magpie");
    assert.equal(reset.result.structuredContent.quota, null);
    assert.equal(reset.result.structuredContent.models, null);

    const setProvRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 40,
      method: "tools/call",
      params: { name: "codex_set_provider", arguments: { provider: "magpie" } },
    });
    assert.equal(setProvRes.result.structuredContent.settings.preferredProvider, "magpie");

    const uiSetProvRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 42,
      method: "tools/call",
      params: { name: "codex_ui_set_provider", arguments: { provider: "auto" } },
    });
    assert.equal(uiSetProvRes.result.structuredContent.settings.preferredProvider, null);

    // Default collaboration mode is OFF: codex_dispatch and codex_ask must be blocked
    const blockedAsk = await server.handleMessage({
      jsonrpc: "2.0",
      id: 430,
      method: "tools/call",
      params: {
        name: "codex_ask",
        arguments: { prompt: "Blocked ask while OFF", cwd: tmpDir },
      },
    });
    assert.equal(blockedAsk.result.isError, true);
    assert.match(blockedAsk.result.content[0].text, /OFF/);

    const blockedDispatch = await server.handleMessage({
      jsonrpc: "2.0",
      id: 43,
      method: "tools/call",
      params: {
        name: "codex_dispatch",
        arguments: { prompt: "Blocked while OFF", cwd: tmpDir, role: "reviewer" },
      },
    });
    assert.equal(blockedDispatch.result.isError, true);
    assert.match(blockedDispatch.result.content[0].text, /OFF/);

    // Turn ON via codex_ui_set_collab_mode
    const uiCollabOn = await server.handleMessage({
      jsonrpc: "2.0",
      id: 44,
      method: "tools/call",
      params: { name: "codex_ui_set_collab_mode", arguments: { enabled: true } },
    });
    assert.equal(uiCollabOn.result.structuredContent.settings.collaborationEnabled, true);

    const askRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 441,
      method: "tools/call",
      params: {
        name: "codex_ask",
        arguments: { prompt: "Fast question while ON", cwd: tmpDir, syncWaitMs: 6000 },
      },
    });
    assert.equal(askRes.result.structuredContent.settled, true);
    assert.equal(askRes.result.structuredContent.task.status, "completed");

    const uiSettingsRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 442,
      method: "tools/call",
      params: {
        name: "codex_ui_update_settings",
        arguments: { defaultEphemeral: true, hideTelemetryContent: true },
      },
    });
    assert.equal(uiSettingsRes.result.structuredContent.settings.defaultEphemeral, true);
    assert.equal(uiSettingsRes.result.structuredContent.settings.hideTelemetryContent, true);

    const uiClearTel = await server.handleMessage({
      jsonrpc: "2.0",
      id: 443,
      method: "tools/call",
      params: { name: "codex_ui_clear_telemetry", arguments: {} },
    });
    assert.equal(uiClearTel.result.structuredContent.telemetry.totalRuns, 0);

    const allowedDispatch = await server.handleMessage({
      jsonrpc: "2.0",
      id: 45,
      method: "tools/call",
      params: {
        name: "codex_dispatch",
        arguments: { prompt: "Allowed while ON", cwd: tmpDir, role: "reviewer" },
      },
    });
    assert.ok(allowedDispatch.result.structuredContent.task.taskId);
    await server.handleMessage({
      jsonrpc: "2.0",
      id: 46,
      method: "tools/call",
      params: {
        name: "codex_wait",
        arguments: { taskIds: [allowedDispatch.result.structuredContent.task.taskId], mode: "all", timeoutMs: 8000 },
      },
    });

    // Turn OFF via codex_set_collab_mode
    const collabOff = await server.handleMessage({
      jsonrpc: "2.0",
      id: 47,
      method: "tools/call",
      params: { name: "codex_set_collab_mode", arguments: { enabled: false } },
    });
    assert.equal(collabOff.result.structuredContent.settings.collaborationEnabled, false);

    // codex_wait caps long lastMessage AND large structured reviewResult at ~4000 chars when quotaSaverMode is ON
    store.updateSettings({ quotaSaverMode: true });
    store.putTask({
      taskId: "t_long_wait",
      role: "reviewer",
      roleLabel: "Reviewer",
      title: "Long Wait Task",
      status: "completed",
      phase: "completed",
      cwd: tmpDir,
      sandbox: "read-only",
      lastMessage: "A".repeat(7500),
      reviewResult: {
        verdict: "request_changes",
        riskLevel: "high",
        summary: "S".repeat(1200),
        findings: Array.from({ length: 18 }, (_, i) => ({
          severity: "medium",
          file: `src/file-${i}.js`,
          line: i + 1,
          title: `Finding ${i}`,
          detail: "D".repeat(300),
          suggestion: "Fix",
        })),
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const waitCapped = await server.handleMessage({
      jsonrpc: "2.0",
      id: 409,
      method: "tools/call",
      params: { name: "codex_wait", arguments: { taskIds: ["t_long_wait"], mode: "all", timeoutMs: 2000 } },
    });
    const cappedTask = waitCapped.result.structuredContent.tasks[0];
    assert.ok(cappedTask.lastMessage.length < 4100);
    assert.equal(cappedTask.reviewResult.truncated, true);
    assert.ok(JSON.stringify(cappedTask.reviewResult).length <= 4050);

    store.putTask({
      taskId: "t_err_preview",
      role: "custom",
      roleLabel: "Custom",
      title: "Test Error Task",
      status: "running",
      cwd: tmpDir,
      sandbox: "read-only",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      recentEvents: [
        { kind: "error", text: "Reconnecting... 1/5 (unexpected status 502 Bad Gateway)" },
      ],
    });
    const statusWithErr = await server.handleMessage({
      jsonrpc: "2.0",
      id: 41,
      method: "tools/call",
      params: { name: "codex_status", arguments: { taskId: "t_err_preview" } },
    });
    assert.match(statusWithErr.result.content[0].text, /502 Bad Gateway/);

    const unknownTool = await server.handleMessage({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "nonexistent", arguments: {} },
    });
    assert.equal(unknownTool.error.code, -32602);

    const unknownMethod = await server.handleMessage({
      jsonrpc: "2.0",
      id: 6,
      method: "unknown/method",
      params: {},
    });
    assert.equal(unknownMethod.error.code, -32601);
  } finally {
    if (server) await server.close();
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch {}
  }
});

test("Stdio server supports Content-Length LSP framing", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-lsp-"));
  const proc = spawn(process.execPath, [SERVER_PATH, `--data-dir=${tmpDir}`], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK: "1" },
    windowsHide: true,
  });

  try {
    const reqBody = JSON.stringify({
      jsonrpc: "2.0",
      id: 99,
      method: "initialize",
      params: { protocolVersion: "2025-03-26" },
    });
    const frame = `Content-Length: ${Buffer.byteLength(reqBody, "utf8")}\r\n\r\n${reqBody}`;

    const response = await new Promise((resolve, reject) => {
      let buf = Buffer.alloc(0);
      const timer = setTimeout(() => reject(new Error("LSP framing timeout")), 5000);
      proc.stdout.on("data", (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        const sep = buf.indexOf("\r\n\r\n");
        if (sep < 0) return;
        const header = buf.subarray(0, sep).toString("utf8");
        const m = header.match(/Content-Length:\s*(\d+)/i);
        if (!m) return;
        const total = sep + 4 + Number(m[1]);
        if (buf.length < total) return;
        clearTimeout(timer);
        resolve(JSON.parse(buf.subarray(sep + 4, total).toString("utf8")));
      });
      proc.stdin.write(frame);
    });

    assert.equal(response.id, 99);
    assert.equal(response.result.serverInfo.name, "codex-conductor");
  } finally {
    proc.kill();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("CLI --doctor --json exits cleanly and reports v0.8.0 diagnostics with safetyAudit and updateCheck", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-cli-doc-"));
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

  try {
    const out = execFileSync(
      process.execPath,
      [SERVER_PATH, "--doctor", "--json", `--data-dir=${path.join(tmpDir, "data")}`],
      {
        encoding: "utf8",
        env: { ...process.env, CODEX_PATH: shimPath, CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK: "1" },
        windowsHide: true,
      }
    );
    const parsed = JSON.parse(out);
    assert.equal(parsed.version, "0.8.0");
    assert.equal(parsed.ok, true);
    assert.equal(parsed.updateCheck.disabled, true);
    assert.equal(parsed.updateCheck.currentVersion, "0.8.0");
    assert.equal(parsed.safetyAudit.officialCliOnly, false);
    assert.equal(parsed.safetyAudit.customOverride, true);
    assert.equal(parsed.safetyAudit.officialCliProtocolOnly, true);
    assert.equal(parsed.safetyAudit.binaryProvenance, "custom-override");
    assert.equal(parsed.safetyAudit.provenanceVerified, false);
    assert.equal(parsed.safetyAudit.zeroCookieOrSessionAccess, true);
    assert.equal(parsed.pluginChecks.uiBuildOk, true);
    assert.equal(parsed.pluginChecks.dualEngineReady, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
