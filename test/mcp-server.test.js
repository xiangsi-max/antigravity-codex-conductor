"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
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

test("MCP server handles initialize, tools/list, resources/read, and error codes", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-mcp-"));
  let server = null;
  try {
    const store = new TaskStore({ dataDir: tmpDir });
    const sharedSessions = new SharedSessionStore({ dataDir: tmpDir });
    const mockResolver = () => ({
      ok: true,
      executable: process.execPath,
      spawnCommand: process.execPath,
      spawnPrefixArgs: [MOCK_CODEX],
      needsShellFallback: false,
      source: "test",
    });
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
    assert.equal(init.result.serverInfo.version, "0.7.1");
    assert.equal(server.getClientState().supportsUi, true);

    const list = await server.handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const { tools } = list.result;
    const expectedNames = [
      "codex_doctor", "codex_ask", "codex_dispatch", "codex_wait", "codex_resume", "codex_fork",
      "codex_review", "codex_status", "codex_list_tasks", "codex_cancel", "codex_set_provider",
      "codex_set_collab_mode", "codex_list_models", "codex_manage_threads", "codex_set_model",
      "codex_sync_context", "codex_open_status", "codex_open_console", "codex_ui_snapshot",
      "codex_ui_cancel_task", "codex_ui_clear_finished", "codex_ui_set_provider", "codex_ui_set_collab_mode",
      "codex_ui_update_settings", "codex_ui_clear_telemetry", "codex_ui_quota", "codex_ui_models",
      "codex_ui_providers", "codex_ui_threads", "codex_ui_set_model", "codex_ui_session",
    ];
    const networked = new Set([
      "codex_ask", "codex_dispatch", "codex_resume", "codex_fork", "codex_review", "codex_list_models",
      "codex_ui_models", "codex_ui_quota", "codex_ui_providers",
    ]);
    const destructive = new Set([
      "codex_dispatch", "codex_resume", "codex_fork", "codex_cancel", "codex_manage_threads", "codex_sync_context",
      "codex_ui_cancel_task", "codex_ui_clear_finished", "codex_ui_clear_telemetry", "codex_ui_providers",
      "codex_ui_threads", "codex_ui_session",
    ]);
    const readOnly = new Set([
      "codex_doctor", "codex_ask", "codex_wait", "codex_review", "codex_status", "codex_list_tasks",
      "codex_list_models", "codex_open_status", "codex_open_console", "codex_ui_snapshot",
      "codex_ui_quota", "codex_ui_models",
    ]);
    const nonIdempotent = new Set([
      "codex_ask", "codex_dispatch", "codex_resume", "codex_fork", "codex_review",
      "codex_manage_threads", "codex_sync_context", "codex_ui_providers", "codex_ui_threads", "codex_ui_session",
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
    assert.equal(parameterCount, 151);
    const properties = (name) => tools.find((tool) => tool.name === name).inputSchema.properties;
    const efforts = ["low", "medium", "high", "xhigh"];
    for (const name of ["codex_ask", "codex_dispatch", "codex_resume", "codex_fork", "codex_review"]) {
      assert.deepEqual(properties(name).reasoningEffort.enum, efforts, name);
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
    const localServer = createConductorServer({ dataDir: tmpDir, openWorldHint: false });
    try {
      const localList = await localServer.handleMessage({ jsonrpc: "2.0", id: 4, method: "tools/list" });
      assert.equal(localList.result.tools.length, 31);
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
    assert.equal(openedStatus.result.structuredContent.version, "0.7.1");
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

test("CLI --doctor --json exits cleanly and reports v0.7.1 diagnostics with safetyAudit", () => {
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
        env: { ...process.env, CODEX_PATH: shimPath },
        windowsHide: true,
      }
    );
    const parsed = JSON.parse(out);
    assert.equal(parsed.version, "0.7.1");
    assert.equal(parsed.ok, true);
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
