"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  buildToolDefinitions,
  buildResources,
  filterToolsForClient,
  isAppOnlyTool,
} = require("../src/tool-definitions");
const {
  sanitizeTaskSummary,
  createSnapshotHelpers,
} = require("../src/snapshot-builder");
const { createToolHandlers } = require("../src/tool-handlers");
const { TaskStore } = require("../src/store");
const { TelemetryStore } = require("../src/telemetry");
const { SharedSessionStore } = require("../src/shared-session");
const { ExternalProviderStore, PROVIDER_PRESETS } = require("../src/external-providers");

test("R07-C: tool-definitions, snapshot-builder, and tool-handlers operate independently with full legacy compatibility", async () => {
  const tools = buildToolDefinitions({ openWorld: true });
  const resources = buildResources();
  assert.equal(tools.length, 33);
  assert.equal(resources.length, 2);
  assert.equal(filterToolsForClient(tools, { supportsUi: false }).length, 19);
  assert.equal(filterToolsForClient(tools, { supportsUi: true }).length, 33);
  assert.equal(tools.filter(isAppOnlyTool).length, 14);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-r07c-"));
  try {
    const store = new TaskStore({ dataDir: tmpDir, saveDelayMs: 0 });
    const telemetry = new TelemetryStore({ dataDir: tmpDir });
    const sharedSessions = new SharedSessionStore({ dataDir: tmpDir });
    const externalProviders = new ExternalProviderStore({ dataDir: tmpDir });
    store.putTask({
      taskId: "cdx_legacy_r07",
      kind: "exec",
      role: "reviewer",
      roleLabel: "Cross-Model Reviewer",
      title: "Legacy task",
      status: "completed",
      cwd: tmpDir,
      sandbox: "read-only",
      lastMessage: "Looks good",
      createdAt: "2026-12-13T00:00:00.000Z",
    });

    const snapshots = createSnapshotHelpers({
      version: "1.0.0-test",
      store,
      telemetry,
      sharedSessions,
      externalProviders,
      appServerClient: { getCachedQuota: () => null, getCachedModels: () => null, listModels: async () => ({ ok: true, models: [] }), listThreads: async () => ({ ok: true, threads: [] }) },
      taskManager: { getTaskDiff: async () => ({ available: false, source: "live", reason: "Not a Git repository", stat: "", status: "", patch: "" }) },
      updateChecker: { getCachedState: () => ({ currentVersion: "1.0.0-test", disabled: true }) },
      getHealth: async () => ({ ok: true }),
      providerPresets: PROVIDER_PRESETS,
    });

    const uiSnap = await snapshots.buildUiSnapshot("cdx_legacy_r07");
    assert.equal(uiSnap.selectedTaskId, "cdx_legacy_r07");
    assert.equal(uiSnap.stats.total, 1);
    assert.equal(sanitizeTaskSummary(store.getTask("cdx_legacy_r07")).taskId, "cdx_legacy_r07");

    const { handlers, handleToolCall } = createToolHandlers({
      version: "1.0.0-test",
      store,
      telemetry,
      sharedSessions,
      externalProviders,
      appServerClient: { reset: async () => {}, listModels: async () => ({ ok: true, models: [] }), listThreads: async () => ({ ok: true, threads: [] }), readRateLimits: async () => ({ available: false }) },
      taskManager: { getTaskDiff: async () => ({ available: false, source: "live", reason: "Not a Git repository", stat: "", status: "", patch: "" }) },
      updateChecker: { getCachedState: () => ({ currentVersion: "1.0.0-test", disabled: true }) },
      getHealth: async () => ({ ok: true }),
      snapshots,
      providerPresets: PROVIDER_PRESETS,
      probeTcpLatency: async () => ({ listening: false, latencyMs: null }),
    });

    // Every defined tool has a matching handler in the registry
    for (const tool of tools) {
      assert.equal(typeof handlers[tool.name], "function", `missing handler for ${tool.name}`);
    }

    // Legacy calls work without new optional parameters
    const listRes = await handleToolCall("codex_list_tasks", {});
    assert.equal(listRes.structuredContent.tasks.length, 1);
    const statusRes = await handleToolCall("codex_status", { taskId: "cdx_legacy_r07" });
    assert.equal(statusRes.structuredContent.task.taskId, "cdx_legacy_r07");
    assert.equal(statusRes.structuredContent.diff, null);
    assert.equal(await handleToolCall("nonexistent_tool", {}), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
