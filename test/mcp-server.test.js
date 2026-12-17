"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");

const PKG_VERSION = require("../package.json").version;
const { buildConsoleHtml, buildSidebarHtml } = require("../src/ui-builder");

const {
  createConductorServer,
  APP_RESOURCE_URI,
  CONSOLE_RESOURCE_URI,
  SIDEBAR_RESOURCE_URI,
  APP_MIME_TYPE,
  isOpenWorldHintEnabled,
  isAppOnlyTool,
  isExposeAllEnabled,
  filterToolsForClient,
} = require("../src/server");
const { TaskStore } = require("../src/store");
const { SharedSessionStore } = require("../src/shared-session");
const { TaskManager } = require("../src/task-manager");
const { AppServerClient } = require("../src/app-server-client");
const { ExternalProviderStore } = require("../src/external-providers");
const { buildInvocationRecord, writeTaskInvocation } = require("../src/transcript-export");
const { fitInspectTranscript } = require("../src/tool-handlers");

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

test("unreadable sessions and providers survive writes, report diagnostics, and recover without restart", async () => {
  await withToolFixture(async ({ call, dataDir, sharedSessions, externalProviders }) => {
    const sessionsPath = path.join(dataDir, "sessions.json");
    const providersPath = path.join(dataDir, "providers.json");
    const provider = { id: "local", baseUrl: "http://localhost:1234/v1" };
    for (const [sessions, providers] of [
      ['{"sessions":', '{"providers": private-config-excerpt }'],
      ['{"sessions":[]}', '{"providers":{}}'],
      ['{"sessions":{"main":false}}', '{"providers":[null]}'],
    ]) {
      fs.writeFileSync(sessionsPath, sessions);
      fs.writeFileSync(providersPath, providers);
      const doc = await call("codex_doctor");
      assert.match(doc.content[0].text, /Cannot read sessions\.json/);
      assert.match(doc.content[0].text, /Cannot read providers\.json/);
      assert.doesNotMatch(JSON.stringify(doc), /private-config-excerpt/);
      const snapshot = (await call("codex_ui_snapshot")).structuredContent;
      assert.deepEqual(snapshot.sessions, []);
      assert.deepEqual(snapshot.externalProviders, []);
      assert.throws(() => sharedSessions.recordTurn("demo", { taskId: "t", role: "reviewer" }), /sessions\.json/);
      assert.throws(() => sharedSessions.upsertBrief("demo", { goal: "edit" }), /sessions\.json/);
      assert.throws(() => sharedSessions.clearSession("demo"), /sessions\.json/);
      assert.throws(() => sharedSessions.save(), /sessions\.json/);
      assert.throws(() => externalProviders.upsert(provider), /providers\.json/);
      assert.equal(fs.readFileSync(sessionsPath, "utf8"), sessions);
      assert.equal(fs.readFileSync(providersPath, "utf8"), providers);
    }
    fs.writeFileSync(sessionsPath, '{"sessions":{"demo":{"goal":"original"}}}');
    fs.writeFileSync(providersPath, JSON.stringify([provider]));
    assert.equal(sharedSessions.getSession("demo").goal, "original");
    assert.equal(externalProviders.listSanitized()[0].id, provider.id);
    assert.doesNotMatch((await call("codex_doctor")).content[0].text, /Cannot read/);
    assert.equal(sharedSessions.upsertBrief("demo", { goal: "repaired" }).goal, "repaired");
    assert.equal(externalProviders.setEnabled("local", true).enabled, true);
  });
});

test("Quick settings reject stale edits from another view of the same server and allow unrelated changes", async () => {
  await withToolFixture(async ({ call, store }) => {
    const initial = (await call("codex_ui_snapshot")).structuredContent;
    const expectedSettingsVersion = initial.health.store.settingsVersion;
    store.updateSettings({ preferredModel: "recent", preferredProvider: "openai", collaborationEnabled: true });
    const saved = store.getSettings();
    for (const [tool, args] of [
      ["codex_ui_set_model", { model: "stale" }],
      ["codex_ui_set_provider", { provider: "auto" }],
      ["codex_ui_set_collab_mode", { enabled: false }],
    ]) {
      const failed = await call(tool, { ...args, expectedSettingsVersion });
      assert.equal(failed.isError, true, tool);
      assert.match(failed.content[0].text, /Settings conflict/);
      assert.deepEqual(store.getSettings(), saved);
    }
    const result = await call("codex_ui_set_model", { fastModel: "other", expectedSettingsVersion });
    assert.equal(result.structuredContent.settings.fastModel, "other");
    assert.equal(result.structuredContent.settings.preferredModel, "recent");
  });
});

test("A slow diff cannot pair the latest settings with an older revision in a snapshot", async () => {
  await withToolFixture(async ({ call, store, server }) => {
    store.putTask({ taskId: "slow", status: "completed", createdAt: new Date().toISOString() });
    server.taskManager.getTaskDiff = async () => {
      store.updateSettings({ preferredModel: "new" });
      return null;
    };
    const result = (await call("codex_ui_snapshot", { taskId: "slow" })).structuredContent;
    assert.equal(result.settings.preferredModel, "new");
    assert.equal(result.health.store.settingsVersion, store.getHealth().settingsVersion);
  });
});

test("Doctor flags stale saved model IDs only with a successful matching Codex catalog", async () => {
  await withToolFixture({
    healthInspector: async () => ({ ok: true, auth: { configured: true, method: "codex-login" } }),
  }, async ({ call, store, externalProviders }) => {
    const stale = { preferredModel: "old/gpt-5.3-codex", fastModel: "old/fast" };
    store.updateSettings(stale);
    const doctor = async () => (await call("codex_doctor")).structuredContent;
    assert.equal((await doctor()).unlistedModels, undefined);
    assert.equal((await call("codex_ui_models")).structuredContent.ok, true);
    assert.deepEqual((await doctor()).unlistedModels, stale);
    const snap = (await call("codex_ui_snapshot")).structuredContent;
    assert.deepEqual(snap.health.unlistedModels, stale);
    assert.equal(snap.settings.preferredModel, stale.preferredModel);
    store.updateSettings({ preferredModel: "gpt-5.3-codex", quotaSaverMode: false });
    assert.equal((await doctor()).unlistedModels, undefined);
    externalProviders.upsert({ id: "old", baseUrl: "https://api.example.invalid/v1", defaultModel: "fast" });
    store.updateSettings({ quotaSaverMode: true });
    assert.equal((await doctor()).unlistedModels, undefined);
    store.updateSettings({ preferredProvider: "other", preferredModel: "unlisted" });
    assert.equal((await doctor()).unlistedModels, undefined);
  });
});

test("concurrent health reads share a probe and retry failed probes", async () => {
  let calls = 0;
  await withToolFixture({
    healthInspector: async () => {
      if (++calls === 1) throw new Error("temporary probe failure");
      return { ok: true };
    },
  }, async ({ call }) => {
    const pair = () => Promise.all([call("codex_doctor"), call("codex_ui_snapshot")]);
    assert.ok((await pair()).every((r) => r.isError));
    assert.ok((await pair()).every((r) => !r.isError));
    assert.equal(calls, 2);
    await call("codex_doctor", { refresh: true });
    assert.equal(calls, 3);
  });
});

test("CLI invocation sidecar, compact snapshot and gated transcript exports", async () => {
  await withToolFixture(async ({ call, server, store, dataDir }) => {
    await call("codex_set_collab_mode", { enabled: true });
    const secret = "sk-proj-" + "X".repeat(32);
    const run = await call("codex_dispatch", {
      cwd: dataDir, prompt: "Check this " + secret, files: ["main.js"], syncWaitMs: 10000,
    });
    const { taskId } = run.structuredContent.task;
    const record = JSON.parse(fs.readFileSync(path.join(store.getTaskDir(taskId), "invocation.json"), "utf8"));
    assert.equal(record.rawPrompt, "Check this [REDACTED]");
    assert.ok(record.assembledPrompt.includes(record.rawPrompt));
    assert.equal(store.getTask(taskId).assembledPrompt, undefined);
    const snap = (await call("codex_ui_snapshot", {})).structuredContent.selectedTask;
    assert.equal(snap.sourceTool, "codex_dispatch");
    assert.deepEqual(snap.invocationFiles, ["main.js"]);
    assert.equal(snap.hasInvocationTranscript, true);
    assert.equal(snap.rawPrompt, undefined);
    await call("codex_set_collab_mode", { enabled: false });
    const tool = "codex_ui_export_transcript";
    assert.equal((await call(tool, { action: "inspect" })).isError, true);
    const inspected = await call(tool, { action: "inspect", taskId });
    assert.deepEqual(inspected.structuredContent.transcript.invocation, record);
    const md = (await call(tool, { action: "export", query: "main.js", sourceTool: "codex_dispatch" })).structuredContent;
    assert.deepEqual(md.taskIds, [taskId]);
    assert.ok(md.content.includes(record.rawPrompt));
    assert.ok(!md.content.includes(secret));
    const json = await call(tool, { action: "export", format: "json", taskIds: [taskId], includeEvents: false, includeAssembledPrompt: false });
    const [item] = JSON.parse(json.structuredContent.content).transcripts;
    assert.equal(item.invocation.assembledPrompt, null);
    assert.deepEqual(item.events, []);
    assert.equal((await call(tool, { action: "save", taskId })).isError, true);
    assert.ok(!fs.existsSync(path.join(dataDir, "exports")));
    await server.handleMessage({ jsonrpc: "2.0", id: 99, method: "initialize", params: {
      protocolVersion: "2025-11-25", capabilities: { extensions: { "io.modelcontextprotocol/ui": {} } },
    } });
    const saved = (await call(tool, { action: "save", taskId, format: "json" })).structuredContent;
    assert.equal(saved.filePath, path.join(dataDir, "exports", saved.filename));
    const content = fs.readFileSync(saved.filePath, "utf8");
    assert.equal(saved.bytes, Buffer.byteLength(content));
    assert.ok(!content.includes(secret));
    assert.deepEqual(JSON.parse(content).transcripts[0].invocation, record);
  });
});

test("oversized JSON export stays parseable and reports omitted tasks", async () => {
  await withToolFixture(async ({ store, call }) => {
    const taskIds = ["small", "large"];
    for (const taskId of taskIds) store.putTask({ taskId, status: "completed", lastMessage: taskId === "small" ? "ok" : "x".repeat(530000) });
    const result = await call("codex_ui_export_transcript", { action: "export", format: "json", taskIds });
    const { content, truncated } = result.structuredContent;
    assert.equal(truncated, true);
    assert.ok(Buffer.byteLength(content) <= 512 * 1024);
    assert.equal(JSON.parse(content).count, 1);
  });
});

test("export enforces the 512 KiB budget on serialized structuredContent", async () => {
  await withToolFixture(async ({ store, call }) => {
    store.putTask({ taskId: "plain_ok", status: "completed", lastMessage: "a".repeat(250000) });
    store.putTask({ taskId: "escaped_heavy", status: "completed", lastMessage: "\"\n".repeat(80000) });
    const result = await call("codex_ui_export_transcript", {
      action: "export", format: "markdown", taskIds: ["plain_ok", "escaped_heavy"],
    });
    const sc = result.structuredContent;
    assert.equal(sc.truncated, true);
    assert.equal(sc.count, 1);
    assert.deepEqual(sc.taskIds, ["plain_ok"]);
    assert.ok(Buffer.byteLength(JSON.stringify(sc)) <= 512 * 1024);
    const hugeId = "x".repeat(300);
    const rejected = await Promise.all([{ action: "export", taskId: hugeId }, { action: "export", taskIds: [hugeId] }].map(args => call("codex_ui_export_transcript", args)));
    assert.ok(rejected.every(r => r.isError === true && r.structuredContent === undefined && Buffer.byteLength(JSON.stringify(r)) < 1024));
  });
});

test("inspect enforces the 512 KiB budget and export reports only genuinely missing task IDs", async () => {
  await withToolFixture(async ({ call, server, store }) => {
    store.putTask({ taskId: "big_last", status: "completed", promptSummary: "big", lastMessage: "x".repeat(540000) });
    const bigDir = store.getTaskDir("big_last");
    fs.mkdirSync(bigDir, { recursive: true });
    fs.writeFileSync(
      path.join(bigDir, "events.jsonl"),
      Array.from({ length: 100 }, () => JSON.stringify({ kind: "message", text: "e".repeat(4000) })).join("\n") + "\n"
    );
    const inspected = await call("codex_ui_export_transcript", { action: "inspect", taskId: "big_last" });
    const inspectedContent = inspected.structuredContent;
    assert.equal(inspectedContent.action, "inspect");
    assert.equal(inspectedContent.truncated, true);
    assert.equal(inspectedContent.transcript.eventsTruncated, true);
    assert.ok(Buffer.byteLength(JSON.stringify(inspectedContent)) <= 512 * 1024);
    assert.ok(inspectedContent.transcript.output.lastMessage.length < 540000);
    assert.ok(inspectedContent.transcript.output.lastMessage.includes("[truncated]"));

    store.putTask({ taskId: "big_assembled", status: "completed", promptSummary: "assembled", lastMessage: "ok" });
    writeTaskInvocation(store.getTaskDir("big_assembled"), buildInvocationRecord({
      sourceTool: "codex_dispatch",
      rawPrompt: "\0".repeat(60000),
      assembledPrompt: "\0".repeat(60000),
    }), store.dataDir);
    const assembled = await call("codex_ui_export_transcript", { action: "inspect", taskId: "big_assembled" });
    assert.equal(assembled.structuredContent.truncated, true);
    assert.equal(assembled.structuredContent.transcript.invocation.assembledPromptTruncated, true);
    assert.ok(Buffer.byteLength(JSON.stringify(assembled.structuredContent)) <= 512 * 1024);

    store.putTask({ taskId: "t_first", status: "completed", lastMessage: "first" });
    store.putTask({ taskId: "t_second", status: "completed", lastMessage: "second" });
    const limited = await call("codex_ui_export_transcript", {
      action: "export", format: "json", taskIds: ["t_first", "t_second", "t_missing"], limit: 1,
    });
    assert.equal(limited.structuredContent.truncated, true);
    assert.deepEqual(limited.structuredContent.missingTaskIds, ["t_missing"]);
    assert.deepEqual(limited.structuredContent.taskIds, ["t_first"]);
    assert.equal(limited.structuredContent.count, 1);

    const sized = await call("codex_ui_export_transcript", {
      action: "export", format: "json", taskIds: ["big_last", "t_missing"],
    });
    assert.equal(sized.structuredContent.truncated, true);
    assert.deepEqual(sized.structuredContent.missingTaskIds, ["t_missing"]);
    assert.equal(sized.structuredContent.count, 0);

    await server.handleMessage({ jsonrpc: "2.0", id: 777, method: "initialize", params: {
      protocolVersion: "2025-11-25", capabilities: { extensions: { "io.modelcontextprotocol/ui": {} } },
    } });
    const saved = await call("codex_ui_export_transcript", {
      action: "save", format: "json", taskIds: ["t_first", "t_second", "t_missing"], limit: 1,
    });
    assert.equal(saved.isError, undefined);
    assert.equal(saved.structuredContent.truncated, true);
    assert.deepEqual(saved.structuredContent.missingTaskIds, ["t_missing"]);
    assert.deepEqual(saved.structuredContent.taskIds, ["t_first"]);
  });
});

test("inspect trims 800 reviewResult findings to stay within the 512 KiB structuredContent budget", async () => {
  await withToolFixture(async ({ call, store }) => {
    const findings = Array.from({ length: 800 }, (_, index) => ({
      severity: "high",
      file: `src/file-${index}.js`,
      line: index + 1,
      title: `Finding ${index}`,
      detail: "d".repeat(700),
      suggestion: "s".repeat(200),
    }));
    store.putTask({
      taskId: "review_800",
      status: "completed",
      role: "reviewer",
      kind: "review",
      lastMessage: "done",
      reviewResult: { verdict: "request_changes", summary: "many findings", findings },
    });
    const result = await call("codex_ui_export_transcript", { action: "inspect", taskId: "review_800" });
    const inspected = result.structuredContent;
    assert.equal(inspected.action, "inspect");
    assert.equal(inspected.truncated, true);
    assert.ok(Buffer.byteLength(JSON.stringify(inspected)) <= 512 * 1024);
    assert.equal(inspected.transcript.output.reviewResult.findingsTruncated, true);
    assert.equal(inspected.transcript.output.reviewResult.totalFindings, 800);
    assert.deepEqual(inspected.transcript.output.reviewResult.findings, []);
  });
});

test("inspect preserves benign identifiers while redacting short and compound secret assignments", async () => {
  await withToolFixture(async ({ call, store }) => {
    store.putTask({
      taskId: "task-1234567890123456",
      title: "risk-assessment-report mask-configuration-file",
      status: "completed",
      promptSummary: "DB_PASSWORD=abc123 AWS_SECRET_ACCESS_KEY=abcdefghijklmnop",
      invocationFiles: ["mask-configuration-file"],
    });
    const result = await call("codex_ui_export_transcript", { action: "inspect", taskId: "task-1234567890123456" });
    const transcript = result.structuredContent.transcript;
    const serialized = JSON.stringify(transcript);
    assert.equal(transcript.taskId, "task-1234567890123456");
    assert.equal(transcript.title, "risk-assessment-report mask-configuration-file");
    assert.deepEqual(transcript.invocation.files, ["mask-configuration-file"]);
    assert.ok(transcript.invocation.rawPrompt.includes("DB_PASSWORD=[REDACTED]"));
    assert.ok(transcript.invocation.rawPrompt.includes("AWS_SECRET_ACCESS_KEY=[REDACTED]"));
    assert.ok(!serialized.includes("abc123"));
    assert.ok(!serialized.includes("abcdefghijklmnop"));
  });
});

test("fitInspectTranscript safely falls back for cyclic, deeply nested and BigInt transcripts", () => {
  const cyclic = { taskId: "cyclic", status: "completed", sourceTool: "codex_dispatch", usage: {} };
  cyclic.usage.self = cyclic;
  const deep = { taskId: "deep", status: "completed", sourceTool: "codex_dispatch", extra: {} };
  let cursor = deep.extra;
  for (let i = 0; i < 20000; i++) {
    cursor.next = {};
    cursor = cursor.next;
  }
  cursor.leaf = "x".repeat(600000);
  const bigint = { taskId: "bigint", status: "completed", sourceTool: "codex_dispatch", usage: { tokenCount: 42n } };
  for (const input of [cyclic, deep, bigint]) {
    const fitted = fitInspectTranscript("inspect", input);
    const encoded = JSON.stringify({ action: "inspect", transcript: fitted.transcript, truncated: fitted.truncated });
    assert.equal(fitted.truncated, true, input.taskId);
    assert.equal(fitted.transcript.taskId, input.taskId, input.taskId);
    assert.ok(Buffer.byteLength(encoded) <= 512 * 1024, input.taskId);
  }
});

test("fitInspectTranscript preserves full production taskId and title for cyclic oversized transcripts", () => {
  const taskId = "cdx_20261216000000_abcdef";
  const title = "Production-length task title for cyclic inspect fallback";
  const input = {
    taskId, title, status: "completed", sourceTool: "codex_dispatch",
    createdAt: "2026-12-16T00:00:00.000Z", role: "implementer", model: "gpt-5.3-codex",
    cwd: "/workspace", sessionKey: "session-key", codexThreadId: "thread_123",
    parentTaskId: "cdx_20261215000000_parent",
    output: { lastMessage: "x".repeat(600000), error: null, reviewResult: null },
    events: [], usage: {},
  };
  input.usage.self = input;
  const fitted = fitInspectTranscript("inspect", input);
  assert.equal(fitted.truncated, true);
  assert.equal(fitted.transcript.taskId, taskId);
  assert.equal(fitted.transcript.title, title);
  assert.equal(fitted.transcript.codexThreadId, "thread_123");
  assert.equal(fitted.transcript.parentTaskId, "cdx_20261215000000_parent");
  const encoded = JSON.stringify({ action: "inspect", transcript: fitted.transcript, truncated: fitted.truncated });
  assert.ok(Buffer.byteLength(encoded) <= 512 * 1024);
});

test("fitInspectTranscript keeps pristine metadata and output.error in minimal fallback", () => {
  const taskId = "cdx_20261216000000_meta";
  const title = "T".repeat(300);
  const cwd = "/" + "c".repeat(600);
  const provider = "P".repeat(250);
  const outputError = "E".repeat(400);
  const makeInput = () => {
    const input = {
      taskId, title, status: "failed-with-details", phase: "phase-long-running-name",
      sourceTool: "codex_dispatch", role: "implementer-with-context", model: "gpt-5.3-codex-extended",
      provider, sandbox: "workspace-write-sandbox", reasoningEffort: "extra-high-reasoning", cwd,
      sessionKey: "session-key-1234567890", codexThreadId: "thread_metadata_extended",
      parentTaskId: "cdx_20261215000000_parent", createdAt: "2026-12-16T00:00:00.000Z",
      startedAt: "2026-12-16T00:00:01.000Z", completedAt: "2026-12-16T00:00:02.000Z", durationMs: 1234,
      output: { lastMessage: "x".repeat(600000), error: outputError, reviewResult: null },
      events: [], usage: {},
    };
    input.usage.self = input;
    return input;
  };
  const input = makeInput();
  const fitted = fitInspectTranscript("inspect", input);
  assert.equal(fitted.truncated, true);
  assert.equal(fitted.transcript.taskId, taskId);
  assert.equal(fitted.transcript.title, title);
  assert.equal(fitted.transcript.status, "failed-with-details");
  assert.equal(fitted.transcript.phase, "phase-long-running-name");
  assert.equal(fitted.transcript.role, "implementer-with-context");
  assert.equal(fitted.transcript.model, "gpt-5.3-codex-extended");
  assert.equal(fitted.transcript.provider, provider);
  assert.equal(fitted.transcript.sandbox, "workspace-write-sandbox");
  assert.equal(fitted.transcript.reasoningEffort, "extra-high-reasoning");
  assert.equal(fitted.transcript.cwd, cwd);
  assert.equal(fitted.transcript.sessionKey, "session-key-1234567890");
  assert.equal(fitted.transcript.codexThreadId, "thread_metadata_extended");
  assert.equal(fitted.transcript.parentTaskId, "cdx_20261215000000_parent");
  assert.equal(fitted.transcript.startedAt, "2026-12-16T00:00:01.000Z");
  assert.equal(fitted.transcript.completedAt, "2026-12-16T00:00:02.000Z");
  assert.equal(fitted.transcript.durationMs, 1234);
  assert.equal(fitted.transcript.output.error, outputError);

  const tight = fitInspectTranscript("inspect", makeInput(), 2048);
  const encoded = JSON.stringify({ action: "inspect", transcript: tight.transcript, truncated: tight.truncated });
  assert.ok(Buffer.byteLength(encoded) <= 2048);
  assert.equal(tight.transcript.taskId, taskId);
});

test("save with zero matching tasks returns an error without writing an export file", async () => {
  await withToolFixture(async ({ call, server, store, dataDir }) => {
    store.putTask({ taskId: "existing", status: "completed", lastMessage: "ok" });
    await server.handleMessage({ jsonrpc: "2.0", id: 900, method: "initialize", params: {
      protocolVersion: "2025-11-25", capabilities: { extensions: { "io.modelcontextprotocol/ui": {} } },
    } });
    const exportsDir = path.join(dataDir, "exports");
    const missing = await call("codex_ui_export_transcript", {
      action: "save", taskIds: ["missing_one", "missing_two"],
    });
    assert.equal(missing.isError, true);
    assert.match(missing.content[0].text, /No matching tasks to save/);
    assert.match(missing.content[0].text, /missing_one/);
    assert.match(missing.content[0].text, /missing_two/);
    const noMatch = await call("codex_ui_export_transcript", { action: "save", query: "does-not-match-anything" });
    assert.equal(noMatch.isError, true);
    assert.match(noMatch.content[0].text, /No matching tasks to save/);
    assert.equal(fs.existsSync(exportsDir), false);
  });
});

test("save accepts transcripts larger than 2 MiB within the 16 MiB cap", async () => {
  await withToolFixture(async ({ call, server, store, dataDir }) => {
    await server.handleMessage({ jsonrpc: "2.0", id: 901, method: "initialize", params: {
      protocolVersion: "2025-11-25", capabilities: { extensions: { "io.modelcontextprotocol/ui": {} } },
    } });
    store.putTask({
      taskId: "large_ok",
      status: "completed",
      lastMessage: "a".repeat(Math.ceil(2.5 * 1024 * 1024)),
    });
    const saved = await call("codex_ui_export_transcript", {
      action: "save", taskId: "large_ok", format: "markdown", includeEvents: false,
    });
    assert.equal(saved.isError, undefined);
    const sc = saved.structuredContent;
    assert.equal(sc.filePath, path.join(dataDir, "exports", sc.filename));
    assert.equal(sc.bytes, Buffer.byteLength(fs.readFileSync(sc.filePath, "utf8")));
    assert.ok(sc.bytes > 2 * 1024 * 1024);
  });
});

test("save over 16 MiB returns structured EXPORT_TOO_LARGE and writes no export file", async () => {
  await withToolFixture(async ({ call, server, store, dataDir }) => {
    await server.handleMessage({ jsonrpc: "2.0", id: 902, method: "initialize", params: {
      protocolVersion: "2025-11-25", capabilities: { extensions: { "io.modelcontextprotocol/ui": {} } },
    } });
    store.putTask({
      taskId: "over_cap",
      status: "completed",
      lastMessage: "b".repeat(16 * 1024 * 1024 + 1024),
    });
    const result = await call("codex_ui_export_transcript", {
      action: "save", taskIds: ["over_cap", "missing_id"], format: "markdown",
    });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Export exceeds 16 MiB\. Select fewer tasks or omit events\./);
    assert.equal(result.structuredContent.code, "EXPORT_TOO_LARGE");
    assert.equal(result.structuredContent.action, "save");
    assert.equal(result.structuredContent.format, "markdown");
    assert.equal(result.structuredContent.maxBytes, 16 * 1024 * 1024);
    assert.equal(result.structuredContent.includeEvents, true);
    assert.deepEqual(result.structuredContent.missingTaskIds, ["missing_id"]);
    assert.equal(fs.existsSync(path.join(dataDir, "exports")), false);
  });
});

test("invocation write failure leaves compact metadata available", () => {
  const manager = Object.create(TaskManager.prototype);
  manager.store = { getTaskDir() { throw new Error("ENOSPC"); } };
  const task = { taskId: "failed_sidecar" };
  manager._captureInvocation(task, { files: [" main.js "] }, "codex_dispatch", "prompt");
  assert.equal(task.hasInvocationTranscript, false);
  assert.deepEqual(task.invocationFiles, ["main.js"]);
});

test("isAppOnlyTool / isExposeAllEnabled helpers", () => {
  assert.equal(isAppOnlyTool({ _meta: { ui: { visibility: ["app"] } } }), true);
  assert.equal(isAppOnlyTool({ _meta: { ui: { visibility: ["app", "model"] } } }), false);
  assert.equal(isAppOnlyTool({ _meta: { ui: { visibility: ["model"] } } }), false);
  assert.equal(isAppOnlyTool({}), false);
  assert.equal(isAppOnlyTool(null), false);
  for (const v of ["1", "true", " YES "]) assert.equal(isExposeAllEnabled({ CODEX_CONDUCTOR_EXPOSE_ALL_TOOLS: v }), true);
  for (const v of [undefined, "", "0", "no"]) assert.equal(isExposeAllEnabled({ CODEX_CONDUCTOR_EXPOSE_ALL_TOOLS: v }), false);
  const sample = [{ name: "a" }, { name: "b", _meta: { ui: { visibility: ["app"] } } }];
  assert.equal(filterToolsForClient(sample, { supportsUi: false }).length, 1);
  assert.equal(filterToolsForClient(sample, { supportsUi: true }).length, 2);
  assert.equal(filterToolsForClient(sample, { exposeAll: true }).length, 2);
});

test("codex_doctor honors explicit auth.configured=false over global login flags", async () => {
  await withToolFixture(
    {
      healthInspector: async () => ({
        ok: true,
        version: "codex-cli mock",
        binary: { ok: true, executable: "/usr/bin/codex", source: "PATH", needsShellFallback: false },
        auth: {
          configured: false,
          method: "missing-env:CUSTOM_API_KEY",
          cliLoggedIn: true,
          hasOpenAiApiKey: true,
        },
        git: { available: true, version: "git 2.x" },
        capabilities: { exec: true, appServer: true },
        warnings: ['Provider "custom" requires environment variable "CUSTOM_API_KEY", but it is not set.'],
      }),
    },
    async ({ call }) => {
      const doctor = await call("codex_doctor", {});
      assert.match(doctor.content[0].text, /Auth: Not configured/);
      assert.doesNotMatch(doctor.content[0].text, /Auth: Configured/);
      assert.match(doctor.content[0].text, /CUSTOM_API_KEY/);
    }
  );
});

test("tools/list filters app-only tools by client capability", async () => {
  const uiInit = { protocolVersion: "2025-11-25", capabilities: { extensions: { "io.modelcontextprotocol/ui": {} } } };
  const plainInit = { protocolVersion: "2025-11-25", capabilities: {} };
  // UI client -> 36
  await withToolFixture(async ({ server }) => {
    await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: uiInit });
    const { result } = await server.handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    assert.equal(result.tools.length, 36);
  });
  // Non-UI client -> 19, filtered set == app-only set
  await withToolFixture(async ({ server }) => {
    await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: { extensions: { "io.modelcontextprotocol/ui": {} } } } });
    const all = (await server.handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" })).result.tools;
    await server.handleMessage({ jsonrpc: "2.0", id: 3, method: "initialize", params: plainInit });
    const listed = (await server.handleMessage({ jsonrpc: "2.0", id: 4, method: "tools/list" })).result.tools;
    assert.equal(listed.length, 19);
    assert.ok(listed.every((t) => !isAppOnlyTool(t)));
    const listedNames = new Set(listed.map((t) => t.name));
    const hidden = all.filter((t) => !listedNames.has(t.name)).map((t) => t.name).sort();
    assert.deepEqual(hidden, all.filter(isAppOnlyTool).map((t) => t.name).sort());
    assert.equal(hidden.length, 17);
    assert.ok(hidden.includes("codex_ui_export_transcript"));
    // tools/call is not filtered
    const call = await server.handleMessage({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "codex_ui_snapshot", arguments: {} } });
    assert.ok(!(call.error && /Unknown tool/.test(call.error.message)));
  });
  // Non-UI + exposeAll env -> 36
  await withToolFixture({ env: { CODEX_CONDUCTOR_EXPOSE_ALL_TOOLS: "1" } }, async ({ server }) => {
    await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: plainInit });
    const { result } = await server.handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    assert.equal(result.tools.length, 36);
  });
  // No initialize -> treated as non-UI -> 19
  await withToolFixture({ env: {} }, async ({ server }) => {
    const { result } = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    assert.equal(result.tools.length, 19);
  });
});

test("DSH current MCP protocol request negotiates the supported fallback and core tool list", async () => {
  await withToolFixture(async ({ server }) => {
    const init = await server.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2026-07-28", capabilities: {} },
    });
    assert.equal(init.result.protocolVersion, "2025-03-26");
    const tools = (await server.handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" })).result.tools;
    assert.equal(tools.length, 19);
    assert.ok(tools.some((tool) => tool.name === "codex_dispatch"));
    assert.ok(tools.some((tool) => tool.name === "codex_set_collab_mode"));
    assert.ok(tools.every((tool) => !isAppOnlyTool(tool)));
  });
});

test("tools/list preserves invariants (36 tools, 211 params, exact openWorld/destructive sets, TDQS sections) and matches readable tool-schema snapshot", async () => {
  await withToolFixture(async ({ server }) => {
    await server.handleMessage({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: { extensions: { "io.modelcontextprotocol/ui": {} } } } });
    const { result: { tools } } = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const structuredTargets = new Set([
      "codex_cancel", "codex_fork", "codex_list_models", "codex_sync_context", "codex_list_tasks",
      "codex_open_status", "codex_review", "codex_rework", "codex_ui_dsh_setup", "codex_ui_providers", "codex_ui_rework",
      "codex_ui_session", "codex_ui_set_provider", "codex_wait",
    ]);
    const expectedOpenWorld = [
      "codex_ask", "codex_dispatch", "codex_fork", "codex_list_models", "codex_resume",
      "codex_review", "codex_rework", "codex_ui_check_updates", "codex_ui_dsh_setup", "codex_ui_models", "codex_ui_providers", "codex_ui_quota", "codex_ui_rework",
    ];
    const expectedDestructive = [
      "codex_cancel", "codex_dispatch", "codex_fork", "codex_manage_threads", "codex_resume",
      "codex_rework", "codex_sync_context", "codex_ui_cancel_task", "codex_ui_clear_finished",
      "codex_ui_clear_telemetry", "codex_ui_dsh_setup", "codex_ui_providers", "codex_ui_rework", "codex_ui_session", "codex_ui_threads",
    ];

    assert.equal(tools.length, 36);
    assert.equal(tools.flatMap((tool) => Object.keys(tool.inputSchema.properties)).length, 211);
    assert.deepEqual(tools.filter((tool) => tool.annotations.openWorldHint).map((t) => t.name).sort(), expectedOpenWorld);
    assert.deepEqual(tools.filter((tool) => tool.annotations.destructiveHint).map((t) => t.name).sort(), expectedDestructive);
    assert.equal(tools.filter((tool) => tool.annotations.title).length, 36);

    /** @type {Record<string, Record<string, any>>} */
    const actualSnapshot = {};
    for (const tool of [...tools].sort((a, b) => a.name.localeCompare(b.name))) {
      assert.ok(!Object.hasOwn(tool, "outputSchema"), tool.name);
      assert.ok(typeof tool.title === "string" && tool.title.trim().length > 0, `${tool.name} missing title`);
      assert.equal(tool.annotations.title, tool.title, `${tool.name} annotation title mismatch`);
      for (const flag of ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"]) {
        assert.equal(typeof tool.annotations[flag], "boolean", `${tool.name}.${flag} must be boolean`);
      }
      const reqSet = new Set(Array.isArray(tool.inputSchema.required) ? tool.inputSchema.required : []);
      /** @type {Record<string, any>} */
      const projected = {};
      for (const param of Object.keys(tool.inputSchema.properties || {}).sort()) {
        const schema = tool.inputSchema.properties[param];
        assert.ok(typeof schema.description === "string" && schema.description.trim().length > 0, `${tool.name}.${param} missing description`);
        /** @type {Record<string, any>} */
        const entry = { type: schema.type || "any" };
        if (Array.isArray(schema.enum)) entry.enum = schema.enum.slice();
        entry.required = reqSet.has(param);
        projected[param] = entry;
      }
      actualSnapshot[tool.name] = projected;

      if (!structuredTargets.has(tool.name)) continue;
      for (const section of ["Collaboration Mode", "structuredContent", "\nBehavior:", "\nParameters:", "\nReturns:"]) {
        assert.ok(tool.description.includes(section), `${tool.name} missing ${section}`);
      }
    }

    const fixturePath = path.resolve(__dirname, "fixtures", "tool-schema-snapshot.json");
    const expectedSnapshot = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
    assert.deepEqual(actualSnapshot, expectedSnapshot, "tool-schema-snapshot.json is out of date; run `npm run tools:snapshot` if intentional");
  });
});

test("MCP server supports codex_rework, codex_ui_rework, serviceTier validation/degradation, and silent update check", async () => {
  let fetchCalls = 0;
  await withToolFixture({
    autoCheckUpdates: true,
    env: {},
    updateFetchFn: async () => {
      fetchCalls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          tag_name: "v9.9.0",
          html_url: "https://github.com/xiangsi-max/antigravity-codex-conductor/releases/tag/v9.9.0",
          name: "v9.9.0",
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
    assert.equal(doctor.structuredContent.updateCheck.latestVersion, "9.9.0");
    assert.ok(doctor.content[0].text.includes(`v${PKG_VERSION} -> v9.9.0`));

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
    assert.equal(rw1.structuredContent.task.sourceTool, "codex_rework");
    assert.equal(rw1.structuredContent.task.reworkRound, 1);
    assert.equal(rw1.structuredContent.task.reworkRootTaskId, "t_done");
    assert.equal(rw1.structuredContent.task.serviceTier, "priority");
    assert.ok(workerArgs.at(-1).includes('service_tier="priority"'));
    assert.equal(rw1.structuredContent.task.reworkHistory.length, 1);
    const rw1Invocation = JSON.parse(
      fs.readFileSync(path.join(store.getTaskDir(rw1.structuredContent.task.taskId), "invocation.json"), "utf8")
    );
    assert.ok(rw1Invocation.rawPrompt.includes("Null deref"));
    assert.equal(rw1Invocation.feedback, rw1Invocation.rawPrompt);
    assert.equal(rw1Invocation.args.reviewTaskId, "t_rev");
    assert.equal(rw1Invocation.args.findings[0].title, "Null deref");

    // Rework round 2 via app-only codex_ui_rework
    const rw2 = await call("codex_ui_rework", { taskId: rw1.structuredContent.task.taskId, feedback: "Add regression test" });
    assert.equal(rw2.isError, undefined);
    assert.equal(rw2.content[0].text, "rework_dispatched");
    assert.equal(rw2.structuredContent.selectedTask.sourceTool, "codex_ui_rework");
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

test("codex_ui_update_settings controls periodic checks and codex_ui_check_updates forces a refresh", async () => {
  let fetchCalls = 0;
  await withToolFixture({
    env: {},
    updateFetchFn: async () => {
      fetchCalls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          tag_name: "v9.8.7",
          html_url: "https://github.com/xiangsi-max/antigravity-codex-conductor/releases/tag/v9.8.7",
          name: "v9.8.7",
          published_at: "2026-12-15T00:00:00Z",
        }),
      };
    },
  }, async ({ call, server }) => {
    assert.equal(server.store.getSettings().updateCheckIntervalHours, 6);

    const disabled = await call("codex_ui_update_settings", { updateCheckIntervalHours: 0 });
    assert.equal(disabled.isError, undefined);
    assert.equal(disabled.structuredContent.settings.updateCheckIntervalHours, 0);
    assert.equal(disabled.structuredContent.updateCheck.intervalHours, 0);
    assert.equal(disabled.structuredContent.updateCheck.autoCheckEnabled, false);
    assert.equal(server.updateChecker.getCacheTtlMs(), Infinity);
    assert.equal(fetchCalls, 0);

    assert.equal(server.updateChecker.startAutoRefresh(), null);
    assert.equal(server.updateChecker.autoRefreshTimer, null);
    assert.equal(fetchCalls, 0);

    const manual = await call("codex_ui_check_updates", { force: true });
    assert.equal(manual.isError, undefined);
    assert.equal(manual.content[0].text, "update_checked");
    assert.equal(manual.structuredContent.updateCheck.latestVersion, "9.8.7");
    assert.equal(manual.structuredContent.updateCheck.updateAvailable, true);
    assert.equal(manual.structuredContent.updateCheck.fromCache, false);
    assert.equal(manual.structuredContent.settings.updateCheckIntervalHours, 0);
    assert.equal(fetchCalls, 1);

    const manualDefaultForce = await call("codex_ui_check_updates", {});
    assert.equal(manualDefaultForce.structuredContent.updateCheck.latestVersion, "9.8.7");
    assert.equal(fetchCalls, 2);

    const enabled = await call("codex_ui_update_settings", { updateCheckIntervalHours: 2 });
    assert.equal(enabled.isError, undefined);
    assert.equal(enabled.structuredContent.settings.updateCheckIntervalHours, 2);
    assert.equal(enabled.structuredContent.updateCheck.intervalHours, 2);
    assert.equal(enabled.structuredContent.updateCheck.autoCheckEnabled, true);
    assert.equal(server.updateChecker.getCacheTtlMs(), 2 * 60 * 60 * 1000);
    assert.ok(server.updateChecker.autoRefreshTimer);
    assert.equal(fetchCalls, 2);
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

test("both open tools honor an explicit snapshot diff, including when it is unavailable", async () => {
  await withToolFixture(async ({ call, store, dataDir }) => {
    const taskId = "has_snapshot";
    store.commitTask({ taskId, status: "completed", cwd: dataDir });
    for (const tool of ["codex_open_status", "codex_open_console"]) {
      const diff = (await call(tool, { taskId, diffSource: "snapshot" })).structuredContent.selectedDiff;
      assert.equal(diff.source, "snapshot");
      assert.equal(diff.available, false);
    }
    store.writeDiffSnapshot(taskId, { available: true, complete: true, patch: "saved diff" });
    for (const tool of ["codex_open_status", "codex_open_console"]) {
      const diff = (await call(tool, { taskId, diffSource: "snapshot" })).structuredContent.selectedDiff;
      assert.equal(diff.source, "snapshot");
      assert.equal(diff.patch, "saved diff");
    }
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
  await withToolFixture(async ({ call, server, store, dataDir, workerArgs }) => {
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

    // 3 active scheduler slots -> 4th non-locking review succeeds (unified maxConcurrent=4)
    const scheduler = server.taskManager.scheduler;
    for (const id of ["run_1", "run_2", "run_3"]) scheduler._activeSlots.add(id);
    const allowedAt3 = await call("codex_review", { mode: "uncommitted", cwd: dataDir, syncWaitMs: 10000 });
    assert.equal(allowedAt3.isError, undefined);
    assert.equal(allowedAt3.structuredContent.task.status, "completed");
    assert.ok(workerArgs.at(-1).includes("--uncommitted"));

    // 4 active scheduler slots -> immediate non-locking review and unlocked fork both reject BEFORE creating a task record
    scheduler._activeSlots.add("run_4");
    const countBefore4 = Object.keys(store.tasks).length;
    const rejectedAt4 = await call("codex_review", { mode: "uncommitted", cwd: dataDir, syncWaitMs: 1000 });
    assert.equal(rejectedAt4.isError, true);
    assert.match(rejectedAt4.content[0].text, /Max concurrent/);
    assert.equal(Object.keys(store.tasks).length, countBefore4);

    const lockingForkFail = await call("codex_fork", { threadId: "explicit", cwd: dataDir, prompt: "Locking fork" });
    assert.equal(lockingForkFail.isError, true);
    assert.match(lockingForkFail.content[0].text, /Max concurrent/);
    assert.equal(Object.keys(store.tasks).length, countBefore4);
    for (const id of ["run_1", "run_2", "run_3", "run_4"]) scheduler._activeSlots.delete(id);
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
    assert.equal(init.result.serverInfo.version, PKG_VERSION);
    assert.equal(server.getClientState().supportsUi, true);

    const list = await server.handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const { tools } = list.result;
    const expectedNames = [
      "codex_doctor", "codex_ask", "codex_dispatch", "codex_wait", "codex_resume", "codex_fork",
      "codex_review", "codex_rework", "codex_status", "codex_list_tasks", "codex_cancel", "codex_set_provider",
      "codex_set_collab_mode", "codex_list_models", "codex_manage_threads", "codex_set_model",
      "codex_sync_context", "codex_open_status", "codex_open_console", "codex_ui_snapshot",
      "codex_ui_cancel_task", "codex_ui_clear_finished", "codex_ui_set_provider", "codex_ui_set_collab_mode",
      "codex_ui_update_settings", "codex_ui_check_updates", "codex_ui_clear_telemetry", "codex_ui_quota", "codex_ui_models",
      "codex_ui_providers", "codex_ui_threads", "codex_ui_set_model", "codex_ui_rework", "codex_ui_session", "codex_ui_dsh_setup", "codex_ui_export_transcript",
    ];
    const networked = new Set([
      "codex_ask", "codex_dispatch", "codex_resume", "codex_fork", "codex_review", "codex_rework",
      "codex_list_models", "codex_ui_check_updates", "codex_ui_dsh_setup", "codex_ui_models", "codex_ui_quota", "codex_ui_providers", "codex_ui_rework",
    ]);
    const destructive = new Set([
      "codex_dispatch", "codex_resume", "codex_fork", "codex_rework", "codex_cancel", "codex_manage_threads",
      "codex_sync_context", "codex_ui_cancel_task", "codex_ui_clear_finished", "codex_ui_clear_telemetry",
      "codex_ui_dsh_setup", "codex_ui_providers", "codex_ui_threads", "codex_ui_rework", "codex_ui_session",
    ]);
    const readOnly = new Set([
      "codex_doctor", "codex_ask", "codex_wait", "codex_review", "codex_status", "codex_list_tasks",
      "codex_list_models", "codex_open_status", "codex_open_console", "codex_ui_snapshot",
      "codex_ui_check_updates", "codex_ui_quota", "codex_ui_models",
    ]);
    const nonIdempotent = new Set([
      "codex_ui_export_transcript",
      "codex_ask", "codex_dispatch", "codex_resume", "codex_fork", "codex_review", "codex_rework",
      "codex_manage_threads", "codex_sync_context", "codex_ui_dsh_setup", "codex_ui_providers", "codex_ui_threads",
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
    assert.equal(parameterCount, 211);
    const properties = (name) => tools.find((tool) => tool.name === name).inputSchema.properties;
    for (const name of ["codex_ask", "codex_dispatch", "codex_resume", "codex_fork", "codex_review", "codex_rework"]) {
      assert.equal(properties(name).reasoningEffort.type, "string", name);
      assert.equal(properties(name).reasoningEffort.enum, undefined, `${name}.reasoningEffort should accept model-advertised levels`);
      assert.equal(properties(name).serviceTier.type, "string", name);
    }
    assert.equal(properties("codex_set_model").reasoningEffort.type, "string");
    assert.equal(properties("codex_set_model").reasoningEffort.enum, undefined);
    assert.equal(properties("codex_ui_set_model").reasoningEffort.type, "string");
    assert.equal(properties("codex_ui_set_model").reasoningEffort.enum, undefined);
    assert.equal(properties("codex_ui_update_settings").preferredReasoningEffort.type, "string");
    assert.equal(properties("codex_ui_update_settings").preferredReasoningEffort.enum, undefined);
    assert.equal(properties("codex_ui_update_settings").updateCheckIntervalHours.type, "integer");
    assert.equal(properties("codex_ui_update_settings").updateCheckIntervalHours.minimum, 0);
    assert.equal(properties("codex_ui_update_settings").updateCheckIntervalHours.maximum, 168);
    assert.equal(properties("codex_ui_check_updates").force.type, "boolean");
    assert.equal(isOpenWorldHintEnabled({}), true);
    for (const value of ["0", "false", "no", " NO ", " False "]) {
      assert.equal(isOpenWorldHintEnabled({ CODEX_OPEN_WORLD_HINT: value }), false);
    }
    for (const value of ["1", "", "other"]) {
      assert.equal(isOpenWorldHintEnabled({ CODEX_OPEN_WORLD_HINT: value }), true);
    }
    const localServer = createConductorServer({ dataDir: tmpDir, openWorldHint: false, autoCheckUpdates: false });
    try {
      await localServer.handleMessage({ jsonrpc: "2.0", id: 3, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: { extensions: { "io.modelcontextprotocol/ui": {} } } } });
      const localList = await localServer.handleMessage({ jsonrpc: "2.0", id: 4, method: "tools/list" });
      assert.equal(localList.result.tools.length, 36);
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
    assert.equal(openedStatus.result.structuredContent.version, PKG_VERSION);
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

test("stdio keeps the reply framing of each large UTF-8 request on a mixed stream", (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-stdio-mixed-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const ping = (id) => JSON.stringify({
    jsonrpc: "2.0", id, method: "ping", params: { text: "任务🚀".repeat(120000) },
  });
  const frame = (id, typeFirst) => {
    const body = " \n" + ping(id);
    const type = typeFirst ? "Content-Type: application/json\r\n" : "";
    return type + "Content-Length: " + Buffer.byteLength(body) + "\r\n\r\n" + body;
  };
  const input = frame("帧一", false) + ping("行一") + "\n" + frame("帧二", true) + ping("行二") + "\r\n";
  const out = execFileSync(process.execPath, [SERVER_PATH, "--data-dir=" + dataDir], {
    env: { ...process.env, CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK: "1" },
    input, encoding: "utf8", timeout: 15000, windowsHide: true,
  });
  const reply = (id) => JSON.stringify({ jsonrpc: "2.0", id, result: {} });
  for (const id of ["帧一", "帧二"]) {
    assert.ok(out.includes("Content-Length: " + Buffer.byteLength(reply(id)) + "\r\n\r\n" + reply(id)));
  }
  for (const id of ["行一", "行二"]) assert.ok(out.includes(reply(id) + "\n"));
  assert.equal(out.match(/Content-Length:/g).length, 2);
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

test("Stdio server rejects oversized Content-Length frames without waiting for the declared body", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-lsp-limit-"));
  const proc = spawn(process.execPath, [SERVER_PATH, "--data-dir=" + tmpDir], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK: "1" },
    windowsHide: true,
  });
  let stderr = "";
  proc.stderr.setEncoding("utf8");
  proc.stderr.on("data", (chunk) => { stderr += chunk; });

  try {
    const exitCode = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("oversized frame was not rejected")), 5000);
      proc.once("error", (err) => { clearTimeout(timer); reject(err); });
      proc.once("exit", (code) => { clearTimeout(timer); resolve(code); });
      proc.stdin.end("Content-Length: 16777217\r\n\r\n");
    });
    assert.equal(exitCode, 0);
    assert.match(stderr, /input rejected.*Content-Length exceeds/i);
  } finally {
    if (!proc.killed && proc.exitCode === null) proc.kill();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("CLI --doctor --json exits cleanly and reports package version diagnostics with safetyAudit and updateCheck", () => {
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
    assert.equal(parsed.version, PKG_VERSION);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.updateCheck.disabled, true);
    assert.equal(parsed.updateCheck.currentVersion, PKG_VERSION);
    assert.equal(parsed.safetyAudit.officialCliOnly, false);
    assert.equal(parsed.safetyAudit.customOverride, true);
    assert.equal(parsed.safetyAudit.officialCliProtocolOnly, true);
    assert.equal(parsed.safetyAudit.binaryProvenance, "custom-override");
    assert.equal(parsed.safetyAudit.provenanceVerified, false);
    assert.deepEqual(parsed.safetyPolicy, {
      noCookieOrSessionAccess: true,
      noCredentialExfiltration: true,
      localOnlyStorage: true,
    });
    assert.equal("zeroCookieOrSessionAccess" in parsed.safetyAudit, false);
    assert.equal("zeroCredentialExfiltration" in parsed.safetyAudit, false);
    assert.equal("localOnlyStorage" in parsed.safetyAudit, false);
    assert.equal(parsed.pluginChecks.uiBuildOk, true);
    assert.equal(parsed.pluginChecks.dualEngineReady, true);
    fs.writeFileSync(path.join(tmpDir, "data", "state.json"), "[]", "utf8");
    const text = execFileSync(process.execPath, [SERVER_PATH, "--doctor", `--data-dir=${path.join(tmpDir, "data")}`], {
      encoding: "utf8", windowsHide: true,
      env: { ...process.env, CODEX_PATH: shimPath, CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK: "1" },
    });
    assert.match(text, /State file could not be loaded: EINVALIDSTATE: state\.json must contain a JSON object\./);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Doctor safety lines stay consistent between codex_doctor, CLI --doctor, custom override, and shellFallback", async () => {
  const { buildSafetyAudit, formatSafetyLines } = require("../src/server");

  // 1. Custom CODEX_PATH override -> officialCliOnly=false in both text and JSON, plus safetyPolicy
  await withToolFixture({
    healthInspector: async () => ({
      ok: true,
      version: "codex-cli 0.174.0-override",
      binary: {
        ok: true,
        executable: "C:\\custom\\codex.cmd",
        spawnCommand: "cmd.exe",
        source: "env:CODEX_PATH",
        needsShellFallback: true,
      },
      auth: { configured: true, method: "codex-login" },
      git: { available: true, version: "git 2.x" },
      capabilities: { exec: true, appServer: true },
      warnings: [],
    }),
  }, async ({ call }) => {
    const doc = await call("codex_doctor", { refresh: true });
    assert.equal(doc.structuredContent.safetyAudit.officialCliOnly, false);
    assert.equal(doc.structuredContent.safetyAudit.shellFallback, true);
    assert.equal("zeroCookieOrSessionAccess" in doc.structuredContent.safetyAudit, false);
    assert.equal("zeroCredentialExfiltration" in doc.structuredContent.safetyAudit, false);
    assert.equal("localOnlyStorage" in doc.structuredContent.safetyAudit, false);
    assert.deepEqual(doc.structuredContent.safetyPolicy, {
      noCookieOrSessionAccess: true,
      noCredentialExfiltration: true,
      localOnlyStorage: true,
    });
    const text = doc.content[0].text;
    assert.match(text, /Official Protocol Safety: officialCliOnly=false, provenance=custom-override, provenanceVerified=false, shellFallback=true/);
    assert.match(text, /Policy \(declared, not measured\): noCookieOrSessionAccess, noCredentialExfiltration, localOnlyStorage/);
    assert.match(text, /Shell fallback: ACTIVE \(binary=C:\\custom\\codex\.cmd, reason=env:CODEX_PATH\)/);
  });

  // 2. Default PATH discovery -> officialCliOnly=true, shellFallback=false, no Shell fallback ACTIVE line
  await withToolFixture({
    healthInspector: async () => ({
      ok: true,
      version: "codex-cli 0.174.0",
      binary: { ok: true, executable: "/usr/local/bin/codex", source: "PATH", needsShellFallback: false },
      auth: { configured: true, method: "codex-login" },
      git: { available: true, version: "git 2.x" },
      capabilities: { exec: true, appServer: true },
      warnings: [],
    }),
  }, async ({ call }) => {
    const doc = await call("codex_doctor", { refresh: true });
    assert.equal(doc.structuredContent.safetyAudit.officialCliOnly, true);
    assert.equal(doc.structuredContent.safetyAudit.shellFallback, false);
    const text = doc.content[0].text;
    assert.match(text, /Official Protocol Safety: officialCliOnly=true, provenance=discovered-unverified, provenanceVerified=false, shellFallback=false/);
    assert.doesNotMatch(text, /Shell fallback: ACTIVE/);
  });

  // 3. CLI --doctor text output matches formatSafetyLines(safetyAudit, health) identically
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-cli-doc-text-"));
  const shimPath = process.platform === "win32"
    ? path.join(tmpDir, "mock-codex.cmd")
    : path.join(tmpDir, "mock-codex.sh");
  if (process.platform === "win32") {
    fs.writeFileSync(shimPath, `@echo off\r\n"${process.execPath}" "${MOCK_CODEX}" %*\r\n`, "utf8");
  } else {
    fs.writeFileSync(shimPath, `#!/usr/bin/env sh\nexec "${process.execPath}" "${MOCK_CODEX}" "$@"\n`, "utf8");
    fs.chmodSync(shimPath, 0o755);
  }
  try {
    const env = { ...process.env, CODEX_PATH: shimPath, CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK: "1" };
    const jsonOut = execFileSync(process.execPath, [SERVER_PATH, "--doctor", "--json", `--data-dir=${path.join(tmpDir, "d1")}`], { encoding: "utf8", env, windowsHide: true });
    const textOut = execFileSync(process.execPath, [SERVER_PATH, "--doctor", `--data-dir=${path.join(tmpDir, "d2")}`], { encoding: "utf8", env, windowsHide: true });
    const parsed = JSON.parse(jsonOut);
    assert.deepEqual(parsed.safetyPolicy, {
      noCookieOrSessionAccess: true,
      noCredentialExfiltration: true,
      localOnlyStorage: true,
    });
    const expectedLines = formatSafetyLines(buildSafetyAudit(parsed.health), parsed.health);
    for (const line of expectedLines) {
      assert.ok(textOut.includes(line), `CLI --doctor text missing safety line: ${line}`);
    }
    assert.ok(textOut.includes("officialCliOnly=false"), "CLI --doctor text must reflect CODEX_PATH override");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Single version source: UI HTML injects package version without placeholder and src/ + ui/ contain zero hardcoded 0.x.y literals", () => {
  for (const [label, html] of [
    ["console", buildConsoleHtml()],
    ["sidebar", buildSidebarHtml()],
  ]) {
    assert.ok(html.includes(PKG_VERSION), `${label} HTML must include current version ${PKG_VERSION}`);
    assert.ok(!html.includes("__CONDUCTOR_VERSION__"), `${label} HTML must replace __CONDUCTOR_VERSION__ placeholder`);
  }

  // Anti-regression scan: src/ and ui/ must not hardcode 0.x.y version literals.
  // Only IPv4 loopback 127.0.0.1 (where `.0.0.1` matches `\b0\.\d+\.\d+\b`) is permitted.
  const repoRoot = path.resolve(__dirname, "..");
  const versionRe = /\b0\.\d+\.\d+\b/g;
  const vPrefixRe = /(?<!\d\.)\bv?0\.\d+\.\d+\b/g;
  const violations = [];
  for (const relDir of ["src", "ui"]) {
    const dirPath = path.join(repoRoot, relDir);
    for (const file of fs.readdirSync(dirPath).filter((f) => f.endsWith(".js"))) {
      const content = fs.readFileSync(path.join(dirPath, file), "utf8");
      const lines = content.split(/\r?\n/);
      lines.forEach((line, idx) => {
        const sanitizedIp = line.replace(/\b127\.0\.0\.1\b/g, "LOOPBACK_IPV4");
        if (versionRe.test(sanitizedIp) || vPrefixRe.test(line)) {
          violations.push(`${relDir}/${file}:${idx + 1}: ${line.trim()}`);
        }
        versionRe.lastIndex = 0;
        vPrefixRe.lastIndex = 0;
      });
    }
  }
  assert.deepEqual(violations, [], `Hardcoded 0.x.y version literals found:\n${violations.join("\n")}`);
});

test("N16 stdio dispatcher returns -32603 error and logs to stderr; unknown server/discover before initialize returns -32601; doctor exposes redacted appServer stderrTail", async () => {
  const { createStdioDispatcher } = require("../src/server");

  // 1. N16: mocked throwing handler -> writes stderr and sends JSON-RPC -32603 error for requests with id
  const responses = [];
  const stderrLogs = [];
  const dispatch = createStdioDispatcher({
    handleMessage: async (msg) => {
      if (msg.method === "boom_async") throw new Error("async handler exploded");
      if (msg.method === "boom_sync") throw new Error("sync handler exploded");
      return { jsonrpc: "2.0", id: msg.id, result: { ok: true } };
    },
    writeResponse: (payload, mode) => responses.push({ payload, mode }),
    writeStderr: (line) => stderrLogs.push(line),
  });

  await dispatch({ jsonrpc: "2.0", id: 77, method: "boom_async" }, "line");
  assert.equal(responses.length, 1);
  assert.equal(responses[0].payload.id, 77);
  assert.equal(responses[0].payload.error.code, -32603);
  assert.match(responses[0].payload.error.message, /async handler exploded/);
  assert.ok(stderrLogs.some((s) => s.includes("async handler exploded")));

  // Notification without id logs stderr but emits no JSON-RPC response
  const respCountBefore = responses.length;
  await dispatch({ jsonrpc: "2.0", method: "boom_sync" }, "line");
  assert.equal(responses.length, respCountBefore);

  // Batch array isolates failing item and preserves sibling results
  await dispatch([
    { jsonrpc: "2.0", id: 1, method: "ok" },
    { jsonrpc: "2.0", id: 2, method: "boom_async" },
  ], "line");
  const batchResp = responses.at(-1).payload;
  assert.equal(Array.isArray(batchResp), true);
  assert.equal(batchResp.length, 2);
  assert.equal(batchResp[0].result.ok, true);
  assert.equal(batchResp[1].error.code, -32603);

  // 2. Wired production server.handleMessage logs unexpected exceptions to stderr AND returns -32603
  const wiredStderr = [];
  await withToolFixture({ writeStderr: (line) => wiredStderr.push(line) }, async ({ server }) => {
    // Trigger an unexpected internal error inside handleMessageInner (e.g. non-iterable tools via monkeypatch)
    const origFind = server.tools.find.bind(server.tools);
    server.tools.find = () => { throw new Error("wired internal failure"); };
    try {
      const errResp = await server.handleMessage({
        jsonrpc: "2.0",
        id: 88,
        method: "tools/call",
        params: { name: "codex_doctor", arguments: {} },
      });
      assert.equal(errResp.id, 88);
      assert.equal(errResp.error.code, -32603);
      assert.match(errResp.error.message, /wired internal failure/);
      assert.ok(wiredStderr.some((s) => s.includes("wired internal failure")), "wired handleMessage must log error to stderr");
    } finally {
      server.tools.find = origFind;
    }

    // Appendix N7: server/discover sent before initialize must return -32601 (never silent)
    const discover = await server.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "server/discover",
      params: { protocolVersion: "2026-07-28", _meta: { client: "antigravity" } },
    });
    assert.equal(discover.id, 1);
    assert.equal(discover.error.code, -32601);
    assert.match(discover.error.message, /Method not found: server\/discover/);
  });

  // 3. Doctor includes redacted appServer stderrTail when present
  const fakeAppClient = {
    isRunning: () => true,
    getStderrTail: () => "app-server warn key=sk-[REDACTED]",
    getCachedQuota: () => null,
    getCachedModels: () => null,
    close: async () => {},
  };
  await withToolFixture({ appServerClient: fakeAppClient }, async ({ call }) => {
    const doc = await call("codex_doctor", {});
    assert.equal(doc.structuredContent.appServer.stderrTail, "app-server warn key=sk-[REDACTED]");
    assert.match(doc.content[0].text, /App-Server Stderr Tail: app-server warn key=sk-\[REDACTED\]/);
  });

  // 4. Half-closed stdin EOF must drain accepted >5s in-flight requests to completion before exiting
  const eofTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-eof-drain-"));
  try {
    const { spawn } = require("node:child_process");
    const serverPath = path.join(__dirname, "..", "src", "server.js");
    const proc = spawn(process.execPath, [serverPath, `--data-dir=${eofTmpDir}`], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK: "1" },
      windowsHide: true,
    });
    let out = "";
    proc.stdout.setEncoding("utf8").on("data", (chunk) => { out += chunk; });
    proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {} } })}\n`);
    proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "codex_wait", arguments: { taskIds: ["missing_eof_id"], mode: "any", timeoutMs: 5500 } } })}\n`);
    proc.stdin.end(); // Half-close stdin immediately while id:2 is still in flight (>5s)

    const exitCode = await new Promise((resolve, reject) => {
      const guard = setTimeout(() => {
        try { proc.kill(); } catch {}
        reject(new Error("Timed out waiting for half-closed stdio server to drain"));
      }, 15000);
      proc.once("exit", (code) => {
        clearTimeout(guard);
        resolve(code);
      });
    });

    assert.equal(exitCode, 0);
    const replies = out.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    const waitReply = replies.find((r) => r.id === 2);
    assert.ok(waitReply, "half-closed stdin EOF must deliver response for accepted >5s request before exit");
    assert.equal(waitReply.result.structuredContent.timedOut, true);
    assert.deepEqual(waitReply.result.structuredContent.missingTaskIds, ["missing_eof_id"]);

    // 5. Large (~1 MB) queued responses after stdin EOF with stdout reading delayed >750 ms must not truncate
    const slowProc = spawn(process.execPath, [serverPath, `--data-dir=${eofTmpDir}`], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK: "1" },
      windowsHide: true,
    });
    slowProc.stdout.pause();
    let slowOut = "";
    const slowClose = new Promise((resolve, reject) => {
      const guard = setTimeout(() => {
        try { slowProc.kill(); } catch {}
        reject(new Error("Timed out waiting for slow-stdout EOF drain"));
      }, 10000);
      slowProc.once("close", (code) => {
        clearTimeout(guard);
        resolve(code);
      });
    });
    slowProc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {} } })}\n`);
    for (const reqId of [2, 3, 4, 5]) {
      slowProc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: reqId, method: "resources/read", params: { uri: CONSOLE_RESOURCE_URI } })}\n`);
    }
    slowProc.stdin.end();

    await new Promise((r) => setTimeout(r, 750));
    slowProc.stdout.setEncoding("utf8").on("data", (chunk) => { slowOut += chunk; });
    slowProc.stdout.resume();

    const slowExit = await slowClose;
    assert.equal(slowExit, 0);
    const slowReplies = slowOut.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    for (const reqId of [2, 3, 4, 5]) {
      const htmlReply = slowReplies.find((r) => r.id === reqId);
      assert.ok(htmlReply && htmlReply.result.contents[0].text.length > 50000, `full console HTML response id=${reqId} must flush cleanly past 500 ms backpressure`);
    }
  } finally {
    fs.rmSync(eofTmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});


test("MCP external provider CLI opt-in gates model defaults, model metadata and doctor counts", async () => {
  await withToolFixture(async ({ call, store }) => {
    const model = "catee/gpt-6.3-astra";
    const input = { id: "catee", name: "Catee", baseUrl: "https://catbee.online/v1", defaultModel: "gpt-6.3-astra", apiKey: "sk-topsecret-8888" };
    const created = await call("codex_ui_providers", { action: "upsert", ...input });
    assert.equal(created.isError, undefined);
    assert.equal(created.structuredContent.actionResult.allowCodexCli, false);
    await call("codex_ui_providers", { action: "upsert", id: "askrelay", baseUrl: "https://ask.example/v1", defaultModel: "o3" });
    const defaultCalls = [
      ["codex_set_model", { model }],
      ["codex_ui_update_settings", { preferredModel: model }],
    ];
    const assertRejected = async (pattern) => {
      const before = store.getSettings().preferredModel;
      for (const [tool, args] of defaultCalls) {
        const result = await call(tool, args);
        assert.equal(result.isError, true, tool);
        assert.match(result.content[0].text, pattern);
        assert.equal(store.getSettings().preferredModel, before, "rejection must preserve saved defaults");
      }
    };
    await assertRejected(/fastModel/i);
    const enabled = await call("codex_ui_providers", { action: "set_codex_cli", id: "catee", allowCodexCli: true });
    assert.equal(enabled.isError, undefined);
    assert.equal(enabled.structuredContent.actionResult.allowCodexCli, true);
    const omittedCliFlag = await call("codex_ui_providers", { action: "set_codex_cli", id: "catee" });
    assert.equal(omittedCliFlag.isError, true);
    assert.match(omittedCliFlag.content[0].text, /allowCodexCli/);
    const afterOmitted = await call("codex_ui_providers", { action: "list" });
    assert.equal(afterOmitted.structuredContent.providers.find((p) => p.id === "catee").allowCodexCli, true);
    for (const [tool, args] of defaultCalls) {
      const result = await call(tool, args);
      assert.equal(result.isError, undefined, tool);
      assert.equal(result.structuredContent.settings.preferredModel, model);
    }
    const models = await call("codex_list_models", { refresh: true });
    assert.equal(models.isError, undefined);
    assert.equal(models.structuredContent.models.find((m) => m.id === model).allowCodexCli, true);
    assert.equal(models.structuredContent.models.find((m) => m.id === "askrelay/o3").allowCodexCli, false);
    const doctor = await call("codex_doctor");
    assert.equal(doctor.isError, undefined);
    assert.equal(doctor.structuredContent.externalCliProvidersCount, 1);
    assert.equal(doctor.structuredContent.externalProvidersCount, 2);
    assert.match(doctor.content[0].text, /1 codex-cli enabled/);
    for (const result of [created, enabled, models, doctor]) {
      assert.equal(JSON.stringify(result).includes(input.apiKey), false, "MCP responses must not expose API keys");
    }
    await call("codex_ui_providers", { action: "disable", id: "catee" });
    await assertRejected(/disabled/i);
    assert.equal((await call("codex_doctor")).structuredContent.externalCliProvidersCount, 0);
    const disabledModels = (await call("codex_list_models")).structuredContent.models;
    assert.equal(disabledModels.some((m) => m.id === model), false);
    await call("codex_ui_providers", { action: "enable", id: "catee" });
    const ultraEffort = await call("codex_set_model", { reasoningEffort: "ultra" });
    assert.equal(ultraEffort.isError, undefined);
    assert.equal(ultraEffort.structuredContent.settings.preferredReasoningEffort, "ultra");
    const persistentEffort = await call("codex_ui_set_model", { reasoningEffort: "persistent" });
    assert.equal(persistentEffort.isError, undefined);
    assert.equal(persistentEffort.structuredContent.settings.preferredReasoningEffort, "persistent");
    const badEffort = await call("codex_set_model", { reasoningEffort: "high & calc" });
    assert.equal(badEffort.isError, true);
    assert.match(badEffort.content[0].text, /Invalid reasoningEffort/);

    const off = await call("codex_ui_providers", { action: "set_codex_cli", id: "catee", allowCodexCli: false });
    assert.equal(off.structuredContent.actionResult.allowCodexCli, false);
    await assertRejected(/fastModel/i);
    assert.equal((await call("codex_list_models")).structuredContent.models.find((m) => m.id === model).allowCodexCli, false);
    assert.equal((await call("codex_doctor")).structuredContent.externalCliProvidersCount, 0);

    // Removing a provider clears saved preferredModel and fastModel referencing that provider
    await call("codex_ui_providers", { action: "set_codex_cli", id: "catee", allowCodexCli: true });
    await call("codex_set_model", { model, fastModel: model });
    assert.equal(store.getSettings().preferredModel, model);
    assert.equal(store.getSettings().preferredModelExternal, true);
    assert.equal(store.getSettings().fastModel, model);
    assert.equal(store.getSettings().fastModelExternal, true);
    const removed = await call("codex_ui_providers", { action: "remove", id: "catee" });
    assert.equal(removed.structuredContent.actionResult.removed, true);
    assert.equal(store.getSettings().preferredModel, null);
    assert.equal(store.getSettings().preferredModelExternal, false);
    assert.equal(store.getSettings().fastModel, null);
    assert.equal(store.getSettings().fastModelExternal, false);
  });
});

for (const [label, header] of [
  ["malformed", "Content-Length: 42garbage\r\n\r\n"],
  ["duplicate", "Content-Length: 42\r\nContent-Length: 42\r\n\r\n"],
  ["missing", "Content-Type: application/json\r\n\r\n"],
]) {
  test(`Stdio server rejects ${label} Content-Length immediately without a body or EOF`, async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-lsp-invalid-"));
    const proc = spawn(process.execPath, [SERVER_PATH, "--data-dir=" + tmpDir], {
      stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
      env: { ...process.env, CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK: "1" },
    });
    let stderr = "";
    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", (chunk) => { stderr += chunk; });
    try {
      const exit = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("invalid frame was not rejected immediately")), 5000);
        proc.once("error", (err) => { clearTimeout(timer); reject(err); });
        proc.once("exit", (code) => { clearTimeout(timer); resolve(code); });
      });
      proc.stdin.write(header);
      assert.equal(await exit, 0);
      assert.match(stderr, /input rejected.*Content-Length/i);
    } finally {
      if (proc.exitCode === null) proc.kill();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
}

test("Stdio server accepts leading blank lines and LF headers before a body containing CRLF separators", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-lsp-lf-"));
  const proc = spawn(process.execPath, [SERVER_PATH, "--data-dir=" + tmpDir], {
    stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
    env: { ...process.env, CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK: "1" },
  });
  try {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 177, method: "initialize", params: { protocolVersion: "2025-03-26" } }) + "\r\n\r\n";
    const response = new Promise((resolve, reject) => {
      let buffer = Buffer.alloc(0);
      const timer = setTimeout(() => reject(new Error("LF header framing timeout")), 5000);
      proc.once("error", (err) => { clearTimeout(timer); reject(err); });
      proc.stdout.on("data", (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        const end = buffer.indexOf("\r\n\r\n");
        if (end < 0) return;
        const length = Number(buffer.subarray(0, end).toString().match(/Content-Length: (\d+)/i)?.[1]);
        if (buffer.length < end + 4 + length) return;
        clearTimeout(timer);
        resolve(JSON.parse(buffer.subarray(end + 4, end + 4 + length)));
      });
    });
    proc.stdin.write("\r\n\nContent-Length: " + Buffer.byteLength(body) + "\n\n" + body);
    const result = await response;
    assert.equal(result.id, 177);
    assert.equal(result.result.serverInfo.name, "codex-conductor");
  } finally {
    const exited = new Promise((resolve) => proc.once("exit", resolve));
    proc.kill();
    await exited;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("codex_ui_dsh_setup validates arguments and delegates inspect/install/uninstall cleanly", async () => {
  const calls = [];
  const mockStatus = {
    dshInstalled: true,
    dshVersion: "0.3.0-rc.2",
    dshHome: "/tmp/mock-dsh",
    profiles: [{ name: "tui", status: "unconfigured", hasManagedBlock: false }],
    defaultLaunchMode: "local",
    localLaunchAvailable: true,
  };
  const mockDshSetup = {
    async inspect(args) {
      calls.push(["inspect", args]);
      return mockStatus;
    },
    async install(args) {
      calls.push(["install", args]);
      return {
        ok: true,
        partial: false,
        collabEnabled: true,
        collabUpdated: Boolean(args.enableCollabMode),
        results: args.profiles.map((p) => ({ profile: p, ok: true, pluginAction: "installed", patchAction: "updated", verified: "passed" })),
        status: { ...mockStatus, profiles: [{ name: "tui", status: "configured", hasManagedBlock: true }] },
      };
    },
    async uninstall(args) {
      calls.push(["uninstall", args]);
      return {
        ok: true,
        partial: false,
        results: args.profiles.map((p) => ({ profile: p, ok: true, patchAction: "removed" })),
        status: mockStatus,
      };
    },
  };

  await withToolFixture({ dshSetup: mockDshSetup, env: { CODEX_CONDUCTOR_EXPOSE_ALL_TOOLS: "1" } }, async ({ server, call }) => {
    // Non-UI client must be blocked from invoking codex_ui_dsh_setup directly even when EXPOSE_ALL_TOOLS=1
    await server.handleMessage({ jsonrpc: "2.0", id: 100, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {} } });
    const blocked = await call("codex_ui_dsh_setup", { action: "inspect" });
    assert.equal(blocked.isError, true);
    assert.match(blocked.content[0].text, /app-only UI tool/i);

    // UI client declaring io.modelcontextprotocol/ui is authorized
    await server.handleMessage({ jsonrpc: "2.0", id: 101, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: { extensions: { "io.modelcontextprotocol/ui": {} } } } });

    const inspected = await call("codex_ui_dsh_setup", { action: "inspect", launchMode: "local" });
    assert.equal(inspected.isError, undefined);
    assert.equal(inspected.structuredContent.action, "inspect");
    assert.equal(inspected.structuredContent.status.dshVersion, "0.3.0-rc.2");

    const missingProfiles = await call("codex_ui_dsh_setup", { action: "install" });
    assert.equal(missingProfiles.isError, true);
    assert.match(missingProfiles.content[0].text, /profiles/);

    const emptyUninstall = await call("codex_ui_dsh_setup", { action: "uninstall", profiles: [] });
    assert.equal(emptyUninstall.isError, true);

    const installed = await call("codex_ui_dsh_setup", {
      action: "install",
      profiles: ["desktop", "tui"],
      launchMode: "local",
      envKeys: ["OPENAI_API_KEY"],
      enableCollabMode: true,
    });
    assert.equal(installed.isError, undefined);
    assert.equal(installed.structuredContent.ok, true);
    assert.equal(installed.structuredContent.collabUpdated, true);
    assert.equal(installed.structuredContent.results.length, 2);

    const removed = await call("codex_ui_dsh_setup", { action: "uninstall", profiles: ["tui"] });
    assert.equal(removed.isError, undefined);
    assert.equal(removed.structuredContent.results[0].patchAction, "removed");
    assert.equal(calls.length, 3);
  });
});
