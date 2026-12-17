#!/usr/bin/env node
// @ts-check
"use strict";

const fs = require("fs");
const path = require("path");

const { TaskStore } = require("./store");
const { TelemetryStore } = require("./telemetry");
const { SharedSessionStore } = require("./shared-session");
const { TaskManager } = require("./task-manager");
const { AppServerClient } = require("./app-server-client");
const {
  ExternalProviderStore,
  PROVIDER_PRESETS,
  probeTcpLatency,
} = require("./external-providers");
const { inspectCodexHealth } = require("./codex-resolver");
const { UpdateChecker } = require("./update-checker");
const { createDshSetupManager } = require("./dsh-setup");
const { buildConsoleHtml, buildSidebarHtml } = require("./ui-builder");
const { validateToolArguments, projectToolArguments } = require("./validate");
const {
  TOOL_VALIDATION_OVERRIDES,
  SIDEBAR_RESOURCE_URI,
  CONSOLE_RESOURCE_URI,
  APP_RESOURCE_URI,
  APP_MIME_TYPE,
  isOpenWorldHintEnabled,
  isAppOnlyTool,
  isExposeAllEnabled,
  filterToolsForClient,
  buildToolDefinitions,
  buildResources,
} = require("./tool-definitions");
const {
  buildSafetyPolicy,
  buildSafetyAudit,
  formatSafetyLines,
  sanitizeTaskSummary,
  createSnapshotHelpers,
} = require("./snapshot-builder");
const { errResult, createToolHandlers } = require("./tool-handlers");
const VERSION = require("./version");

const MAX_MCP_FRAME_BYTES = 16 * 1024 * 1024;
const MAX_MCP_HEADER_BYTES = 8 * 1024;
// Settings writes compare the version the client last saw against the file under lock.
const SETTINGS_WRITERS = new Set([
  "codex_set_provider", "codex_set_model", "codex_set_collab_mode",
  "codex_ui_set_provider", "codex_ui_set_model", "codex_ui_set_collab_mode", "codex_ui_update_settings",
]);

const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
]);

function withStoreWarnings(health, sharedSessions, externalProviders) {
  const errors = [sharedSessions.getLoadError?.(), externalProviders.getLoadError?.()].filter(Boolean);
  if (!errors.length) return health;
  return { ...health, warnings: [...(health.warnings || []), ...errors] };
}

// A saved override can outlive its provider. Use an existing catalog only,
// so Doctor and read-only snapshots never start a worker to discover models.
function withModelWarnings(health, settings, catalog, externalProviders) {
  const provider = settings.preferredProvider || health.auth?.customProvider?.effectiveProvider || "openai";
  if (provider !== "openai" || health.auth?.method !== "codex-login" ||
      !catalog?.ok || !catalog.models?.length) return health;
  const unlistedModels = {};
  const warnings = [];
  for (const key of ["preferredModel", "fastModel"]) {
    const id = settings[key];
    if (!id || (key === "fastModel" && !settings.quotaSaverMode)) continue;
    if (catalog.models.some((m) => m.id === id) || externalProviders.inspectExternalModel?.(id)) continue;
    unlistedModels[key] = id;
    warnings.push(`Saved ${key} "${id}" is absent from the current Codex model list. Check the provider or select an available model.`);
  }
  return warnings.length
    ? { ...health, unlistedModels, warnings: [...(health.warnings || []), ...warnings] }
    : health;
}

/**
 * Create a testable Codex Conductor MCP Server instance.
 * Composes modular tool definitions (`tool-definitions.js`), argument validation (`validate.js`),
 * UI snapshot assembly (`snapshot-builder.js`), and request routing (`tool-handlers.js`).
 * @param {{
 *   dataDir?: string,
 *   store?: TaskStore,
 *   telemetry?: TelemetryStore,
 *   sharedSessions?: SharedSessionStore,
 *   externalProviders?: ExternalProviderStore,
 *   appServerClient?: AppServerClient,
 *   taskManager?: TaskManager,
 *   updateChecker?: UpdateChecker,
 *   dshSetup?: ReturnType<typeof createDshSetupManager>,
 *   updateFetchFn?: typeof globalThis.fetch,
 *   autoCheckUpdates?: boolean,
 *   env?: Record<string, string | undefined>,
 *   homeDir?: string,
 *   now?: () => number,
 *   healthInspector?: (opts?: any) => Promise<any>,
 *   version?: string,
 *   uiBaseDir?: string,
 *   openWorldHint?: boolean,
 *   writeStderr?: (s: string) => void,
 * }} [opts]
 */
function createConductorServer(opts = {}) {
  const version = String(opts.version || VERSION);
  const writeStderr = opts.writeStderr || ((s) => process.stderr.write(s));
  const store = opts.store || new TaskStore({ dataDir: opts.dataDir });
  const telemetry = opts.telemetry || new TelemetryStore({ dataDir: store.dataDir });
  const sharedSessions = opts.sharedSessions || new SharedSessionStore({ dataDir: store.dataDir });
  const externalProviders =
    opts.externalProviders || new ExternalProviderStore({ dataDir: store.dataDir });
  const appServerClient =
    opts.appServerClient ||
    new AppServerClient({ getProvider: () => store.getSettings().preferredProvider });
  const taskManager =
    opts.taskManager || new TaskManager({ store, telemetry, externalProviders, sharedSessions, appServerClient });
  if (!taskManager.externalProviders) {
    taskManager.externalProviders = externalProviders;
  }
  if (!taskManager.sharedSessions) {
    taskManager.sharedSessions = sharedSessions;
  }
  if (!taskManager.appServerClient) {
    taskManager.appServerClient = appServerClient;
  }
  const updateChecker =
    opts.updateChecker ||
    new UpdateChecker({
      dataDir: store.dataDir,
      currentVersion: version,
      env: opts.env,
      fetchFn: opts.updateFetchFn,
      now: opts.now,
      getIntervalHours: () => store.getSettings().updateCheckIntervalHours,
    });
  if (opts.autoCheckUpdates !== false) {
    updateChecker.startAutoRefresh?.();
  }
  const healthInspector = opts.healthInspector || inspectCodexHealth;
  const openWorld = typeof opts.openWorldHint === "boolean" ? opts.openWorldHint : isOpenWorldHintEnabled();
  let healthRequest = null;

  const clientState = {
    supportsUi: false,
    entrypoints: [],
  };

  async function getHealth(force = false) {
    const now = Date.now();
    const preferredProvider = store.getSettings().preferredProvider || "";
    if (force || !healthRequest || now - healthRequest.at >= 15000 || healthRequest.provider !== preferredProvider) {
      healthRequest = {
        at: now,
        provider: preferredProvider,
        result: healthInspector({ preferredProvider }),
      };
    }
    // Concurrent snapshot requests share the probe. A late failure cannot invalidate a newer one.
    const request = healthRequest;
    let health;
    try {
      health = await request.result;
    } catch (err) {
      if (request === healthRequest) healthRequest = null;
      throw err;
    }
    const appServerStderrTail =
      typeof appServerClient.getStderrTail === "function"
        ? appServerClient.getStderrTail()
        : "";
    const checked = withStoreWarnings(health, sharedSessions, externalProviders);
    return {
      ...withModelWarnings(checked, store.getSettings(), appServerClient.getCachedModels?.(), externalProviders),
      store: store.getHealth(),
      appServer: {
        running: typeof appServerClient.isRunning === "function" ? appServerClient.isRunning() : false,
        stderrTail: appServerStderrTail,
      },
    };
  }

  const tools = buildToolDefinitions({ openWorld });
  const resources = buildResources();

  const snapshots = createSnapshotHelpers({
    version,
    store,
    telemetry,
    sharedSessions,
    externalProviders,
    appServerClient,
    taskManager,
    updateChecker,
    getHealth,
    providerPresets: PROVIDER_PRESETS,
  });

  const dshSetup =
    opts.dshSetup ||
    createDshSetupManager({
      dataDir: store.dataDir,
      serverScriptPath: __filename,
      env: opts.env,
      homeDir: opts.homeDir,
      getHealth,
      store,
    });

  const { handleToolCall } = createToolHandlers({
    version,
    store,
    telemetry,
    sharedSessions,
    externalProviders,
    appServerClient,
    taskManager,
    updateChecker,
    dshSetup,
    canInvokeUiMutation: () => clientState.supportsUi,
    getHealth,
    snapshots,
    providerPresets: PROVIDER_PRESETS,
    probeTcpLatency,
  });

  async function handleMessageInner(msg) {
    if (!msg || typeof msg !== "object") return null;
    if (msg.id === undefined) return null; // Notifications expect no response
    const id = msg.id;
    const method = String(msg.method || "");
    const params = msg.params && typeof msg.params === "object" ? msg.params : {};

    if (method === "initialize") {
      const requested = String(params.protocolVersion || "").trim();
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requested) ? requested : "2025-03-26";
      const exts = params.capabilities?.extensions || {};
      clientState.supportsUi = Boolean(exts["io.modelcontextprotocol/ui"]);
      const agyUi = exts["com.google.antigravity/ui"];
      clientState.entrypoints = Array.isArray(agyUi?.entrypoints) ? agyUi.entrypoints.slice() : [];
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion,
          capabilities: {
            tools: {},
            resources: {},
          },
          serverInfo: {
            name: "codex-conductor",
            version,
          },
        },
      };
    }

    if (method === "ping") {
      return { jsonrpc: "2.0", id, result: {} };
    }

    if (method === "tools/list") {
      const listed = filterToolsForClient(tools, {
        supportsUi: clientState.supportsUi,
        exposeAll: isExposeAllEnabled(opts.env || process.env),
      });
      return { jsonrpc: "2.0", id, result: { tools: listed } };
    }

    if (method === "resources/list") {
      return { jsonrpc: "2.0", id, result: { resources } };
    }

    if (method === "resources/templates/list") {
      return { jsonrpc: "2.0", id, result: { resourceTemplates: [] } };
    }

    if (method === "prompts/list") {
      return { jsonrpc: "2.0", id, result: { prompts: [] } };
    }

    if (method === "resources/read") {
      const uri = String(params.uri || "").trim();
      if (uri === SIDEBAR_RESOURCE_URI) {
        const html = buildSidebarHtml({ baseDir: opts.uiBaseDir });
        return {
          jsonrpc: "2.0",
          id,
          result: {
            contents: [
              {
                uri: SIDEBAR_RESOURCE_URI,
                mimeType: APP_MIME_TYPE,
                text: html,
                _meta: { ui: { prefersBorder: false } },
              },
            ],
          },
        };
      }
      if (uri === CONSOLE_RESOURCE_URI) {
        const html = buildConsoleHtml({ baseDir: opts.uiBaseDir });
        return {
          jsonrpc: "2.0",
          id,
          result: {
            contents: [
              {
                uri: CONSOLE_RESOURCE_URI,
                mimeType: APP_MIME_TYPE,
                text: html,
                _meta: { ui: { prefersBorder: false } },
              },
            ],
          },
        };
      }
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32002, message: `Resource not found: ${uri}` },
      };
    }

    if (method === "tools/call") {
      const name = String(params.name || "").trim();
      const tool = tools.find((t) => t.name === name);
      if (!tool) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: `Unknown tool: ${name}` },
        };
      }
      const rawArgs = params.arguments;
      if (rawArgs !== undefined && (typeof rawArgs !== "object" || rawArgs === null || Array.isArray(rawArgs))) {
        return {
          jsonrpc: "2.0",
          id,
          result: errResult(`Invalid arguments: expected object, got ${rawArgs === null ? "null" : Array.isArray(rawArgs) ? "array" : typeof rawArgs}`),
        };
      }
      const args = rawArgs || {};
      const validation = validateToolArguments(
        tool.inputSchema,
        args,
        TOOL_VALIDATION_OVERRIDES[name]
      );
      if (!validation.ok) {
        return {
          jsonrpc: "2.0",
          id,
          result: errResult(validation.error),
        };
      }
      const projectedArgs = projectToolArguments(tool.inputSchema, args);
      try {
        if (!SETTINGS_WRITERS.has(name)) {
          const previousInterval = store.getSettings().updateCheckIntervalHours;
          if (store.refreshIfChanged?.() && store.getSettings().updateCheckIntervalHours !== previousInterval) {
            updateChecker.rescheduleAutoRefresh?.();
          }
        }
        const result = await handleToolCall(name, projectedArgs);
        return { jsonrpc: "2.0", id, result };
      } catch (err) {
        return {
          jsonrpc: "2.0",
          id,
          result: errResult(err && /** @type {any} */ (err).message ? /** @type {any} */ (err).message : String(err)),
        };
      }
    }

    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  }

  async function handleMessage(msg) {
    try {
      return await handleMessageInner(msg);
    } catch (err) {
      try {
        const detail = err && /** @type {any} */ (err).stack ? /** @type {any} */ (err).stack : String(err);
        writeStderr(`[codex-conductor] handleMessage error: ${detail}\n`);
      } catch {
        // Ignore stderr write failure
      }
      if (!msg || typeof msg !== "object" || msg.id === undefined) return null;
      return {
        jsonrpc: "2.0",
        id: msg.id,
        error: {
          code: -32603,
          message: `Internal error: ${String(/** @type {any} */ (err)?.message || err)}`,
        },
      };
    }
  }

  return {
    handleMessage,
    tools,
    resources,
    store,
    telemetry,
    sharedSessions,
    externalProviders,
    appServerClient,
    taskManager,
    updateChecker,
    dshSetup,
    close: async () => {
      try {
        await taskManager.terminateActiveWorkers({ graceMs: 150 });
      } catch {
        // Ignore worker shutdown cleanup errors
      }
      try {
        store.flush();
      } catch (err) {
        try {
          process.stderr.write(`flush failed: ${err && /** @type {any} */ (err).message ? /** @type {any} */ (err).message : err}\n`);
        } catch {
          // Ignore stderr write failure
        }
      }
      updateChecker.abort?.();
      await appServerClient.close();
    },
    getClientState: () => ({ ...clientState }),
  };
}

/**
 * Run standalone `--doctor` diagnostics without starting stdio MCP loop.
 * @param {string[]} [argv]
 */
async function runDoctorCli(argv = process.argv.slice(2)) {
  let dataDir;
  for (const arg of argv) {
    if (arg.startsWith("--data-dir=")) {
      dataDir = arg.slice("--data-dir=".length).trim() || undefined;
    }
  }
  const store = new TaskStore({ dataDir });
  const extStore = new ExternalProviderStore({ dataDir: store.dataDir });
  const sharedSessions = new SharedSessionStore({ dataDir: store.dataDir });
  const updateChecker = new UpdateChecker({
    dataDir: store.dataDir,
    currentVersion: VERSION,
    getIntervalHours: () => store.getSettings().updateCheckIntervalHours,
  });
  const [inspectedHealth, updateCheck] = await Promise.all([
    inspectCodexHealth({ preferredProvider: store.getSettings().preferredProvider || "" }),
    updateChecker.check({ timeoutMs: 4000 }),
  ]);
  const health = withStoreWarnings(inspectedHealth, sharedSessions, extStore);
  const rootDir = path.resolve(__dirname, "..");
  const hooksPresent = fs.existsSync(path.join(rootDir, "hooks.json"));
  let uiHealthy = false;
  try {
    uiHealthy = Boolean(buildSidebarHtml() && buildConsoleHtml());
  } catch {
    uiHealthy = false;
  }

  const localProbes = [];
  for (const p of health.auth?.customProvider?.providers || []) {
    if (p.endpointType === "local-loopback" && p.localPort) {
      const probe = await probeTcpLatency("127.0.0.1", p.localPort);
      localProbes.push({ name: p.name, port: p.localPort, ...probe });
    }
  }

  const safetyAudit = buildSafetyAudit(health);
  const safetyPolicy = buildSafetyPolicy();
  const report = {
    version: VERSION,
    ok: Boolean(health.ok && uiHealthy),
    health,
    store: { ...store.getHealth(), scope: "standalone" },
    appServer: { running: null, stderrTail: "", scope: "standalone" },
    updateCheck,
    safetyAudit,
    safetyPolicy,
    settings: store.getSettings(),
    externalProvidersCount: extStore.listSanitized().length,
    externalCliProvidersCount: extStore.listSanitized().filter((p) => p.enabled && p.allowCodexCli).length,
    localProbes,
    pluginChecks: {
      hooksJsonPresent: hooksPresent,
      uiBuildOk: uiHealthy,
      dualEngineReady: Boolean(health.capabilities?.exec && health.capabilities?.appServer),
    },
  };

  if (argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    const s = report.settings;
    const probeMap = new Map(localProbes.map((x) => [x.name, x]));
    const providers = (health.auth?.customProvider?.providers || [])
      .map((p) => {
        if (p.endpointType === "local-loopback") {
          const pr = probeMap.get(p.name);
          const lat = pr && pr.listening && pr.latencyMs !== null ? ` ${pr.latencyMs}ms` : "";
          return `${p.name} (local :${p.localPort} ${p.localListening ? `online${lat}` : "offline"})`;
        }
        return `${p.name} (${p.endpointType || "remote"})`;
      })
      .join(", ");
    const updateSummary = updateCheck.disabled
      ? `v${report.version} (update check disabled)`
      : updateCheck.status === "error"
        ? (updateCheck.latestVersion
            ? `v${report.version} (update check failed; cached latest: v${updateCheck.latestVersion})`
            : `v${report.version} (update check failed)`)
        : updateCheck.updateAvailable && updateCheck.latestVersion
          ? `v${report.version} -> v${updateCheck.latestVersion} available (${updateCheck.releaseUrl || ""})`
          : updateCheck.latestVersion
            ? `v${report.version} (latest: v${updateCheck.latestVersion}, up to date)`
            : `v${report.version} (latest: unavailable)`;
    console.log(`Antigravity × Codex Conductor v${report.version} — Doctor`);
    console.log(`Version      : ${updateSummary}`);
    console.log(`Codex Binary : ${health.ok ? `${health.version} (${health.binary?.executable})` : "NOT FOUND"}`);
    console.log(`Dual Engine  : exec=${Boolean(health.capabilities?.exec)}, app-server=${Boolean(health.capabilities?.appServer)}`);
    console.log(`Auth         : ${health.auth?.configured ? `Configured (${health.auth.method})` : "Not configured"}`);
    console.log(`Collab Mode  : ${s.collaborationEnabled ? "ON (Dual-Agent)" : "OFF (Solo)"}`);
    console.log(`Provider     : ${s.preferredProvider || "auto (Codex CLI settings)"}`);
    console.log(`Model        : ${s.preferredModel || "auto"}${s.fastModel ? ` (fast: ${s.fastModel})` : ""} | Effort: ${s.preferredReasoningEffort || "auto"} | Speed: ${s.preferredServiceTier || "auto"}`);
    console.log(`Quota-Saver  : ${s.quotaSaverMode ? "ON" : "OFF"} | Shared Session: ${s.autoShareSession ? "ON" : "OFF"}`);
    for (const line of formatSafetyLines(safetyAudit, health)) {
      console.log(line);
    }
    if (providers) console.log(`Providers    : ${providers}`);
    console.log(
      `External APIs: ${report.externalProvidersCount} configured${report.externalCliProvidersCount > 0 ? ` (${report.externalCliProvidersCount} codex-cli enabled)` : ""}`
    );
    console.log(`Git          : ${health.git?.available ? health.git.version : "Missing"}`);
    console.log(`Hooks / UI   : hooks.json=${hooksPresent ? "ok" : "missing"}, dual-ui=${uiHealthy ? "ok" : "error"}`);
    if (report.store?.lastSaveError) {
      console.log(`State save failing: ${report.store.lastSaveError.code || report.store.lastSaveError.message}`);
    }
    if (report.store?.stateLoadError) {
      console.log("State file could not be loaded: " + [report.store.stateLoadError.code, report.store.stateLoadError.message].filter(Boolean).join(": "));
    }
    if (health.warnings?.length) {
      console.log(`Warnings     : ${health.warnings.join(" | ")}`);
    }
  }
  try {
    store.flush();
  } catch (err) {
    try {
      process.stderr.write(`flush failed: ${err && /** @type {any} */ (err).message ? /** @type {any} */ (err).message : err}\n`);
    } catch {
      // Ignore stderr write failure
    }
  }
  return report.ok ? 0 : 1;
}

/**
 * Build a stdio JSON-RPC message dispatcher that logs unexpected handler exceptions
 * to stderr and returns JSON-RPC `-32603` error responses for requests carrying an `id`.
 * @param {{
 *   handleMessage: (msg: any) => Promise<any> | any,
 *   writeResponse: (payload: any, mode: string) => void,
 *   writeStderr?: (text: string) => void,
 * }} opts
 */
function createStdioDispatcher({ handleMessage, writeResponse, writeStderr }) {
  const emitStderr = writeStderr || ((s) => process.stderr.write(s));
  const logErr = (err) => {
    try {
      const detail = err && err.stack ? err.stack : String(err);
      emitStderr(`[codex-conductor] dispatch error: ${detail}\n`);
    } catch {
      // Ignore stderr write failure
    }
  };

  const runOne = (item) =>
    Promise.resolve()
      .then(() => handleMessage(item))
      .catch((err) => {
        logErr(err);
        if (item && typeof item === "object" && item.id !== undefined) {
          return {
            jsonrpc: "2.0",
            id: item.id,
            error: {
              code: -32603,
              message: `Internal error: ${String((err && err.message) || err)}`,
            },
          };
        }
        return null;
      });

  return function dispatch(parsed, mode) {
    if (Array.isArray(parsed)) {
      return Promise.all(parsed.map((item) => runOne(item)))
        .then((list) => {
          const out = list.filter(Boolean);
          if (out.length > 0) writeResponse(out, mode);
        })
        .catch((err) => logErr(err));
    }
    return runOne(parsed)
      .then((res) => {
        if (res) writeResponse(res, mode);
      })
      .catch((err) => logErr(err));
  };
}

/**
 * Start stdio MCP transport supporting both newline-delimited JSON and `Content-Length` LSP frames.
 */
function startStdioServer(argv = process.argv.slice(2)) {
  if (argv.includes("--doctor")) {
    runDoctorCli(argv)
      .then((code) => process.exit(code))
      .catch((err) => {
        console.error(err);
        process.exit(1);
      });
    return;
  }

  let dataDir;
  for (const arg of argv) {
    if (arg.startsWith("--data-dir=")) {
      dataDir = arg.slice("--data-dir=".length).trim() || undefined;
    }
  }
  const server = createConductorServer({ dataDir });
  const safeFlush = () => {
    try {
      server.store.flush();
    } catch (err) {
      try {
        process.stderr.write(`flush failed: ${err && /** @type {any} */ (err).message ? /** @type {any} */ (err).message : err}\n`);
      } catch {
        // Ignore stderr write failure
      }
    }
  };
  process.on("exit", safeFlush);
  process.on("beforeExit", safeFlush);
  let signalShutdownStarted = false;
  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.on(sig, () => {
      const exitCode = sig === "SIGINT" ? 130 : 143;
      if (signalShutdownStarted) {
        try { server.taskManager.terminateActiveWorkersSync({ signal: "SIGKILL" }); } catch { /* Ignore */ }
        safeFlush();
        process.exit(exitCode);
        return;
      }
      signalShutdownStarted = true;
      safeFlush();
      const hardTimer = setTimeout(() => {
        try { server.taskManager.terminateActiveWorkersSync({ signal: "SIGKILL" }); } catch { /* Ignore */ }
        process.exit(exitCode);
      }, 1500);
      if (hardTimer && typeof hardTimer.unref === "function") hardTimer.unref();
      void server.taskManager
        .terminateActiveWorkers({ graceMs: 300 })
        .catch(() => {})
        .finally(() => {
          clearTimeout(hardTimer);
          safeFlush();
          process.exit(exitCode);
        });
    });
  }
  process.on("uncaughtException", (err) => {
    safeFlush();
    try {
      process.stderr.write(`${(err && err.stack) || err}\n`);
    } catch {
      // Ignore stderr write failure
    }
    process.exit(1);
  });
  let rawBuffer = Buffer.alloc(0);
  let storage = Buffer.alloc(0);
  let pendingBodyBytes = null;
  let lineScanStart = 0;

  /** @type {Set<Promise<void>>} */
  const pendingWrites = new Set();
  let stdoutBroken = false;
  process.stdout.on("error", () => {
    stdoutBroken = true;
  });

  function writeResponse(payload, mode) {
    if (stdoutBroken || process.stdout.destroyed || !process.stdout.writable) return;
    const body = JSON.stringify(payload);
    const frame =
      mode === "lsp"
        ? `Content-Length: ${Buffer.byteLength(body, "utf8")}\r\n\r\n${body}`
        : `${body}\n`;
    const wp = new Promise((resolve) => {
      try {
        process.stdout.write(frame, "utf8", (err) => {
          if (err) stdoutBroken = true;
          resolve();
        });
      } catch {
        stdoutBroken = true;
        resolve();
      }
    }).finally(() => {
      pendingWrites.delete(wp);
    });
    pendingWrites.add(wp);
  }

  const dispatchInner = createStdioDispatcher({
    handleMessage: (msg) => server.handleMessage(msg),
    writeResponse,
  });
  /** @type {Set<Promise<any>>} */
  const inFlight = new Set();
  let closing = false;
  let inputRejected = false;
  let closeInput;
  function rejectInput(reason) {
    if (inputRejected) return;
    inputRejected = true;
    rawBuffer = Buffer.alloc(0);
    try {
      process.stderr.write("MCP stdio input rejected: " + reason + "\n");
    } catch {
      // Ignore stderr write failure
    }
    process.stdin.pause();
    if (closeInput) closeInput();
  }
  function dispatch(parsed, mode) {
    if (closing) return;
    const p = Promise.resolve(dispatchInner(parsed, mode)).finally(() => {
      inFlight.delete(p);
    });
    inFlight.add(p);
  }

  function drain() {
    while (rawBuffer.length > 0) {
      if (pendingBodyBytes !== null) {
        if (rawBuffer.length < pendingBodyBytes) return;
        const text = rawBuffer.toString("utf8", 0, pendingBodyBytes);
        rawBuffer = rawBuffer.subarray(pendingBodyBytes);
        pendingBodyBytes = null;
        try {
          dispatch(JSON.parse(text), "lsp");
        } catch {
          // Ignore malformed frame
        }
        continue;
      }
      while (rawBuffer.length > 0 && (rawBuffer[0] === 0x0a || rawBuffer[0] === 0x0d)) rawBuffer = rawBuffer.subarray(1);
      if (rawBuffer.length === 0) return;
      const head = rawBuffer.subarray(0, Math.min(rawBuffer.length, 64)).toString("utf8");
      if (/^[ \t]*Content-(?:Length|Type)[ \t]*:/i.test(head)) {
        const sep = rawBuffer.indexOf("\r\n\r\n");
        const lfSep = rawBuffer.indexOf("\n\n");
        const headerEnd = sep < 0 ? lfSep : lfSep < 0 ? sep : Math.min(sep, lfSep);
        const sepLen = headerEnd === sep ? 4 : 2;
        if (headerEnd < 0) {
          if (rawBuffer.length >= MAX_MCP_HEADER_BYTES + 4) rejectInput("header exceeds 8 KiB");
          return;
        }
        if (headerEnd > MAX_MCP_HEADER_BYTES) {
          rejectInput("header exceeds 8 KiB");
          return;
        }
        const header = rawBuffer.subarray(0, headerEnd).toString("utf8");
        const headerLines = header.split(/\r?\n/);
        const malformedLengthLine = headerLines.some(
          (line) => /^\s*Content-Length\s*:/i.test(line) && !/^Content-Length:[ \t]*\d+[ \t]*$/i.test(line)
        );
        if (malformedLengthLine) {
          rejectInput("missing or invalid Content-Length");
          return;
        }
        const lengths = headerLines.map((line) => line.match(/^Content-Length:[ \t]*(\d+)[ \t]*$/i)).filter(Boolean);
        if (lengths.length !== 1) {
          rejectInput(lengths.length === 0 ? "missing Content-Length" : "duplicate Content-Length");
          return;
        }
        const contentLen = Number(lengths[0][1]);
        if (!Number.isSafeInteger(contentLen) || contentLen < 0 || contentLen > MAX_MCP_FRAME_BYTES) {
          rejectInput("Content-Length exceeds " + MAX_MCP_FRAME_BYTES + " bytes");
          return;
        }
        rawBuffer = rawBuffer.subarray(headerEnd + sepLen);
        lineScanStart = 0;
        pendingBodyBytes = contentLen || null;
        continue;
      }

      const nl = rawBuffer.indexOf(0x0a, lineScanStart);
      if (nl < 0) {
        lineScanStart = rawBuffer.length;
        if (rawBuffer.length > MAX_MCP_FRAME_BYTES) rejectInput("JSON line exceeds 16 MiB");
        return;
      }
      lineScanStart = 0;
      if (nl > MAX_MCP_FRAME_BYTES) {
        rejectInput("JSON line exceeds 16 MiB");
        return;
      }
      const line = rawBuffer.subarray(0, nl).toString("utf8").trim();
      rawBuffer = rawBuffer.subarray(nl + 1);
      if (!line) continue;
      try {
        dispatch(JSON.parse(line), "line");
      } catch {
        // Ignore malformed JSON line
      }
    }
  }

  const handleInputClosed = () => {
    if (closing) return;
    closing = true;
    const waitForPendingWrites = () => {
      if (stdoutBroken || process.stdout.destroyed || pendingWrites.size === 0) {
        return Promise.resolve();
      }
      return Promise.race([
        Promise.allSettled(Array.from(pendingWrites)),
        new Promise((resolve) => {
          process.stdout.once("error", resolve);
          process.stdout.once("close", resolve);
        }),
      ]);
    };
    const drainInFlight = inFlight.size > 0 ? Promise.allSettled(Array.from(inFlight)) : Promise.resolve();
    void drainInFlight
      .then(() => server.close())
      .then(() => waitForPendingWrites())
      .finally(() => process.exit(0));
  };
  closeInput = handleInputClosed;
  process.stdin.on("data", (chunk) => {
    if (inputRejected || closing) return;
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
    // Keep complete single-chunk frames zero-copy. For fragmented frames grow
    // geometrically instead of recopying the entire prefix on every read.
    if (!rawBuffer.length) {
      rawBuffer = buf;
    } else {
      const needed = rawBuffer.length + buf.length;
      if (storage.length < needed) {
        storage = Buffer.allocUnsafe(Math.max(needed, Math.min(2 * needed, MAX_MCP_FRAME_BYTES)));
      }
      if (rawBuffer.buffer !== storage.buffer || rawBuffer.byteOffset !== storage.byteOffset) {
        rawBuffer.copy(storage);
      }
      buf.copy(storage, rawBuffer.length);
      rawBuffer = storage.subarray(0, needed);
    }
    drain();
    if (!rawBuffer.length) {
      rawBuffer = Buffer.alloc(0);
      storage = Buffer.alloc(0);
    }
  });
  process.stdin.on("end", handleInputClosed);
  process.stdin.on("close", handleInputClosed);
  process.stdin.resume();
}

if (require.main === module) {
  startStdioServer();
}

module.exports = {
  APP_RESOURCE_URI,
  SIDEBAR_RESOURCE_URI,
  CONSOLE_RESOURCE_URI,
  APP_MIME_TYPE,
  isOpenWorldHintEnabled,
  isAppOnlyTool,
  isExposeAllEnabled,
  filterToolsForClient,
  buildSafetyAudit,
  buildSafetyPolicy,
  formatSafetyLines,
  createStdioDispatcher,
  createConductorServer,
  sanitizeTaskSummary,
  runDoctorCli,
};
