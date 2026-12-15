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
  buildSafetyAudit,
  formatSafetyLines,
  createSnapshotHelpers,
  COMPACT_HANDOFF_CHARS,
  LIST_PREVIEW_TEXT_CHARS,
} = require("../src/snapshot-builder");
const { createToolHandlers } = require("../src/tool-handlers");
const { TaskStore } = require("../src/store");
const { TelemetryStore } = require("../src/telemetry");
const { SharedSessionStore } = require("../src/shared-session");
const { ExternalProviderStore, PROVIDER_PRESETS } = require("../src/external-providers");

test("R07-C: tool-definitions, snapshot-builder, and tool-handlers operate independently with full legacy compatibility", async () => {
  const tools = buildToolDefinitions({ openWorld: true });
  const resources = buildResources();
  assert.equal(tools.length, 35);
  assert.equal(resources.length, 2);
  assert.equal(filterToolsForClient(tools, { supportsUi: false }).length, 19);
  assert.equal(filterToolsForClient(tools, { supportsUi: true }).length, 35);
  assert.equal(tools.filter(isAppOnlyTool).length, 16);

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

test("P0-2: Quota-Saver 4 KB message budget and compactReview apply across all model-visible task tools without truncating UI snapshot", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-p02-"));
  try {
    const store = new TaskStore({ dataDir: tmpDir, saveDelayMs: 0 });
    store.updateSettings({ collaborationEnabled: true, quotaSaverMode: true });
    const telemetry = new TelemetryStore({ dataDir: tmpDir });
    const sharedSessions = new SharedSessionStore({ dataDir: tmpDir });
    const externalProviders = new ExternalProviderStore({ dataDir: tmpDir });

    const hugeMessage = "M".repeat(12000);
    const hugeReview = {
      verdict: "request_changes",
      riskLevel: "high",
      summary: "S".repeat(1000),
      findings: Array.from({ length: 30 }, (_, i) => ({
        severity: "high",
        category: "bug",
        file: `src/file_${i}.js`,
        line: i + 1,
        title: `Finding ${i} ${"T".repeat(120)}`,
        detail: `Detail ${i} ${"D".repeat(240)}`,
        suggestion: `Suggestion ${i} ${"X".repeat(180)}`,
      })),
    };
    const bigTask = {
      taskId: "cdx_big_001",
      kind: "review",
      role: "reviewer",
      roleLabel: "Cross-Model Reviewer",
      title: "Huge review output",
      status: "completed",
      cwd: tmpDir,
      sandbox: "read-only",
      codexThreadId: "th_big_001",
      parentThreadId: "th_parent_001",
      reworkRound: 1,
      lastMessage: hugeMessage,
      reviewResult: hugeReview,
      recentEvents: Array.from({ length: 40 }, (_, i) => ({
        ts: "2026-12-13T00:00:00.000Z",
        kind: "command_execution",
        command: `cmd-${i}-${"C".repeat(1200)}`,
        text: `evt-${i}-${"E".repeat(1500)}`,
      })),
      createdAt: "2026-12-13T00:00:00.000Z",
    };
    store.putTask(bigTask);

    const mockTaskManager = {
      ask: async () => ({ settled: true, timedOut: false, task: bigTask }),
      dispatch: async () => bigTask,
      resume: async () => bigTask,
      fork: async () => bigTask,
      review: async () => bigTask,
      rework: async () => bigTask,
      maybeSyncWait: async (task) => ({ settled: true, timedOut: false, task }),
      waitForTasks: async () => ({ settled: true, timedOut: false, mode: "all", tasks: [bigTask], missingTaskIds: [] }),
      cancelTask: async () => ({ cancelled: false, alreadyFinished: true, task: bigTask }),
      getTaskDiff: async () => ({ available: false, source: "live", reason: "Not a Git repository", stat: "", status: "", patch: "" }),
    };

    const snapshots = createSnapshotHelpers({
      version: "1.0.0-test",
      store,
      telemetry,
      sharedSessions,
      externalProviders,
      appServerClient: { getCachedQuota: () => null, getCachedModels: () => null, listModels: async () => ({ ok: true, models: [] }), listThreads: async () => ({ ok: true, threads: [] }) },
      taskManager: mockTaskManager,
      updateChecker: { getCachedState: () => ({ currentVersion: "1.0.0-test", disabled: true }) },
      getHealth: async () => ({ ok: true }),
      providerPresets: PROVIDER_PRESETS,
    });

    const { handleToolCall } = createToolHandlers({
      version: "1.0.0-test",
      store,
      telemetry,
      sharedSessions,
      externalProviders,
      appServerClient: { reset: async () => {}, listModels: async () => ({ ok: true, models: [] }), listThreads: async () => ({ ok: true, threads: [] }), readRateLimits: async () => ({ available: false }) },
      taskManager: mockTaskManager,
      updateChecker: { getCachedState: () => ({ currentVersion: "1.0.0-test", disabled: true }) },
      getHealth: async () => ({ ok: true }),
      snapshots,
      providerPresets: PROVIDER_PRESETS,
      probeTcpLatency: async () => ({ listening: false, latencyMs: null }),
    });

    const singleTaskTools = [
      ["codex_ask", { prompt: "q" }],
      ["codex_dispatch", { prompt: "d" }],
      ["codex_resume", { taskId: "cdx_big_001", prompt: "r" }],
      ["codex_fork", { taskId: "cdx_big_001", prompt: "f" }],
      ["codex_review", { mode: "structured" }],
      ["codex_rework", { taskId: "cdx_big_001", feedback: "fix" }],
      ["codex_status", { taskId: "cdx_big_001" }],
      ["codex_cancel", { taskId: "cdx_big_001" }],
    ];

    for (const [name, args] of singleTaskTools) {
      const res = await handleToolCall(name, args);
      const task = res.structuredContent.task;
      assert.ok(task.lastMessage.length <= COMPACT_HANDOFF_CHARS + 32, `${name} lastMessage exceeded 4KB budget`);
      assert.equal(task.reviewResult.truncated, true, `${name} must compact large reviewResult in Quota-Saver mode`);
      assert.ok(JSON.stringify(task.reviewResult).length <= COMPACT_HANDOFF_CHARS + 200, `${name} reviewResult exceeded budget`);
    }

    const waitRes = await handleToolCall("codex_wait", { taskIds: ["cdx_big_001"] });
    assert.ok(waitRes.structuredContent.tasks[0].lastMessage.length <= COMPACT_HANDOFF_CHARS + 32);
    assert.equal(waitRes.structuredContent.tasks[0].reviewResult.truncated, true);

    const listRes = await handleToolCall("codex_list_tasks", {});
    assert.ok(listRes.structuredContent.tasks[0].lastMessage.length <= LIST_PREVIEW_TEXT_CHARS + 32);
    assert.equal(listRes.structuredContent.tasks[0].reviewResult.truncated, true);

    const threadsRes = await handleToolCall("codex_manage_threads", { action: "list" });
    assert.ok(threadsRes.structuredContent.localTasks[0].lastMessage.length <= LIST_PREVIEW_TEXT_CHARS + 32);
    assert.equal(threadsRes.structuredContent.localTasks[0].reviewResult.truncated, true);

    // codex_status in Quota-Saver mode must also compact recentEvents (<= 10 events, <= 240 chars each)
    const statusRes = await handleToolCall("codex_status", { taskId: "cdx_big_001" });
    assert.equal(statusRes.structuredContent.task.recentEvents.length, 10);
    for (const evt of statusRes.structuredContent.task.recentEvents) {
      assert.ok(evt.text.length <= 280);
      assert.ok(evt.command.length <= 280);
    }

    // UI snapshot must keep full untruncated detail for the Console/Sidebar
    const uiRes = await handleToolCall("codex_ui_snapshot", { taskId: "cdx_big_001" });
    assert.equal(uiRes.structuredContent.selectedTask.lastMessage.length, 12000);
    assert.equal(uiRes.structuredContent.selectedTask.recentEvents.length, 40);
    assert.ok(uiRes.structuredContent.selectedTask.recentEvents[0].text.length > 1000);
    assert.equal(uiRes.structuredContent.selectedTask.reviewResult.truncated, undefined);
    assert.equal(uiRes.structuredContent.selectedTask.reviewResult.findings.length, 30);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("P3-2: safetyAudit clarifies standard Codex install dir overrides without weakening officialCliOnly honesty", () => {
  const health = {
    ok: true,
    version: "codex-cli 0.174.0",
    binary: {
      ok: true,
      executable: "C:\\Program Files\\WindowsApps\\OpenAI.Codex_1.0.0\\resources\\codex.exe",
      source: "config.toml:CODEX_CLI_PATH",
      needsShellFallback: false,
    },
  };
  const audit = buildSafetyAudit(health);
  assert.equal(audit.officialCliOnly, false);
  assert.equal(audit.officialCliProtocolOnly, true);
  assert.equal(audit.binaryProvenance, "custom-override");
  assert.equal(audit.provenanceVerified, false);
  assert.equal(audit.overridePathKind, "known-codex-install-dir");
  assert.match(audit.note, /standard Codex install directory/i);

  const lines = formatSafetyLines(audit, health);
  assert.match(lines[0], /officialCliOnly=false, provenance=custom-override, provenanceVerified=false, shellFallback=false, protocolOnly=true/);
  assert.ok(lines.some((l) => l.includes("Binary override: ACTIVE") && l.includes("standard Codex install path")));
});

test("sanitizeTaskSummary repairs legacy 'undefined (<provider>)' roleLabel on external_ask records", () => {
  const { sanitizeTaskSummary } = require("../src/snapshot-builder");
  const repaired = sanitizeTaskSummary({
    taskId: "cdx_legacy_ext",
    kind: "external_ask",
    role: "reviewer",
    roleLabel: "undefined (catee)",
    status: "completed",
  });
  assert.equal(repaired.roleLabel, "Cross-Model Reviewer (catee)");

  const intact = sanitizeTaskSummary({
    taskId: "cdx_new_ext",
    kind: "external_ask",
    role: "second_opinion",
    roleLabel: "Second Opinion Architect (catee)",
    status: "completed",
  });
  assert.equal(intact.roleLabel, "Second Opinion Architect (catee)");
});
