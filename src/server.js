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
const { buildConsoleHtml, buildSidebarHtml } = require("./ui-builder");
const { truncateText } = require("./event-parser");
const { validateToolArguments, projectToolArguments } = require("./validate");
const VERSION = require("./version");

const TOOL_VALIDATION_OVERRIDES = {
  codex_list_tasks: {
    skipBoundsFields: new Set(["limit"]),
    skipEnumFields: new Set(["status"]),
  },
  codex_wait: {
    skipBoundsFields: new Set(["timeoutMs"]),
  },
};

const SIDEBAR_RESOURCE_URI = "ui://codex-conductor/sidebar.html";
const CONSOLE_RESOURCE_URI = "ui://codex-conductor/console.html";
const APP_RESOURCE_URI = CONSOLE_RESOURCE_URI;
const APP_MIME_TYPE = "text/html;profile=mcp-app";
const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
]);
const MAX_RESULT_TEXT_CHARS = 24000;
const COMPACT_HANDOFF_CHARS = 4000;

/**
 * Declared policy commitments (not runtime-measured assertions).
 */
function buildSafetyPolicy() {
  return {
    noCookieOrSessionAccess: true,
    noCredentialExfiltration: true,
    localOnlyStorage: true,
  };
}

/**
 * Compute verifiable official CLI & local hygiene diagnostics from runtime health.
 * Distinguishes measured binary/runtime properties from declared policy commitments.
 * Note: `zeroCookieOrSessionAccess`, `zeroCredentialExfiltration`, and `localOnlyStorage`
 * are dual-written here for v0.9 compatibility (deprecated; moved to `safetyPolicy`, removed in v0.10).
 * @param {any} health
 */
function buildSafetyAudit(health) {
  const binaryOk = Boolean(health?.binary ? health.binary.ok : health?.ok);
  const versionVerified = Boolean(health?.ok && health?.version);
  const binarySource = String(health?.binary?.source || (health?.ok ? "test-or-custom" : "unknown"));
  const isCustomOverride =
    binarySource.includes("CODEX_PATH") ||
    binarySource.includes("CODEX_CLI_PATH") ||
    binarySource === "option:codexPath";
  const officialCliOnly = Boolean(binaryOk && versionVerified && !isCustomOverride);
  const shellFallback = Boolean(health?.binary?.needsShellFallback);
  return {
    officialCliOnly,
    officialCliProtocolOnly: true,
    binarySource,
    customOverride: isCustomOverride,
    binaryProvenance: isCustomOverride
      ? "custom-override"
      : (binaryOk && versionVerified ? "discovered-unverified" : "missing"),
    provenanceVerified: false,
    shellFallback,
    // Deprecated v0.9 compatibility aliases (canonical values live under `safetyPolicy`; removed in v0.10)
    zeroCookieOrSessionAccess: true,
    zeroCredentialExfiltration: true,
    localOnlyStorage: true,
    note: isCustomOverride
      ? `Custom binary override (${binarySource}) is active; official CLI flags are used without scraping cookies or browser sessions, though binary provenance is user-supplied.`
      : (officialCliOnly
          ? `Discovered local Codex CLI (${binarySource}) via official CLI flags without scraping cookies or OAuth tokens (OS publisher signature not verified).`
          : "Codex CLI discovery or version probe did not complete; runtime executes official CLI flags only."),
  };
}

/**
 * Shared text formatter for `codex_doctor` and CLI `--doctor` safety lines so both entry points stay consistent.
 * @param {ReturnType<typeof buildSafetyAudit>} audit
 * @param {any} [health]
 * @returns {string[]}
 */
function formatSafetyLines(audit, health) {
  const a = audit || {};
  const lines = [
    `Official Protocol Safety: officialCliOnly=${Boolean(a.officialCliOnly)}, provenance=${a.binaryProvenance || "missing"}, provenanceVerified=${Boolean(a.provenanceVerified)}, shellFallback=${Boolean(a.shellFallback)}`,
    "Policy (declared, not measured): noCookieOrSessionAccess, noCredentialExfiltration, localOnlyStorage",
  ];
  if (a.shellFallback || health?.binary?.needsShellFallback) {
    const bin = health?.binary?.executable || health?.binary?.spawnCommand || "unknown";
    const reason = health?.binary?.source || "cmd-shim";
    lines.push(`Shell fallback: ACTIVE (binary=${bin}, reason=${reason})`);
  }
  return lines;
}

/**
 * Advertise network access by default unless explicitly disabled.
 * @param {Record<string, string | undefined>} [env]
 */
function isOpenWorldHintEnabled(env = process.env) {
  const v = String(env.CODEX_OPEN_WORLD_HINT || "").trim().toLowerCase();
  return v !== "0" && v !== "false" && v !== "no";
}

/**
 * A tool is app-only when its UI visibility is exactly ["app"].
 * @param {Record<string, any>} tool
 */
function isAppOnlyTool(tool) {
  const v = tool && tool._meta && tool._meta.ui && tool._meta.ui.visibility;
  return Array.isArray(v) && v.length === 1 && v[0] === "app";
}

/**
 * Escape hatch for registries/inspectors (e.g. Glama) that connect without UI extensions.
 * @param {Record<string, string | undefined>} [env]
 */
function isExposeAllEnabled(env = process.env) {
  const v = String(env.CODEX_CONDUCTOR_EXPOSE_ALL_TOOLS || "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

/**
 * Hide app-only tools from clients that cannot render MCP Apps UI.
 * @param {any[]} tools
 * @param {{ supportsUi?: boolean, exposeAll?: boolean }} opts
 */
function filterToolsForClient(tools, { supportsUi = false, exposeAll = false } = {}) {
  if (supportsUi || exposeAll) return tools;
  return tools.filter((t) => !isAppOnlyTool(t));
}

/**
 * Summarize a task cleanly without overflowing CallToolResult size limits.
 * @param {Record<string, any>} task
 * @param {{ includeEvents?: boolean, includeReworkHistory?: boolean, resolvedReworkHistory?: any[], maxMessageChars?: number, compactReview?: boolean }} [opts]
 */
function sanitizeTaskSummary(task, opts = {}) {
  if (!task) return null;
  const maxMsg = typeof opts.maxMessageChars === "number" ? opts.maxMessageChars : MAX_RESULT_TEXT_CHARS;
  const canonicalHistory = Array.isArray(opts.resolvedReworkHistory)
    ? opts.resolvedReworkHistory
    : Array.isArray(task.reworkHistory)
      ? task.reworkHistory
      : [];
  const includeReworkHistory = opts.includeReworkHistory === true;
  const out = {
    taskId: task.taskId,
    kind: task.kind,
    role: task.role,
    roleLabel: task.roleLabel,
    title: task.title,
    status: task.status,
    phase: task.phase || task.status,
    cwd: task.cwd,
    worktreePath: task.worktreePath,
    sandbox: task.sandbox,
    autoApprove: task.autoApprove,
    worktree: task.worktree,
    ephemeral: Boolean(task.ephemeral),
    model: task.model,
    reasoningEffort: task.reasoningEffort || null,
    serviceTier: task.serviceTier || null,
    requestedServiceTier: task.requestedServiceTier || null,
    serviceTierDegraded: Boolean(task.serviceTierDegraded),
    serviceTierWarning: task.serviceTierWarning || null,
    provider: task.provider || null,
    sessionKey: task.sessionKey || null,
    reusedSession: Boolean(task.reusedSession),
    compactMode: Boolean(task.compactMode),
    codexThreadId: task.codexThreadId,
    parentTaskId: task.parentTaskId,
    parentThreadId: task.parentThreadId,
    reworkRootTaskId: task.reworkRootTaskId || null,
    reworkRound: typeof task.reworkRound === "number" ? task.reworkRound : 0,
    reworkFeedback: task.reworkFeedback ? truncateText(task.reworkFeedback, 1200) : null,
    reworkFindings: includeReworkHistory && Array.isArray(task.reworkFindings) ? task.reworkFindings.slice(0, 20) : [],
    reworkSourceReviewTaskId: task.reworkSourceReviewTaskId || null,
    reworkHistoryCount: canonicalHistory.length,
    reworkHistory: includeReworkHistory ? canonicalHistory.slice(-20) : [],
    exitCode: task.exitCode,
    createdAt: task.createdAt,
    startedAt: task.startedAt,
    updatedAt: task.updatedAt,
    finishedAt: task.finishedAt,
    usage: task.usage,
    filesChanged: task.filesChanged || [],
    gitDelta: task.gitDelta || null,
    commandsRunCount: task.commandsRunCount || 0,
    eventsCount: task.eventsCount || 0,
    lastMessage: truncateText(task.lastMessage || "", maxMsg),
    reviewResult: compactReviewSummary(task.reviewResult, opts.compactReview),
    error: task.error ? truncateText(task.error, 4000) : null,
  };
  if (opts.includeEvents) {
    out.recentEvents = Array.isArray(task.recentEvents) ? task.recentEvents.slice(-40) : [];
  }
  return out;
}

function compactReviewSummary(reviewResult, compact = false) {
  if (!reviewResult || typeof reviewResult !== "object") return reviewResult || null;
  if (!compact) return reviewResult;
  const rawJson = JSON.stringify(reviewResult);
  if (rawJson.length <= COMPACT_HANDOFF_CHARS) return reviewResult;
  const allFindings = Array.isArray(reviewResult.findings) ? reviewResult.findings : [];
  const base = {
    verdict: reviewResult.verdict,
    riskLevel: reviewResult.riskLevel,
    summary: truncateText(reviewResult.summary || "", 600),
    findingsCount: allFindings.length,
    findings: [],
    truncated: true,
  };
  let budget = COMPACT_HANDOFF_CHARS - JSON.stringify(base).length;
  for (const f of allFindings) {
    const slim = {
      severity: f.severity,
      file: f.file,
      line: f.line,
      title: truncateText(f.title || "", 160),
      detail: truncateText(f.detail || "", 260),
      suggestion: truncateText(f.suggestion || "", 200),
    };
    const cost = JSON.stringify(slim).length + 2;
    if (cost > budget) break;
    base.findings.push(slim);
    budget -= cost;
  }
  return base;
}

/**
 * Create a testable Codex Conductor MCP Server instance.
 * @param {{
 *   dataDir?: string,
 *   store?: TaskStore,
 *   telemetry?: TelemetryStore,
 *   sharedSessions?: SharedSessionStore,
 *   externalProviders?: ExternalProviderStore,
 *   appServerClient?: AppServerClient,
 *   taskManager?: TaskManager,
 *   updateChecker?: UpdateChecker,
 *   updateFetchFn?: typeof globalThis.fetch,
 *   autoCheckUpdates?: boolean,
 *   env?: Record<string, string | undefined>,
 *   now?: () => number,
 *   healthInspector?: (opts?: any) => Promise<any>,
 *   version?: string,
 *   uiBaseDir?: string,
 *   openWorldHint?: boolean,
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
    });
  if (opts.autoCheckUpdates !== false) {
    updateChecker.triggerBackgroundCheck();
  }
  const healthInspector = opts.healthInspector || inspectCodexHealth;
  const openWorld = typeof opts.openWorldHint === "boolean" ? opts.openWorldHint : isOpenWorldHintEnabled();
  let cachedHealth = null;
  let cachedHealthAt = 0;

  const clientState = {
    supportsUi: false,
    entrypoints: [],
  };

  async function getHealth(force = false) {
    const now = Date.now();
    if (force || !cachedHealth || now - cachedHealthAt >= 15000) {
      cachedHealth = await healthInspector();
      cachedHealthAt = now;
    }
    const appServerStderrTail =
      typeof appServerClient.getStderrTail === "function"
        ? appServerClient.getStderrTail()
        : "";
    return {
      ...cachedHealth,
      store: store.getHealth(),
      appServer: {
        running: typeof appServerClient.isRunning === "function" ? appServerClient.isRunning() : false,
        stderrTail: appServerStderrTail,
      },
    };
  }

  const workspace = { type: "string", description: "Optional existing working directory, absolute or relative to the server cwd (default: server cwd)." };
  const taskTitle = { type: "string", description: "Optional short console label; defaults to a prompt excerpt." };
  const cliModel = { type: "string", description: "Optional Codex CLI model ID from codex_list_models. Defaults to the saved preference; 'auto' uses CLI configuration. External IDs are rejected." };
  const cliProvider = { type: "string", description: "Optional CLI model_provider name (letters, digits, _, . or -). Defaults to the saved provider; 'auto' follows config.toml." };
  const cliEffort = {
    type: "string",
    enum: ["low", "medium", "high", "xhigh"],
    description: "Optional CLI reasoning effort: low, medium, high or xhigh. Defaults to the saved preference, then CLI configuration.",
  };
  const cliServiceTier = {
    type: "string",
    description: "Optional Codex speed tier override ('standard', 'priority' with alias 'fast', 'ultrafast', 'flex', or 'auto' to bypass saved preference). Validated locally against the selected model's serviceTiers; unsupported explicit tiers return isError: true listing available tiers.",
  };
  const savedServiceTier = {
    type: "string",
    description: "Optional default Codex speed tier: 'standard', 'priority' (alias 'fast'), 'ultrafast' or 'flex'. Omit to keep the current setting; 'auto' or '' clears the override. Incompatible models degrade explicitly to standard with a warning.",
  };
  const reworkFindingsSchema = {
    type: "array",
    items: {
      description: "Finding string or object { severity?, file?, line?, title?, detail?, suggestion? } describing an acceptance issue to fix.",
    },
    description: "Optional list of structured review findings or issue strings to fix. When omitted and reviewTaskId is provided, imports findings from that review task.",
  };
  const ephemeral = { type: "boolean", description: "Optional: omit the run from Codex CLI history, not local task records. Defaults to true if CODEX_EPHEMERAL=1, otherwise defaultEphemeral (initially false)." };
  const syncWaitMs = {
    type: "integer", minimum: 0, maximum: 150000,
    description: "Optional foreground wait in ms (0-150000, default 0 for immediate handoff; positive waits start at 100). Expiry does not cancel the worker.",
  };
  const idleTimeoutMs = {
    type: "integer", minimum: 0,
    description: "Optional CLI inactivity limit in ms before termination (>=0; 0 disables). Defaults to CODEX_IDLE_TIMEOUT_MS or 300000.",
  };
  const skipGitRepoCheck = { type: "boolean", description: "Optional: bypass the CLI Git repository check for a trusted directory (default false)." };
  const images = { type: "array", items: { type: "string" }, description: "Optional local image paths to attach via CLI -i, e.g. ['ui.png']; none by default." };
  const outputSchema = { type: "object", description: "Optional JSON Schema for the final response, saved in the task directory and passed via --output-schema. Omit for ordinary text." };
  const extraContext = { type: "string", description: "Optional background text for this prompt only; omitted by default." };
  const sharedContext = {
    sessionKey: { type: "string", description: "Optional workspace path or session slug (e.g. 'api-v2'); defaults to cwd and falls back to it on workspace mismatch." },
    sessionContext: {
      description: 'Optional plain string note (appended as a decision when sharing is on) or object { goal?, decisions?, constraints?, appendDecision?, appendConstraint? }. Use strings except for the two string arrays, e.g. {"goal":"Fix CI","constraints":["No new dependencies"]}. Omit for no brief change.',
    },
    reuseSession: { type: "boolean", description: "Optional: allow reuse of a compatible CLI thread when autoShareSession is on (default true). False starts fresh without disabling brief sharing." },
  };
  const threadRun = {
    taskId: { type: "string", description: "Prior Conductor task ID (cdx_...) with a captured codexThreadId. Required unless threadId is supplied; also supplies cwd and model defaults." },
    threadId: { type: "string", description: "Codex thread ID from codex_status, required without taskId. Takes precedence over the task's captured thread ID." },
    cwd: { type: "string", description: "Optional existing directory path. Defaults to the parent task's cwd, then the server cwd." },
    title: taskTitle,
    model: { type: "string", description: "Optional Codex CLI model ID, not an external model. Defaults to the parent task model, then saved preference; 'auto' follows CLI configuration." },
    provider: cliProvider,
    reasoningEffort: cliEffort,
    serviceTier: cliServiceTier,
    worktree: { type: "boolean", description: "Optional: request an isolated Git working tree via --worktree (default false; edits may affect the current checkout)." },
    syncWaitMs,
    idleTimeoutMs,
    skipGitRepoCheck,
    images,
    outputSchema,
  };

  const providerSetting = { type: "string", description: "Optional model_provider name from config.toml (letters, digits, _, . or -; e.g. 'magpie'). Omit, pass an empty string or 'auto' to clear the override." };
  const collaboration = { type: "boolean", description: "Required: true allows new Codex runs; false blocks codex_ask, codex_dispatch, codex_resume, codex_fork, codex_review and codex_rework without stopping active tasks." };
  const modelRefresh = { type: "boolean", description: "Optional: bypass the 60s Codex model cache (default false). External models come from local provider records." };
  const preferredModel = { type: "string", description: "Optional Codex CLI model ID, e.g. gpt-5-codex. Registered external IDs are rejected. Omit to keep the setting; 'auto' or empty clears it." };
  const fastModel = { type: "string", description: "Optional CLI ID or external providerId/modelId for codex_ask in Quota-Saver mode. Omit to keep; 'auto' or empty clears the override." };
  const uiEffort = {
    type: "string", enum: ["", "auto", "low", "medium", "high", "xhigh"],
    description: "Optional CLI effort: low, medium, high or xhigh. Omit to keep the current setting; 'auto' or an empty string restores CLI defaults.",
  };
  const quotaSaverMode = { type: "boolean", description: "Optional: request concise handoffs, shorten results and use fastModel for codex_ask when set. Omit to keep current setting (initially true)." };
  const autoShareSession = { type: "boolean", description: "Optional: share workspace briefs and allow compatible thread reuse across runs. Omit to keep current setting (initially true)." };
  const threadManagement = {
    action: {
      type: "string", enum: ["list", "archive", "clear_project", "reset_app_server"],
      description: "Required: list threads and tasks, archive one thread, clear_project to delete finished project tasks, or reset_app_server to drop the local connection and caches.",
    },
    threadId: { type: "string", description: "Required for archive only: nonblank Codex thread ID from appServer.threads, not a Conductor task ID." },
    projectPath: { type: "string", description: "For clear_project, supply the exact task cwd path. Omitted or blank removes nothing; subdirectories are not matched." },
    archived: { type: "boolean", description: "Optional: list archived Codex threads instead of active ones (default false). Does not filter local tasks." },
    limit: { type: "integer", minimum: 1, maximum: 100, description: "Optional maximum Codex threads to list (1-100, default 30). The local list is independently capped at 50." },
  };
  const briefFields = {
    cwd: { type: "string", description: "Optional workspace directory path. Used as the lookup key if no explicit key is provided (default: server cwd); stored on update when supplied." },
    goal: { type: "string", description: "Optional replacement goal on update, trimmed to 600 characters. Empty clears it; omission leaves it unchanged." },
    decisions: { type: "array", items: { type: "string" }, description: "Optional replacement decisions on update. Keeps the last 12 nonblank strings. [] clears; omission preserves existing entries." },
    constraints: { type: "array", items: { type: "string" }, description: "Optional replacement constraints on update. Keeps the last 12 nonblank strings. [] clears; omission preserves existing entries." },
  };
  const briefKey = { type: "string", description: "Optional session slug (e.g. 'api-v2') or workspace path; overrides cwd for lookup. Defaults to cwd, then the server directory." };
  const focusTask = { type: "string", description: "Optional Conductor task ID (cdx_...) to select. Missing or unknown IDs select the newest task, if any." };
  const appOnly = 'App-only UI tool (visibility: ["app"], 0 LLM tokens); invoked by the MCP App iframe UI rather than the model. ';
  const snapshotDetails =
    "Server snapshot reads local state, 15s-cached health, Git diff, and cached quota/models without changing repository files or settings (opened UI views may separately call app-only tools for live quota/models). ";
  const snapshotFields =
    "structuredContent with version, updateCheck, health, safetyAudit, settings, 7-day telemetry, sessions, externalProviders, providerPresets, quota, models, stats, tasks (up to 50), selectedTaskId, selectedTask and selectedDiff (16 KiB patch budget).";

  const tools = [
    {
      name: "codex_doctor",
      title: "Codex Environment Doctor",
      description:
        "Diagnose the local Codex CLI, authentication, relay readiness and Git installation. " +
        "Use before dispatch or after setup failures, not for model discovery (codex_list_models). " +
        "Read-only, idempotent checks run local version, help and login status commands, probe loopback ports and read cached update-check status without network blocking. Health is cached for 15s; no repository or config edits. " +
        "Returns diagnostic text (including current vs cached latest version) and structuredContent with ok, binary, version, auth, git, capabilities, warnings, settings, safetyAudit and updateCheck.",
      inputSchema: {
        type: "object",
        properties: {
          refresh: { type: "boolean", description: "Optional: force fresh local health probes instead of using the 15s cache (default false)." },
        },
        additionalProperties: false,
      },
      annotations: {
        title: "Codex Environment Doctor",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: "codex_ask",
      title: "Ask Codex (Fast Read-Only Consultation)",
      description:
        "Ask Codex or an enabled external model a repository question. " +
        "Use for analysis or a second opinion, not edits (codex_dispatch) or a Git diff review (codex_review). " +
        "Read-only against the repository (sandbox='read-only'; never edits repository files or user configuration). Each non-idempotent external LLM call sends context to the provider and logs local run metadata (and shared context when enabled). " +
        "Waits 45s by default, then continues in the background. Collaboration Mode OFF, a blank prompt or an unsupported explicit serviceTier returns isError: true; incompatible saved preferredServiceTier degrades explicitly to standard with a warning. " +
        "Returns status or answer text and structuredContent {settled, timedOut, task} with taskId and lastMessage (4000 chars in Quota-Saver mode, 24000 otherwise).",
      inputSchema: {
        type: "object",
        properties: {
          prompt: { type: "string", description: "Required nonblank question, e.g. 'Why can this request time out?'" },
          cwd: workspace,
          role: {
            type: "string",
            enum: ["second_opinion", "reviewer", "debugger", "custom"],
            description: "Optional analysis preset: second_opinion (default), reviewer, debugger or custom. All are read-only.",
          },
          title: taskTitle,
          model: { type: "string", description: "Optional CLI ID or enabled external providerId/modelId. Defaults to fastModel in Quota-Saver mode if set, then preferredModel. 'auto' follows CLI configuration." },
          provider: cliProvider,
          reasoningEffort: cliEffort,
          serviceTier: cliServiceTier,
          files: { type: "array", items: { type: "string" }, description: "Optional focus paths relative to cwd, e.g. ['src/api.js']. External calls read up to the first 12 readable paths resolved lexically within cwd (approx. 64 KiB snippet budget). Default none." },
          extraContext,
          ...sharedContext,
          ephemeral,
          syncWaitMs: {
            type: "integer",
            minimum: 0,
            maximum: 150000,
            description: "Optional foreground wait in ms (0-150000, default 45000). Zero returns immediately; positive waits start at 100. Expiry leaves the task running.",
          },
          idleTimeoutMs: {
            type: "integer",
            minimum: 0,
            description: "Optional nonnegative ms. CLI idle limit defaults to CODEX_IDLE_TIMEOUT_MS or 300000 (0 disables). External request timeout defaults to 120000 on omission or 0; positive values have a 1000 ms floor.",
          },
          skipGitRepoCheck,
        },
        required: ["prompt"],
        additionalProperties: false,
      },
      annotations: {
        title: "Ask Codex (Fast Read-Only Consultation)",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: openWorld,
      },
    },
    {
      name: "codex_dispatch",
      title: "Dispatch Codex Worker",
      description:
        "Launch a Codex CLI worker for a role-based task. " +
        "Use for implementation or refactoring, not quick questions (codex_ask), diff reviews (codex_review) or an explicit thread continuation (codex_resume). " +
        "Each call starts a distinct task, sends context to the provider and records local run data. The default implementer can run commands and overwrite files. Writes outside isolated worktrees serialize per Git root. " +
        "Returns immediately unless syncWaitMs is positive; timeout leaves work running. Collaboration Mode OFF, invalid cwd, exceeding the default 4-worker concurrency limit on immediate launch (queued writers fail later if full), an external model or an unsupported explicit serviceTier returns isError: true (incompatible saved preferredServiceTier degrades explicitly to standard with a warning). " +
        "Returns status or handoff text and structuredContent {settled, timedOut, task} with taskId and lastMessage (4000 chars in Quota-Saver mode, 24000 otherwise).",
      inputSchema: {
        type: "object",
        properties: {
          prompt: { type: "string", description: "Required nonblank task instructions with scope and expected outcome, e.g. 'Fix the parser and run its tests'." },
          cwd: workspace,
          role: {
            type: "string",
            enum: ["implementer", "refactorer", "reviewer", "debugger", "second_opinion", "custom"],
            description: "Optional prompt and permission preset: implementer (default), refactorer, reviewer, debugger, second_opinion or custom.",
          },
          title: taskTitle,
          sandbox: {
            type: "string",
            enum: ["read-only", "workspace-write", "danger-full-access"],
            description: "Optional CLI access policy. Defaults to workspace-write for implementer/refactorer and read-only otherwise. danger-full-access removes sandbox restrictions.",
          },
          autoApprove: {
            type: "boolean",
            description: "Optional: pass --approve-for-me only for workspace-write. Defaults to true for implementer/refactorer, false otherwise.",
          },
          worktree: {
            type: "boolean",
            description: "Optional: request an isolated Git checkout via --worktree. Defaults to true for refactorer, false otherwise.",
          },
          model: cliModel,
          provider: cliProvider,
          profile: { type: "string", description: "Optional named CLI profile from ~/.codex/config.toml (-p). No override by default; specifying a profile prevents thread reuse." },
          reasoningEffort: cliEffort,
          serviceTier: cliServiceTier,
          ...sharedContext,
          files: {
            type: "array",
            items: { type: "string" },
            description: "Optional file paths to highlight in the prompt, e.g. ['src/parser.js']. Defaults to none; not an access restriction.",
          },
          acceptanceCriteria: {
            type: "string",
            description: "Optional text specifying checks for the worker, e.g. 'npm test passes'. No extra checks requested by default.",
          },
          extraContext,
          images,
          ephemeral,
          syncWaitMs,
          idleTimeoutMs,
          skipGitRepoCheck,
          outputSchema,
        },
        required: ["prompt"],
        additionalProperties: false,
      },
      annotations: {
        title: "Dispatch Codex Worker",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: openWorld,
      },
    },
    {
      name: "codex_wait",
      title: "Wait for Codex Workers",
      description:
        "Wait via in-process events for specified Codex tasks to reach a terminal state (completed, failed, cancelled or interrupted). " +
        "Use after dispatch, fork or review, not for an immediate snapshot (codex_status) or ID lookup (codex_list_tasks).\n" +
        "Behavior: Read-only, idempotent and local-only (no network I/O or file writes); works with Collaboration Mode OFF. " +
        "Checks current states first and returns immediately if satisfied; otherwise listens on task_finished without polling. " +
        "Timeout never cancels workers, and concurrent waits on overlapping taskIds do not interfere.\n" +
        "Parameters: Pick mode='all' for parallel fan-in or mode='any' for the first finish/failure; example: {taskIds: ['cdx_20261212101500_a1b2c3'], mode: 'all', timeoutMs: 60000}. " +
        "When every ID is missing, mode='all' settles immediately (settled=true, tasks=[]) while mode='any' waits until timeoutMs expires. " +
        "Duplicate taskIds yield duplicate entries; out-of-range timeoutMs clamps to 500-120000ms; [] or [''] returns isError: true without structuredContent.\n" +
        "Returns: Status lines (600-char lastMessage preview and 4000-char error budgets, plus truncation markers) and structuredContent {settled, timedOut, mode, tasks, missingTaskIds}; tasks omit recentEvents and use a 24000-char lastMessage budget (4000 in Quota-Saver mode, which compacts large reviewResult objects with truncated=true).",
      inputSchema: {
        type: "object",
        properties: {
          taskIds: {
            type: "array",
            items: { type: "string" },
            minItems: 1,
            description: "Required nonempty array of Conductor task IDs (cdx_...), not thread IDs. Unknown IDs appear in missingTaskIds.",
          },
          mode: {
            type: "string",
            enum: ["all", "any"],
            description: "Optional completion condition: all known tasks (all, default) or the first terminal task (any), including failures and cancellations.",
          },
          timeoutMs: {
            type: "integer",
            minimum: 500,
            maximum: 120000,
            description: "Optional maximum wait in milliseconds (500-120000; default 25000).",
          },
        },
        required: ["taskIds"],
        additionalProperties: false,
      },
      annotations: {
        title: "Wait for Codex Workers",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: "codex_resume",
      title: "Resume Codex Thread",
      description:
        "Continue an existing Codex thread with a follow-up prompt. " +
        "Use to feed test failures back into the same conversation, not to explore an independent alternative (codex_fork). " +
        "Each call runs codex exec resume, contacts the provider, records a new local task and may overwrite workspace files. Returns immediately by default; a positive syncWaitMs waits without cancelling on expiry. " +
        "Collaboration Mode OFF, missing thread information, an external model or an unsupported explicit serviceTier returns isError: true; incompatible saved preferredServiceTier degrades explicitly to standard with a warning. " +
        "Returns status or handoff text and structuredContent {settled, timedOut, task} with parentThreadId and a 24000-character lastMessage budget (Quota-Saver limits only the text handoff to 4000).",
      inputSchema: {
        type: "object",
        properties: {
          prompt: { type: "string", description: "Required nonblank follow-up instructions, e.g. 'Fix this failing test: ...'." },
          ...threadRun,
        },
        required: ["prompt"],
        additionalProperties: false,
      },
      annotations: {
        title: "Resume Codex Thread",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: openWorld,
      },
    },
    {
      name: "codex_fork",
      title: "Fork Codex Thread",
      description:
        "Branch a Codex thread into a new conversation with its own follow-up prompt. " +
        "Use to test an alternative approach, not to extend the original thread (codex_resume).\n" +
        "Behavior: Requires Collaboration Mode ON, a resolvable Codex CLI and an existing cwd; validates inputs first, then spawns codex exec fork asynchronously against the provider (syncWaitMs timeout never cancels work). " +
        "Because fork passes no CLI sandbox flag, inherited parent sandbox metadata only controls local write-locking (not CLI permissions): non-read-only forks (including threadId-only calls) serialize per Git root and may edit the checkout, while worktree=true passes --worktree to request CLI isolation and skips locking. " +
        "For non-locking launches, 4 running workers reject before task creation and 3 running reject with isError: true after recording a failed task; locking forks queue behind a busy lock (failing later as status='failed' if full) or reject immediately when a free lock hits the 4-worker cap.\n" +
        "Parameters: With both threadId and taskId, threadId picks the source thread while taskId supplies fallback cwd, model, role and sandbox metadata; provider, reasoningEffort and serviceTier never inherit from the parent, model='auto' overrides parentTask.model, and serviceTier ('fast' aliases 'priority') validates locally against model serviceTiers (incompatible saved defaults degrade to standard with a warning). " +
        "syncWaitMs 1-99 clamps to 100ms; example: {taskId: 'cdx_20261212101500_a1b2c3', prompt: 'Try without cache', worktree: true, syncWaitMs: 30000}.\n" +
        "Returns: Status or handoff text (4000-char Quota-Saver message budget, 24000 otherwise, plus header and truncation marker) and structuredContent {settled, timedOut, task} with taskId, status, parentTaskId, parentThreadId, codexThreadId and lastMessage. " +
        "Collaboration Mode OFF, blank prompt, missing thread, invalid cwd or external models return isError: true.",
      inputSchema: {
        type: "object",
        properties: {
          prompt: { type: "string", description: "Required nonblank instructions for the new branch, e.g. 'Try an alternative without caching'." },
          ...threadRun,
        },
        required: ["prompt"],
        additionalProperties: false,
      },
      annotations: {
        title: "Fork Codex Thread",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: openWorld,
      },
    },
    {
      name: "codex_review",
      title: "Cross-Model Code Review",
      description:
        "Run an independent Codex code review on uncommitted changes, a branch diff or a commit. " +
        "Use for code findings, not general Q&A (codex_ask) or fixes (codex_dispatch).\n" +
        "Behavior: Requires Collaboration Mode ON, a resolvable Codex CLI and an existing cwd; read-only against the repository, while contacting the provider and recording local task metadata, telemetry when enabled, and (on completed runs with autoShareSession ON) a shared-session handoff. " +
        "structured mode creates the task dir, collects git status plus up to 120 KiB of diff (untracked files in status only) and writes review-schema.json before spawning codex exec -s read-only --output-schema; native modes run codex exec review (tracked as read-only without -s) without Conductor's 120 KiB input-diff cap. " +
        "Reviews skip write locks: 4 running workers reject before task creation, while 3 running reject with isError: true after recording a failed task.\n" +
        "Parameters: Pick structured for JSON findings or custom prompt criteria, or native modes (uncommitted, base, commit) for native prose reviews. " +
        "In structured mode, commitSha overrides baseBranch, then uncommitted changes (clean trees still run); in native modes, nonblank prompt returns isError: true and unused scope refs are ignored. serviceTier ('fast' aliases 'priority') validates locally against model serviceTiers and incompatible saved defaults degrade to standard with a warning. " +
        "syncWaitMs 1-99 clamps to 100ms; example: {mode: 'structured', baseBranch: 'origin/main', prompt: 'Check error paths', syncWaitMs: 60000}.\n" +
        "Returns: Status or review text (4000-char Quota-Saver message budget, 24000 otherwise, plus header and truncation marker) and structuredContent {settled, timedOut, task} with reviewResult ({verdict, summary, riskLevel, findings} or null) and lastMessage. " +
        "Collaboration Mode OFF, invalid cwd, external models or missing required native refs return isError: true; later CLI errors set task.status='failed'.",
      inputSchema: {
        type: "object",
        properties: {
          cwd: workspace,
          mode: {
            type: "string",
            enum: ["structured", "uncommitted", "base", "commit"],
            description: "Optional: structured (default) requests JSON findings, reviewing uncommitted changes unless scoped. uncommitted, base and commit use native CLI review.",
          },
          baseBranch: { type: "string", description: "Branch ref such as origin/main. Required for base; optional for structured to compare baseBranch...HEAD unless commitSha is set." },
          commitSha: { type: "string", description: "Git commit hash, e.g. a1b2c3d. Required for commit; optional for structured, where it overrides baseBranch." },
          prompt: { type: "string", description: "Optional custom criteria for structured mode only, e.g. 'Check error handling'. Omit for standard review." },
          title: { type: "string", description: "Optional review label, also passed as --title in native modes. Defaults to a mode-specific review title." },
          model: cliModel,
          provider: cliProvider,
          reasoningEffort: cliEffort,
          serviceTier: cliServiceTier,
          ephemeral,
          syncWaitMs,
          idleTimeoutMs,
          skipGitRepoCheck,
        },
        additionalProperties: false,
      },
      annotations: {
        title: "Cross-Model Code Review",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: openWorld,
      },
    },
    {
      name: "codex_rework",
      title: "Rework Completed Codex Task",
      description:
        "Reject a completed Codex task and resume its original thread with structured rework instructions. " +
        "Use to close the acceptance-review loop by feeding findings or rejection notes back to the same worker thread, not for open-ended follow-ups (codex_resume) or alternative branches (codex_fork).\n" +
        "Behavior: Requires Collaboration Mode ON, a resolvable Codex CLI and an existing cwd; marked destructiveHint=true because codex exec resume runs on the original workspace thread and may modify repository files in-place unless worktree=true, and openWorldHint=true because it contacts the Codex provider. " +
        "Validates task status and feedback before spawning: rejects running, queued, cancelled, non-completed, missing-threadId, empty-feedback, external-model or unsupported explicit serviceTier inputs with isError: true without allocating a round. " +
        "Assembles a structured prompt containing the original task goal, numbered findings, reviewer feedback and verification checklist, passes -c service_tier when applicable (degrading incompatible global defaults explicitly to standard with a warning), and persists incrementing reworkRound, reworkRootTaskId and reworkHistory to state.json.\n" +
        "Parameters: Supply taskId plus at least one of feedback, findings or reviewTaskId (which imports structured findings/summary from a prior codex_review task). " +
        "model defaults to the parent task model then saved preference ('auto' follows CLI config); serviceTier overrides preferredServiceTier ('fast' aliases 'priority'). " +
        "Example: {taskId: 'cdx_20261212101500_a1b2c3', reviewTaskId: 'cdx_20261212101800_d4e5f6', feedback: 'Add null guard and unit test', syncWaitMs: 60000}.\n" +
        "Returns: Rework round status or handoff text (including any serviceTier degradation warning) and structuredContent {settled, timedOut, task} with reworkRound, reworkRootTaskId, reworkFeedback, reworkFindings, reworkHistory, serviceTier and lastMessage (4000-char Quota-Saver budget, 24000 otherwise).",
      inputSchema: {
        type: "object",
        properties: {
          taskId: { type: "string", description: "Required Conductor task ID (cdx_...) of a completed task with a captured codexThreadId. Active, cancelled, failed or missing-thread tasks return isError: true." },
          feedback: { type: "string", description: "Optional free-text acceptance feedback or rejection instructions. Required unless findings or a reviewTaskId with findings/summary is supplied." },
          findings: reworkFindingsSchema,
          reviewTaskId: { type: "string", description: "Optional Conductor task ID of a prior codex_review task; imports its structured findings (when findings is omitted) and summary fallback." },
          cwd: { type: "string", description: "Optional existing working directory. Defaults to the source task's cwd, then the server cwd." },
          title: taskTitle,
          model: { type: "string", description: "Optional Codex CLI model ID, not an external model. Defaults to the source task model, then saved preference; 'auto' follows CLI configuration." },
          provider: cliProvider,
          reasoningEffort: cliEffort,
          serviceTier: cliServiceTier,
          worktree: { type: "boolean", description: "Optional: run the rework in an isolated Git working tree via --worktree (default false; in-place edits serialize per Git root)." },
          syncWaitMs,
          idleTimeoutMs,
          skipGitRepoCheck,
          images,
        },
        required: ["taskId"],
        additionalProperties: false,
      },
      annotations: {
        title: "Rework Completed Codex Task",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: openWorld,
      },
    },
    {
      name: "codex_status",
      title: "Get Codex Task Status & Diff",
      description:
        "Inspect one task's current phase, thread ID, events and optional Git diff. " +
        "Use for immediate detail, not ID discovery (codex_list_tasks) or waiting (codex_wait). " +
        "This idempotent local read changes no files or settings. Unknown task IDs return isError: true. " +
        "Returns status text and structuredContent {task, diff} with up to 40 recentEvents by default, a 24000-character lastMessage budget and null diff unless requested.",
      inputSchema: {
        type: "object",
        properties: {
          taskId: { type: "string", description: "Required Conductor task ID (cdx_...) from a worker or codex_list_tasks, not a thread ID." },
          includeEvents: { type: "boolean", description: "Optional: include up to 40 recent events in the structured task (default true)." },
          includeDiff: { type: "boolean", description: "Optional: read Git status and diff with a 32 KiB patch budget, scoped to touched files when a delta exists (default false)." },
        },
        required: ["taskId"],
        additionalProperties: false,
      },
      annotations: {
        title: "Get Codex Task Status & Diff",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: "codex_list_tasks",
      title: "List Codex Tasks",
      description:
        "List local Conductor tasks newest first. " +
        "Use to discover task IDs or filter by state, not to inspect events or diffs (codex_status) or await completion (codex_wait).\n" +
        "Behavior: Synchronous, read-only, idempotent local lookup; works regardless of Collaboration Mode and reads in-memory state (oldest finished tasks prune toward a 200-task limit). " +
        "Filters by exact status first, sorts descending by parsed createdAt (preserving insertion order on equal timestamps), then slices limit entries.\n" +
        "Parameters: Omitted, '' or 'all' skips status filtering; unrecognized nonempty status returns [] without error. " +
        "Omitted, 0 or negative limit falls back to 50; values above 100 are not clamped server-side, though clients may enforce schema bounds (1-100). " +
        "Example: {status: 'running', limit: 10} or {status: 'failed', limit: 5}.\n" +
        "Returns: Task lines (or 'No Codex tasks recorded.') and structuredContent {tasks} with sanitized summaries (taskId, status, phase, role, title, cwd, model, codexThreadId, timestamps, lastMessage/error budgets, gitDelta, reviewResult; no recentEvents). " +
        "No cursor/offset pagination or total count exists; isError: true fires only on internal errors.",
      inputSchema: {
        type: "object",
        properties: {
          status: {
            type: "string",
            enum: ["all", "queued", "running", "completed", "failed", "cancelled", "interrupted"],
            description: "Optional exact state filter: queued, running, completed, failed, cancelled or interrupted. Default all includes every state.",
          },
          limit: { type: "integer", minimum: 1, maximum: 100, description: "Optional maximum number of matching tasks (1-100, default 50)." },
        },
        additionalProperties: false,
      },
      annotations: {
        title: "List Codex Tasks",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: "codex_cancel",
      title: "Cancel Codex Task",
      description:
        "Cancel a queued or running Conductor task locally. " +
        "Use to halt active work, not to inspect status (codex_status) or delete history (codex_manage_threads).\n" +
        "Behavior: Works regardless of Collaboration Mode; updating status needs write access to local state.json, and stopping a running worker needs OS permission to signal its PID. " +
        "Verifies existence first; already terminal tasks (completed, failed, cancelled, interrupted) return immediately without modifying state or overwriting task.error with reason. " +
        "For active tasks, persists status='cancelled' first, then attempts best-effort termination (Windows taskkill /T /F up to 4s; POSIX SIGTERM to the PID, escalating to SIGKILL after 400ms if still alive); waiters unblock as worker exit or cancellation completes. " +
        "Partial workspace edits remain, external HTTP asks cannot be aborted in flight, and failed kills do not roll back cancellation.\n" +
        "Parameters: Example: {taskId: 'cdx_20261212101500_a1b2c3', reason: 'Superseded'}. " +
        "Passing reason='' stores an empty string (returned as task.error=null; only omission uses the default); empty, whitespace, unknown or thread IDs return isError: true without structuredContent.\n" +
        "Returns: Confirmation text and structuredContent {cancelled, alreadyFinished, task} with boolean flags and a sanitized task summary (24000-char lastMessage budget, no recentEvents).",
      inputSchema: {
        type: "object",
        properties: {
          taskId: { type: "string", description: "Required Conductor task ID (cdx_...) from codex_list_tasks or dispatch, not a thread ID." },
          reason: { type: "string", description: "Optional text stored as the task error; defaults to 'Cancelled by user or conductor'." },
        },
        required: ["taskId"],
        additionalProperties: false,
      },
      annotations: {
        title: "Cancel Codex Task",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: "codex_set_provider",
      title: "Set Preferred Codex Provider",
      description:
        "Set or clear Conductor's default Codex CLI provider. " +
        "Use for provider routing, not model selection (codex_set_model) or external endpoint management (codex_ui_providers). " +
        "Saves a reversible preference in state.json, resets the cached codex app-server and forces a local health re-probe on every call without editing ~/.codex/config.toml. Repeating preserves the same preference; invalid names return isError: true. " +
        "Returns the selected provider label and structuredContent {settings, providers}.",
      inputSchema: {
        type: "object",
        properties: {
          provider: providerSetting,
        },
        additionalProperties: false,
      },
      annotations: {
        title: "Set Preferred Codex Provider",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: "codex_set_collab_mode",
      title: "Toggle Collaboration Mode",
      description:
        "Enable or disable Codex collaboration for future runs. " +
        "Use to allow delegation or work solo, not to stop an existing task (codex_cancel). " +
        "Saves a reversible, idempotent flag in local state.json. With Collaboration Mode OFF, codex_ask, codex_dispatch, codex_resume, codex_fork, codex_review and codex_rework return isError: true; monitoring stays available. " +
        "Returns ON/OFF confirmation and structuredContent {settings}.",
      inputSchema: {
        type: "object",
        properties: {
          enabled: collaboration,
        },
        required: ["enabled"],
        additionalProperties: false,
      },
      annotations: {
        title: "Toggle Collaboration Mode",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: "codex_list_models",
      title: "List Available Codex & External Models",
      description:
        "List available Codex CLI models alongside enabled external models for codex_ask. " +
        "Use to discover valid model IDs, not to change defaults (codex_set_model) or diagnose setup (codex_doctor).\n" +
        "Behavior: Read-only and idempotent; works regardless of Collaboration Mode without editing files or config. " +
        "When refresh is false/omitted and a 60s cache matches preferredProvider, returns immediately with no subprocess or network I/O. " +
        "Otherwise runs model/list (8s timeout) over persistent local codex app-server --stdio (started lazily, restarted on provider change, kept alive until reset or shutdown), which may contact the provider. " +
        "Failed lookups never cache errors or clear an earlier valid cache entry and report codex.error inside a normal response; external IDs come from local providers.json.\n" +
        "Parameters: Keep refresh=false normally; pass {refresh: true} to re-query model/list (use codex_manage_threads action='reset_app_server' to reload config.toml, and codex_ui_providers ping for external endpoints). " +
        "External IDs (e.g. 'deepseek/deepseek-reasoner') work only in codex_ask or fastModel.\n" +
        "Returns: Up to 30 text lines (plus heading or empty message) and structuredContent {ok, codex, external, models} (models untruncated; ok is true if codex.ok or external is non-empty).",
      inputSchema: {
        type: "object",
        properties: {
          refresh: modelRefresh,
        },
        additionalProperties: false,
      },
      annotations: {
        title: "List Available Codex & External Models",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: openWorld,
      },
    },
    {
      name: "codex_manage_threads",
      title: "Manage Codex Threads & History",
      description:
        "Manage local Codex threads and Conductor project history. " +
        "Use for lifecycle actions, not simple task lookup (codex_list_tasks) or iframe controls (codex_ui_threads). " +
        "List reads local app-server threads and up to 50 tasks. Other actions archive a thread, permanently remove finished task records and artifacts for one cwd, or stop the cached app-server and clear caches. Do not blindly retry mutations; archive errors return isError: true. " +
        "Returns counts or confirmation and structuredContent {appServer, localTasks} for list (check appServer.ok), otherwise ok with threadId, removed or reset.",
      inputSchema: {
        type: "object",
        properties: threadManagement,
        required: ["action"],
        additionalProperties: false,
      },
      annotations: {
        title: "Manage Codex Threads & History",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    {
      name: "codex_set_model",
      title: "Switch Codex Default Model & Quota-Saver",
      description:
        "Set Conductor's CLI model, fast ask model, reasoning effort, speed tier, Quota-Saver and session sharing preferences. " +
        "Use for persistent defaults, not provider changes (codex_set_provider) or iframe selections (codex_ui_set_model). " +
        "Applies an idempotent, reversible patch to local state.json, leaving omitted settings and ~/.codex/config.toml unchanged. Invalid model IDs, invalid serviceTier values or a registered external model as the CLI default return isError: true; use fastModel for external routing. " +
        "Returns a preference summary and structuredContent {settings}.",
      inputSchema: {
        type: "object",
        properties: {
          model: preferredModel,
          fastModel,
          reasoningEffort: {
            type: "string", enum: ["auto", "low", "medium", "high", "xhigh"],
            description: "Optional default CLI effort: low, medium, high or xhigh. 'auto' restores CLI defaults; omission preserves the current setting.",
          },
          serviceTier: savedServiceTier,
          quotaSaverMode,
          autoShareSession,
        },
        additionalProperties: false,
      },
      annotations: {
        title: "Switch Codex Default Model & Quota-Saver",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: "codex_sync_context",
      title: "Sync Shared Antigravity × Codex Session Context",
      description:
        "Read, update or clear a shared workspace brief for future Codex runs. " +
        "Use for goals, decisions and constraints, not thread archival (codex_manage_threads) or dashboard edits (codex_ui_session).\n" +
        "Behavior: Local-only (no network I/O), works regardless of Collaboration Mode; update and clear require write access to sessions.json. " +
        "get and list read memory; update applies goal, replaces supplied arrays before deduplicated appends (max 12), bumps briefRevision on changes, prunes past 40 sessions and saves; clear deletes the brief, handoffs and thread binding (not the Codex CLI thread). " +
        "Mutations update memory before saving (disk errors leave memory changed), sessions.json has no cross-process lock (last write wins), and completing workers with autoShareSession ON may recreate cleared entries.\n" +
        "Parameters: Empty sessionKey falls through to cwd then server cwd; whitespace or reserved keys ('__proto__', 'constructor', 'prototype') map to 'default'; 2-64 char slugs lowercase and paths resolve with platform casing. " +
        "list ignores other fields; get/clear ignore brief fields; both sessionKey and cwd on update keys by sessionKey while binding cwd. " +
        "Empty updates refresh updatedAt; example: {action: 'update', sessionKey: 'api-v2', cwd: '/repo/app', goal: 'Migrate auth', appendConstraint: 'No new deps'}.\n" +
        "Returns: Summary text and structuredContent {session}, {sessions} for list, or {cleared} for clear; unknown keys return {session: null} or {cleared: false}, and isError: true fires only on persistence errors.",
      inputSchema: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["get", "update", "clear", "list"],
            description: "Required: get one brief, update to create or patch one, clear to delete one, or list all saved sessions by most recent update.",
          },
          cwd: briefFields.cwd,
          sessionKey: briefKey,
          goal: briefFields.goal,
          decisions: briefFields.decisions,
          constraints: briefFields.constraints,
          appendDecision: { type: "string", description: "Optional decision to append after replacement on update. Blank, duplicate or omitted adds nothing; keeps the last 12 decisions." },
          appendConstraint: { type: "string", description: "Optional constraint to append after replacement on update. Blank, duplicate or omitted adds nothing; keeps the last 12 constraints." },
        },
        required: ["action"],
        additionalProperties: false,
      },
      annotations: {
        title: "Sync Shared Antigravity × Codex Session Context",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    {
      name: "codex_open_status",
      title: "Codex Status",
      description:
        "Open the Codex Status sidebar in an MCP Apps-compatible host and return its live snapshot. " +
        "Use for a compact live timeline, not the full dashboard (codex_open_console) or text-only inspection (codex_status).\n" +
        "Behavior: Read-only, idempotent and local-only; works regardless of Collaboration Mode, and non-UI hosts still receive the text summary and snapshot. " +
        "Awaits 15s-cached health (CLI, Git and loopback TCP probes on miss) and a read-only Git diff (16 KiB patch-body budget) for the selected task, plus the 50 newest tasks, settings, retained telemetry totals with a 7-day trend, sessions, sanitized external providers and cached quota/models (opened views may separately call app-only tools for live quota/models). " +
        "Unavailable diffs return available=false, thrown diff errors yield selectedDiff: null, and thrown health errors return isError: true.\n" +
        "Parameters: Omitted, '' or unknown taskId falls back to the newest task without error (selectedTaskId: '', selectedTask: null when empty). " +
        "A valid taskId older than the newest 50 still loads selectedTask (up to 40 recentEvents) and selectedDiff while tasks caps at 50. " +
        "Example: {} for latest activity, or {taskId: 'cdx_20261212101500_a1b2c3'} to pin one worker.\n" +
        "Returns: Task counts (over those 50 tasks, counting queued+running as running) and structuredContent snapshot (version, health, safetyAudit, settings, telemetry, sessions, externalProviders, providerPresets, cached quota/models, stats, tasks, selectedTaskId, selectedTask, selectedDiff).",
      inputSchema: {
        type: "object",
        properties: {
          taskId: focusTask,
        },
        additionalProperties: false,
      },
      annotations: {
        title: "Codex Status",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        ui: { resourceUri: SIDEBAR_RESOURCE_URI },
        "com.google.antigravity/ui": {
          entrypoints: [{ type: "aux_pane", title: "Codex Status" }],
        },
      },
    },
    {
      name: "codex_open_console",
      title: "Codex Conductor",
      description:
        "Open the full Conductor dashboard in a compatible host. " +
        "Use for trends, diffs, review findings and settings, not a compact timeline (codex_open_status) or a task list (codex_list_tasks). " +
        snapshotDetails + "Returns task counts and " + snapshotFields,
      inputSchema: {
        type: "object",
        properties: {
          taskId: focusTask,
        },
        additionalProperties: false,
      },
      annotations: {
        title: "Codex Conductor",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        ui: { resourceUri: CONSOLE_RESOURCE_URI },
        "com.google.antigravity/ui": {
          entrypoints: [
            { type: "global", title: "Codex Conductor" },
            { type: "aux_pane", title: "Codex Monitor" },
          ],
        },
      },
    },
    // App-only tools (callable only by the MCP App iframe)
    {
      name: "codex_ui_snapshot",
      title: "UI Snapshot",
      description:
        "Refresh the current dashboard or sidebar snapshot. " + appOnly +
        "Use for polling, not opening a view; models use codex_open_console or codex_open_status. " +
        snapshotDetails + "Returns 'snapshot' and " + snapshotFields,
      inputSchema: {
        type: "object",
        properties: {
          taskId: focusTask,
        },
        additionalProperties: false,
      },
      annotations: { title: "UI Snapshot", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_cancel_task",
      title: "UI Cancel Task",
      description:
        "Stop a queued or running task from the console. " + appOnly +
        "Use for cancellation, not deletion; models use codex_cancel. " +
        "Marks the local task cancelled and attempts to terminate its process tree without reverting edits. Finished tasks are unchanged on retry; unknown IDs return isError: true. " +
        "Returns 'cancelled' and a refreshed structuredContent snapshot with tasks, stats, selectedTask and selectedDiff.",
      inputSchema: {
        type: "object",
        properties: {
          taskId: { type: "string", description: "Required Conductor task ID (cdx_...) from the UI snapshot. The refreshed view selects this task." },
        },
        required: ["taskId"],
        additionalProperties: false,
      },
      annotations: { title: "UI Cancel Task", readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_clear_finished",
      title: "UI Clear Finished",
      description:
        "Delete finished task history across all projects. " + appOnly +
        "Use for console cleanup, not cancellation or telemetry removal. Models can use codex_manage_threads with clear_project for one directory. " +
        "Permanently removes terminal records from state.json and attempts to delete their local task directories. Active work remains; repeating removes nothing unless more tasks finish. " +
        "Returns 'cleared N' and a fresh structuredContent snapshot with tasks, stats and selectedTask.",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      annotations: { title: "UI Clear Finished", readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_set_provider",
      title: "UI Set Preferred Provider",
      description:
        "Switch or clear the preferred Codex CLI provider from the console header. " + appOnly +
        "Use for CLI routing, not external endpoints (codex_ui_providers); models use codex_set_provider.\n" +
        "Behavior: Works regardless of Collaboration Mode and never edits ~/.codex/config.toml; needs write access to state.json and OS permission for best-effort codex app-server shutdown. " +
        "Runs in order: (1) validates syntax only (^[A-Za-z0-9_.-]+$, without checking config.toml) and saves state.json; (2) resets codex app-server, clearing model/quota caches and rejecting pending app-server RPCs without stopping active codex exec workers; (3) awaits a forced health probe (bypassing 15s cache) and builds a snapshot. " +
        "Syntax errors fail at step 1 with isError: true before side effects; step 2/3 errors do not roll back the saved preference.\n" +
        "Parameters: Omitted, '', whitespace or case-insensitive 'auto' clears the override to null; surrounding whitespace on valid names is trimmed, and unknown-but-valid names save and may fail when Codex CLI runs. " +
        "Example: {provider: 'magpie'} or {provider: 'auto'}.\n" +
        "Returns: 'provider_updated' and a structuredContent snapshot with updated settings.preferredProvider, refreshed health, tasks (up to 50), selectedTask, selectedDiff, and quota/models reset to null.",
      inputSchema: {
        type: "object",
        properties: {
          provider: providerSetting,
        },
        additionalProperties: false,
      },
      annotations: { title: "UI Set Preferred Provider", readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_set_collab_mode",
      title: "UI Toggle Collaboration Mode",
      description:
        "Set Collaboration Mode from the console switch. " + appOnly +
        "Use for future runs, not cancellation; models use codex_set_collab_mode. " +
        "Idempotently saves a reversible flag in local state.json. OFF blocks codex_ask, codex_dispatch, codex_resume, codex_fork, codex_review and codex_rework with isError: true. Active workers continue. " +
        "Returns 'collab_mode_updated' and a structuredContent snapshot including settings.collaborationEnabled, stats and tasks.",
      inputSchema: {
        type: "object",
        properties: {
          enabled: collaboration,
        },
        required: ["enabled"],
        additionalProperties: false,
      },
      annotations: { title: "UI Toggle Collaboration Mode", readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_update_settings",
      title: "UI Update Settings",
      description:
        "Update console privacy, telemetry, quota, sharing and model preferences. " + appOnly +
        "Use for settings, not erasing history (codex_ui_clear_telemetry); models use codex_set_model for routing and sharing. " +
        "Applies an idempotent, reversible patch to local state.json without changing omitted fields or CLI config. Invalid preferredServiceTier values or registered external IDs in preferredModel return isError: true before saving; use fastModel instead. " +
        "Returns 'settings_updated' and a refreshed structuredContent snapshot including settings, telemetry and tasks.",
      inputSchema: {
        type: "object",
        properties: {
          defaultEphemeral: { type: "boolean", description: "Optional: default ask, dispatch and review CLI runs to --ephemeral, skipping CLI history but not local task records (initially false)." },
          telemetryEnabled: { type: "boolean", description: "Optional: record future task metrics in local telemetry.jsonl (initially true). CODEX_TELEMETRY=0 overrides this; existing data stays intact." },
          hideTelemetryContent: { type: "boolean", description: "Optional: omit task titles from new telemetry records, retaining metrics and project names (initially false). CODEX_TELEMETRY_CONTENT=0 forces hiding." },
          showQuotaBanner: { type: "boolean", description: "Optional: show the console quota banner (initially true). Hiding it does not change account limits." },
          autoShareSession,
          quotaSaverMode,
          preferredModel,
          fastModel,
          preferredReasoningEffort: uiEffort,
          preferredServiceTier: savedServiceTier,
        },
        additionalProperties: false,
      },
      annotations: { title: "UI Update Settings", readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_clear_telemetry",
      title: "UI Clear Telemetry",
      description:
        "Erase saved local telemetry history. " + appOnly +
        "Use to reset metrics, not to disable future collection (codex_ui_update_settings) or delete tasks (codex_ui_clear_finished). No model tool clears telemetry. " +
        "Permanently clears telemetry.jsonl without changing settings or task history. Repeating on empty history has no further effect. " +
        "Returns 'telemetry_cleared' and a structuredContent snapshot with refreshed telemetry, settings and tasks.",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      annotations: { title: "UI Clear Telemetry", readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_quota",
      title: "UI Official Codex Quota",
      description:
        "Read official Codex account rate limits for the quota banner. " + appOnly +
        "Use for 5-hour and weekly windows, not usage trends (codex_ui_snapshot). Models can see cached quota via codex_open_console. " +
        "This read-only, idempotent app-server account lookup may contact Codex (60s cache, 8s RPC timeout). No repository or config edits. " +
        "Returns 'quota' and structuredContent {quota} with ok, available and usage windows or a reason when unavailable.",
      inputSchema: {
        type: "object",
        properties: {
          refresh: { type: "boolean", description: "Optional: bypass the 60s account rate-limit cache (default false)." },
        },
        additionalProperties: false,
      },
      annotations: { title: "UI Official Codex Quota", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: openWorld },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_models",
      title: "UI Model Discovery Matrix",
      description:
        "Populate the model picker with Codex and enabled external models. " + appOnly +
        "Use for discovery, not selection (codex_ui_set_model); models use codex_list_models. " +
        "This read-only, idempotent app-server model/list lookup may contact the provider (60s cache, 8s RPC timeout). External IDs come from local records. No repository or config edits. " +
        "Returns 'models' and structuredContent {ok, codex, external, models}; check codex.error for lookup failures.",
      inputSchema: {
        type: "object",
        properties: {
          refresh: modelRefresh,
        },
        additionalProperties: false,
      },
      annotations: { title: "UI Model Discovery Matrix", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: openWorld },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_providers",
      title: "UI External Provider Manager",
      description:
        "Manage external OpenAI-compatible endpoints and probe relay latency. " + appOnly +
        "Use for external CRUD or probes, not CLI routing (codex_set_provider); models read enabled IDs via codex_list_models.\n" +
        "Behavior: Works regardless of Collaboration Mode; mutations and ping write providers.json (0600, no cross-process lock, so cross-process writes are last-write-wins). " +
        "In-process, overlapping upsert or remove during an awaited ping can make ping results stale or prevent them from persisting. " +
        "list reads memory; ping sends GET <baseUrl>/models (6s timeout, saved Bearer key if set), replaces up to 100 cached models on non-empty 2xx lists (filling empty defaultModel) and persists latency/error; ping_local forces a health refresh and TCP-probes config.toml loopback relays (1200ms timeout) without writing providers.json.\n" +
        "Parameters: list/ping_local ignore id and upsert fields; enable/disable/remove/ping use only id. " +
        "On upsert, id lowercases, baseUrl is always required (no user:pass@), omitted name resets to id, blank apiKey keeps the saved secret only when the normalized baseUrl origin is unchanged (changing origin clears the saved key; remove to clear), and models=[] clears cached IDs while keeping omitted defaultModel. " +
        "Example: {action: 'upsert', id: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', defaultModel: 'deepseek-reasoner'}, then {action: 'ping', id: 'deepseek'}.\n" +
        "Returns: 'providers' and structuredContent {action, actionResult, providers, presets} with masked apiKeyPreview; invalid config or unknown id on enable/disable/ping returns isError: true, unknown remove returns removed=false, and ping HTTP/timeout failures return actionResult.ok=false.",
      inputSchema: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["list", "upsert", "enable", "disable", "remove", "ping", "ping_local"],
            description: "Required: list records, upsert a configuration, enable or disable routing, remove a record, ping an endpoint or ping_local to probe configured loopback relays.",
          },
          id: { type: "string", description: "Provider ID required to target a provider (all actions except list and ping_local). Use ^[a-z0-9][a-z0-9_-]{0,31}$, e.g. 'ollama'." },
          name: { type: "string", description: "Optional upsert display label, e.g. 'Local Ollama'. Defaults to the provider ID even on updates." },
          baseUrl: { type: "string", description: "Required for upsert: HTTP(S) API root without /models or /chat/completions, e.g. http://127.0.0.1:11434/v1." },
          apiKey: { type: "string", description: "Optional upsert bearer key stored locally in providers.json. Omit or leave blank to keep the existing key when baseUrl keeps the same normalized origin (origin changes clear it; none for a new provider)." },
          defaultModel: { type: "string", description: "Optional upsert model ID without provider prefix, e.g. 'deepseek-chat'. Omission preserves the current default or starts empty." },
          models: { type: "array", items: { type: "string" }, description: "Optional upsert list of raw model IDs. Keeps up to 100 distinct nonblank IDs; defaults to the saved list or the supplied default model if any." },
          enabled: { type: "boolean", description: "Optional upsert flag for discovery and external ask routing. Defaults to the saved value or true for a new provider." },
        },
        required: ["action"],
        additionalProperties: false,
      },
      annotations: { title: "UI External Provider Manager", readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: openWorld },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_threads",
      title: "UI Thread & History Manager",
      description:
        "Manage threads and project history from the dashboard. " + appOnly +
        "Use for lifecycle actions, not shared brief edits (codex_ui_session); models use codex_manage_threads. " +
        "Lists local app-server threads, archives one, permanently deletes finished tasks and artifacts for an exact cwd, or resets the app-server and caches. Refreshes the list after mutations, potentially restarting the process. Repeats can change state; archive failures return isError: true. " +
        "Returns 'threads' and structuredContent {action, actionResult, appServer, localTasks} with up to 50 local tasks.",
      inputSchema: {
        type: "object",
        properties: threadManagement,
        required: ["action"],
        additionalProperties: false,
      },
      annotations: { title: "UI Thread & History Manager", readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_set_model",
      title: "UI Set Default Model, Effort & Speed Tier",
      description:
        "Save the CLI model, fast ask model, reasoning effort or speed tier from the picker. " + appOnly +
        "Use for model and speed selection, not provider switching (codex_ui_set_provider); models use codex_set_model. " +
        "Idempotently patches local state.json without editing CLI config. Reset to auto to undo overrides. Invalid serviceTier values or a registered external model as the CLI default return isError: true; use fastModel instead. " +
        "Returns 'model_updated' and a structuredContent snapshot including settings, models and tasks.",
      inputSchema: {
        type: "object",
        properties: {
          model: preferredModel,
          fastModel,
          reasoningEffort: uiEffort,
          serviceTier: savedServiceTier,
        },
        additionalProperties: false,
      },
      annotations: { title: "UI Set Default Model, Effort & Speed Tier", readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_rework",
      title: "UI Rework Completed Task",
      description:
        "Dispatch an acceptance rework round from the console task detail or review panel. " + appOnly +
        "Use for 1-click UI rework submission, not model-driven rework; models use codex_rework.\n" +
        "Behavior: Requires Collaboration Mode ON; marked destructiveHint=true because resuming the worker thread may modify workspace files in-place, and openWorldHint=true because it contacts the Codex provider. " +
        "Validates task status (completed with codexThreadId), non-empty feedback/findings and serviceTier before launching codex exec resume asynchronously (syncWaitMs=0), persists incrementing reworkRound and reworkHistory, then builds a refreshed UI snapshot selecting the new rework task.\n" +
        "Parameters: Pass taskId plus feedback, findings and/or reviewTaskId; optional model, reasoningEffort and serviceTier override defaults. Example: {taskId: 'cdx_20261212101500_a1b2c3', reviewTaskId: 'cdx_20261212101800_d4e5f6', feedback: 'Fix boundary check'}.\n" +
        "Returns: 'rework_dispatched' and a full structuredContent snapshot focused on the new rework task; Collaboration Mode OFF, invalid task state, empty feedback or unsupported explicit serviceTier return isError: true.",
      inputSchema: {
        type: "object",
        properties: {
          taskId: { type: "string", description: "Required Conductor task ID (cdx_...) of a completed task with a captured codexThreadId." },
          feedback: { type: "string", description: "Optional editable acceptance feedback text; required unless findings or reviewTaskId supplies issues." },
          findings: reworkFindingsSchema,
          reviewTaskId: { type: "string", description: "Optional source review task ID whose findings triggered this rework." },
          model: { type: "string", description: "Optional Codex CLI model ID override for the rework run." },
          reasoningEffort: cliEffort,
          serviceTier: cliServiceTier,
        },
        required: ["taskId"],
        additionalProperties: false,
      },
      annotations: { title: "UI Rework Completed Task", readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: openWorld },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_session",
      title: "UI Shared Session Context Manager",
      description:
        "List, edit or clear shared workspace briefs from the dashboard. " + appOnly +
        "Use for goals and constraints, not thread archival (codex_ui_threads); models use codex_sync_context.\n" +
        "Behavior: Works regardless of Collaboration Mode; update and clear need write access to sessions.json. " +
        "Applies the action, then awaits a full snapshot (15s-cached health with possible loopback TCP probes, up to 50 tasks, retained telemetry totals with a 7-day trend, 16 KiB patch-body diff); snapshot errors do not roll back saved mutations, and failed saves leave memory mutated. " +
        "update bumps briefRevision on changes and prunes past 40 sessions; clear removes the brief, handoffs and binding (not the Codex CLI thread). " +
        "No cross-process lock guards sessions.json (last write wins), and completing workers with autoShareSession ON can recreate cleared entries.\n" +
        "Parameters: Empty key falls through to cwd then server cwd; whitespace or reserved keys ('__proto__') map to 'default'; 2-64 char slugs lowercase and paths resolve with platform casing. " +
        "list ignores other fields; clear ignores brief fields; schema exposes whole-array replacement only (use codex_sync_context for appends). " +
        "Both key and cwd on update keys by key while binding cwd; empty updates refresh updatedAt, and unknown clear keys no-op. " +
        "Example: {action: 'update', key: 'api-v2', cwd: '/repo/app', goal: 'Ship auth', constraints: ['No new deps']}.\n" +
        "Returns: 'session_updated' (even on list/clear) and a full structuredContent snapshot; write or snapshot errors return isError: true.",
      inputSchema: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["list", "update", "clear"], description: "Required: list saved briefs, update to create or patch one brief, or clear to delete the selected session." },
          key: briefKey,
          ...briefFields,
        },
        required: ["action"],
        additionalProperties: false,
      },
      annotations: { title: "UI Shared Session Context Manager", readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
  ];

  const resources = [
    {
      uri: SIDEBAR_RESOURCE_URI,
      name: "Codex Status Sidebar",
      description: "Minimalist right-pane execution monitor with 7-state particle orb and step timeline.",
      mimeType: APP_MIME_TYPE,
      _meta: { ui: { prefersBorder: false } },
    },
    {
      uri: CONSOLE_RESOURCE_URI,
      name: "Codex Conductor Monitor",
      description: "Full global dashboard for Antigravity × OpenAI Codex orchestration, telemetry, diffs, and reviews.",
      mimeType: APP_MIME_TYPE,
      _meta: { ui: { prefersBorder: false } },
    },
  ];

  function resolveReworkHistory(task) {
    if (!task) return [];
    const root = task.reworkRootTaskId ? store.getTask(task.reworkRootTaskId) : null;
    const raw = (root && Array.isArray(root.reworkHistory))
      ? root.reworkHistory
      : (Array.isArray(task.reworkHistory) ? task.reworkHistory : []);
    return raw.map((entry) => {
      if (!entry || !entry.taskId) return entry;
      const live = store.getTask(entry.taskId);
      if (!live) return entry;
      return {
        ...entry,
        status: live.status,
        finishedAt: live.finishedAt || entry.finishedAt || null,
      };
    });
  }

  async function buildUiSnapshot(selectedId) {
    const health = await getHealth(false);
    const allTasks = store.listTasks({ limit: 50 });
    const running = allTasks.filter((t) => t.status === "running" || t.status === "queued").length;
    const chosenId =
      selectedId && store.getTask(selectedId)
        ? selectedId
        : (allTasks[0] && allTasks[0].taskId) || "";
    const selectedRaw = chosenId ? store.getTask(chosenId) : null;
    const selectedTask = selectedRaw
      ? sanitizeTaskSummary(selectedRaw, {
          includeEvents: true,
          includeReworkHistory: true,
          resolvedReworkHistory: resolveReworkHistory(selectedRaw),
        })
      : null;
    let selectedDiff = null;
    if (selectedRaw) {
      try {
        selectedDiff = await taskManager.getTaskDiff(selectedRaw.taskId, 16 * 1024);
      } catch {
        selectedDiff = null;
      }
    }
    return {
      version,
      updateCheck: updateChecker.getCachedState(),
      health,
      safetyAudit: buildSafetyAudit(health),
      safetyPolicy: buildSafetyPolicy(),
      settings: store.getSettings(),
      telemetry: telemetry.summarize({ days: 7 }),
      sessions: sharedSessions.listSessions(),
      externalProviders: externalProviders.listSanitized(),
      providerPresets: PROVIDER_PRESETS,
      quota: appServerClient.getCachedQuota(),
      models: appServerClient.getCachedModels(),
      stats: { total: allTasks.length, running },
      tasks: allTasks.map((t) =>
        sanitizeTaskSummary(t, {
          includeEvents: false,
          includeReworkHistory: false,
          resolvedReworkHistory: resolveReworkHistory(t),
        })
      ),
      selectedTaskId: chosenId,
      selectedTask,
      selectedDiff,
    };
  }

  async function buildMergedModels(forceRefresh = false) {
    const codexRes = await appServerClient.listModels({ forceRefresh });
    const extModels = externalProviders.listAllExternalModels();
    const codexModels = Array.isArray(codexRes.models) ? codexRes.models : [];
    return {
      ok: codexRes.ok || extModels.length > 0,
      codex: codexRes,
      external: extModels,
      models: [...codexModels, ...extModels],
    };
  }

  async function buildThreadsState(args = {}) {
    const appRes = await appServerClient.listThreads({
      limit: args.limit || 30,
      archived: Boolean(args.archived),
    });
    const localTasks = store
      .listTasks({ limit: 50 })
      .map((t) => sanitizeTaskSummary(t, { includeEvents: false }));
    return { appServer: appRes, localTasks };
  }

  async function runThreadAction(args = {}) {
    const action = String(args.action || "list");
    if (action === "archive") {
      return appServerClient.archiveThread(args.threadId);
    }
    if (action === "clear_project") {
      const removed = store.clearTasksByProject(args.projectPath);
      return { ok: true, removed };
    }
    if (action === "reset_app_server") {
      await appServerClient.reset();
      return { ok: true, reset: true };
    }
    return buildThreadsState(args);
  }

  function okResult(text, structuredContent) {
    return {
      content: [{ type: "text", text }],
      structuredContent,
    };
  }

  function errResult(message) {
    return {
      isError: true,
      content: [{ type: "text", text: `Error: ${message}` }],
    };
  }

  function formatTaskOutcomeText(prefix, task, settled) {
    const budget = store.getSettings().quotaSaverMode ? COMPACT_HANDOFF_CHARS : MAX_RESULT_TEXT_CHARS;
    const s = sanitizeTaskSummary(task, { includeEvents: false, maxMessageChars: budget });
    const tierWarn = s.serviceTierWarning ? `\n[Service Tier Warning] ${s.serviceTierWarning}` : "";
    const tierTag = s.serviceTier ? `, tier=${s.serviceTier}` : "";
    const reworkTag = s.reworkRound > 0 ? `, rework=#${s.reworkRound}` : "";
    if (!settled) {
      return `${prefix} ${s.taskId} [${s.status}] (phase=${s.phase}, sandbox=${s.sandbox}${s.worktree ? ", worktree=true" : ""}${tierTag}${reworkTag}${s.reusedSession ? ", sharedSession=reused" : ""}${s.codexThreadId ? `, thread=${s.codexThreadId}` : ""}). Use codex_wait or codex_status to track completion.${tierWarn}`;
    }
    return [
      `${prefix} ${s.taskId} [${s.status}]${s.reusedSession ? " (shared-session)" : ""}${s.serviceTier ? ` [tier=${s.serviceTier}]` : ""}${s.reworkRound > 0 ? ` [rework=#${s.reworkRound}]` : ""}${s.codexThreadId ? ` thread=${s.codexThreadId}` : ""}`,
      s.serviceTierWarning ? `[Service Tier Warning] ${s.serviceTierWarning}` : "",
      s.lastMessage ? `\n${s.lastMessage}` : s.error ? `\nError: ${s.error}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  }

  function formatUpdateVersionLine(uc) {
    if (!uc) return `v${version}`;
    if (uc.disabled) return `v${uc.currentVersion} (update check disabled)`;
    if (uc.updateAvailable && uc.latestVersion) {
      return `v${uc.currentVersion} -> v${uc.latestVersion} available (${uc.releaseUrl || ""})`;
    }
    if (uc.latestVersion) return `v${uc.currentVersion} (latest: v${uc.latestVersion}, up to date)`;
    return `v${uc.currentVersion} (latest: unavailable)`;
  }

  async function handleToolCall(name, args) {
    if (name === "codex_doctor") {
      const health = await getHealth(Boolean(args.refresh));
      const updateCheck = updateChecker.getCachedState();
      const authed = Boolean(
        health.auth?.configured || health.auth?.cliLoggedIn || health.auth?.hasOpenAiApiKey
      );
      const authMethod =
        health.auth?.method || (health.auth?.cliLoggedIn ? "codex-login" : "OPENAI_API_KEY");
      const providersList = health.auth?.customProvider?.availableProviders;
      const profiles = health.auth?.customProvider?.providers;
      const settings = store.getSettings();
      const providerDetails = Array.isArray(profiles) && profiles.length > 0
        ? profiles
            .map((p) => {
              if (p.endpointType === "local-loopback") {
                const state = p.localListening === true ? "online" : "offline";
                return `${p.name} (local :${p.localPort} ${state})`;
              }
              return `${p.name} (${p.endpointType || "remote"})`;
            })
            .join(", ")
        : Array.isArray(providersList) && providersList.length > 0
          ? providersList.join(", ")
          : "";
      const safetyAudit = buildSafetyAudit(health);
      const safetyPolicy = buildSafetyPolicy();
      const summary = [
        `Conductor Version: ${formatUpdateVersionLine(updateCheck)}`,
        `Codex Binary: ${health.ok ? `${health.version || "detected"} (${health.binary?.executable})` : "NOT FOUND"}`,
        `Collaboration Mode: ${settings.collaborationEnabled ? "ON (Antigravity × Codex)" : "OFF (Antigravity Solo)"}`,
        `Auth: ${authed ? `Configured (${authMethod})` : "Not configured"}`,
        `Preferred Provider: ${settings.preferredProvider || "auto (follow config.toml)"}`,
        `Preferred Model: ${settings.preferredModel || "auto (follow config.toml)"}${settings.fastModel ? ` (fast ask: ${settings.fastModel})` : ""}${settings.preferredReasoningEffort ? ` | effort: ${settings.preferredReasoningEffort}` : ""}${settings.preferredServiceTier ? ` | speedTier: ${settings.preferredServiceTier}` : ""}`,
        `Quota-Saver & Shared Session: quotaSaver=${settings.quotaSaverMode}, autoShareSession=${settings.autoShareSession}`,
        ...formatSafetyLines(safetyAudit, health),
        providerDetails ? `Providers: ${providerDetails}` : "",
        `Git: ${health.git?.available ? health.git.version : "Missing"}`,
        health.store?.lastSaveError
          ? `State save failing: ${health.store.lastSaveError.code || health.store.lastSaveError.message}`
          : "",
        health.appServer?.stderrTail
          ? `App-Server Stderr Tail: ${health.appServer.stderrTail}`
          : "",
        health.warnings?.length ? `Warnings: ${health.warnings.join(" | ")}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      return okResult(summary, { ...health, settings, safetyAudit, safetyPolicy, updateCheck });
    }

    const requireCollabMode = () => {
      if (!store.getSettings().collaborationEnabled) {
        return errResult(
          "Codex collaboration mode is currently OFF (Antigravity Solo mode). Turn ON the Collaboration switch in the Codex Conductor console or call codex_set_collab_mode({ enabled: true }) first."
        );
      }
      return null;
    };

    if (name === "codex_ask") {
      const blocked = requireCollabMode();
      if (blocked) return blocked;
      const res = await taskManager.ask(args);
      const budget = store.getSettings().quotaSaverMode ? COMPACT_HANDOFF_CHARS : MAX_RESULT_TEXT_CHARS;
      const sanitized = sanitizeTaskSummary(res.task, { maxMessageChars: budget });
      return okResult(
        formatTaskOutcomeText("Codex consultation", res.task, res.settled),
        { settled: res.settled, timedOut: res.timedOut, task: sanitized }
      );
    }

    if (name === "codex_dispatch") {
      const blocked = requireCollabMode();
      if (blocked) return blocked;
      const spawned = await taskManager.dispatch(args);
      const res = await taskManager.maybeSyncWait(spawned, args.syncWaitMs);
      const budget = store.getSettings().quotaSaverMode ? COMPACT_HANDOFF_CHARS : MAX_RESULT_TEXT_CHARS;
      return okResult(
        formatTaskOutcomeText(`Dispatched Codex ${spawned.roleLabel} task`, res.task, res.settled),
        { settled: res.settled, timedOut: res.timedOut, task: sanitizeTaskSummary(res.task, { maxMessageChars: budget }) }
      );
    }

    if (name === "codex_wait") {
      const res = await taskManager.waitForTasks(args);
      const compact = Boolean(store.getSettings().quotaSaverMode);
      const budget = compact ? COMPACT_HANDOFF_CHARS : MAX_RESULT_TEXT_CHARS;
      const sanitized = res.tasks.map((t) =>
        sanitizeTaskSummary(t, { includeEvents: false, maxMessageChars: budget, compactReview: compact })
      );
      const textCap = Math.min(600, budget);
      const lines = sanitized.map(
        (t) =>
          `- ${t.taskId} [${t.status}]${t.reusedSession ? " (shared-session)" : ""}${t.codexThreadId ? ` thread=${t.codexThreadId}` : ""}${t.lastMessage ? `\n  ${truncateText(t.lastMessage, textCap)}` : t.error ? `\n  error: ${t.error}` : ""}`
      );
      const text = `Wait (${res.mode}) ${res.settled ? "settled" : "timed out"}:\n${lines.join("\n")}`;
      return okResult(text, { ...res, tasks: sanitized });
    }

    if (name === "codex_resume") {
      const blocked = requireCollabMode();
      if (blocked) return blocked;
      const spawned = await taskManager.resume(args);
      const res = await taskManager.maybeSyncWait(spawned, args.syncWaitMs);
      return okResult(
        formatTaskOutcomeText(`Resumed Codex thread ${spawned.parentThreadId} as`, res.task, res.settled),
        { settled: res.settled, timedOut: res.timedOut, task: sanitizeTaskSummary(res.task) }
      );
    }

    if (name === "codex_fork") {
      const blocked = requireCollabMode();
      if (blocked) return blocked;
      const spawned = await taskManager.fork(args);
      const res = await taskManager.maybeSyncWait(spawned, args.syncWaitMs);
      return okResult(
        formatTaskOutcomeText(`Forked Codex thread ${spawned.parentThreadId} into`, res.task, res.settled),
        { settled: res.settled, timedOut: res.timedOut, task: sanitizeTaskSummary(res.task) }
      );
    }

    if (name === "codex_review") {
      const blocked = requireCollabMode();
      if (blocked) return blocked;
      const spawned = await taskManager.review(args);
      const res = await taskManager.maybeSyncWait(spawned, args.syncWaitMs);
      return okResult(
        formatTaskOutcomeText(`Codex cross-model review (${spawned.roleLabel})`, res.task, res.settled),
        { settled: res.settled, timedOut: res.timedOut, task: sanitizeTaskSummary(res.task) }
      );
    }

    if (name === "codex_rework") {
      const blocked = requireCollabMode();
      if (blocked) return blocked;
      const spawned = await taskManager.rework(args);
      const res = await taskManager.maybeSyncWait(spawned, args.syncWaitMs);
      const budget = store.getSettings().quotaSaverMode ? COMPACT_HANDOFF_CHARS : MAX_RESULT_TEXT_CHARS;
      return okResult(
        formatTaskOutcomeText(`Dispatched Codex rework round #${spawned.reworkRound}`, res.task, res.settled),
        {
          settled: res.settled,
          timedOut: res.timedOut,
          task: sanitizeTaskSummary(res.task, {
            maxMessageChars: budget,
            includeReworkHistory: true,
            resolvedReworkHistory: resolveReworkHistory(res.task),
          }),
        }
      );
    }

    if (name === "codex_status") {
      const task = store.getTask(String(args.taskId || ""));
      if (!task) return errResult(`Task not found: ${args.taskId}`);
      const includeEvents = args.includeEvents !== false;
      const includeDiff = Boolean(args.includeDiff);
      const diff = includeDiff ? await taskManager.getTaskDiff(task.taskId) : null;
      const sanitized = sanitizeTaskSummary(task, {
        includeEvents,
        includeReworkHistory: true,
        resolvedReworkHistory: resolveReworkHistory(task),
      });
      const notableEvents = (Array.isArray(task.recentEvents) ? task.recentEvents : [])
        .filter((e) => e && (e.kind === "error" || e.kind === "command_execution" || e.kind === "agent_message"))
        .slice(-3)
        .map((e) => {
          const detail = e.command ? `$ ${e.command}` : (e.text || "");
          return `- [${e.kind}] ${truncateText(detail, 240)}`;
        });
      const shouldShowNotable =
        notableEvents.length > 0 &&
        (sanitized.status === "running" || sanitized.status === "failed" || notableEvents.some((l) => l.startsWith("- [error]")));
      const touched = sanitized.gitDelta?.allTouchedFiles;
      const text = [
        `Task ${sanitized.taskId}: ${sanitized.status} (phase=${sanitized.phase}, ${sanitized.roleLabel})`,
        sanitized.codexThreadId ? `Thread ID: ${sanitized.codexThreadId}` : "",
        sanitized.serviceTier ? `Service Tier: ${sanitized.serviceTier}${sanitized.serviceTierDegraded ? " (degraded)" : ""}` : "",
        sanitized.serviceTierWarning ? `[Service Tier Warning] ${sanitized.serviceTierWarning}` : "",
        sanitized.reworkRound > 0 ? `Rework Round: #${sanitized.reworkRound} (root=${sanitized.reworkRootTaskId || sanitized.parentTaskId || ""})` : "",
        Array.isArray(touched) && touched.length > 0 ? `Delta files: ${touched.join(", ")}` : "",
        sanitized.lastMessage ? `\n${sanitized.lastMessage}` : sanitized.error ? `\nError: ${sanitized.error}` : "",
        shouldShowNotable ? `\nRecent events:\n${notableEvents.join("\n")}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      return okResult(text, { task: sanitized, diff });
    }

    if (name === "codex_list_tasks") {
      const list = store.listTasks({ status: args.status, limit: args.limit });
      const sanitized = list.map((t) => sanitizeTaskSummary(t, { includeEvents: false }));
      const text =
        sanitized.length === 0
          ? "No Codex tasks recorded."
          : sanitized.map((t) => `- ${t.taskId} [${t.status}] (${t.roleLabel}) ${t.title}`).join("\n");
      return okResult(text, { tasks: sanitized });
    }

    if (name === "codex_cancel") {
      const res = await taskManager.cancelTask(String(args.taskId || ""), args.reason);
      return okResult(
        res.cancelled ? `Cancelled task ${args.taskId}.` : `Task ${args.taskId} was already ${res.task.status}.`,
        { ...res, task: sanitizeTaskSummary(res.task) }
      );
    }

    if (name === "codex_list_models") {
      const merged = await buildMergedModels(Boolean(args.refresh));
      const lines = merged.models.slice(0, 30).map((m) => {
        const tierIds = Array.isArray(m.serviceTiers) ? m.serviceTiers.map((t) => t.id).filter(Boolean) : [];
        const tierSuffix = tierIds.length > 0 ? ` [tiers: ${tierIds.join(", ")}]` : "";
        return `- ${m.id} [${m.source}] (${m.displayName})${tierSuffix}`;
      });
      return okResult(
        merged.models.length > 0
          ? `Discovered ${merged.models.length} models:\n${lines.join("\n")}`
          : `No models returned (${merged.codex.error || "no external providers configured"}).`,
        merged
      );
    }

    if (name === "codex_manage_threads") {
      const action = String(args.action || "list");
      const result = await runThreadAction(args);
      if (action === "list") {
        const countApp = result.appServer?.threads?.length || 0;
        const countLocal = result.localTasks?.length || 0;
        return okResult(
          `Threads: ${countApp} app-server threads, ${countLocal} Conductor sessions.`,
          result
        );
      }
      return okResult(`Thread action "${action}" completed.`, result);
    }

    const validateCliDefaultModel = (candidate) => {
      const cleaned = typeof candidate === "string" ? candidate.trim() : "";
      if (cleaned && externalProviders.isExternalModelId(cleaned)) {
        return `External model "${cleaned}" is only supported for codex_ask / fastModel. Pass it in fastModel instead, or pick a Codex CLI model for default model.`;
      }
      return null;
    };

    if (name === "codex_set_model") {
      const errMsg = validateCliDefaultModel(args.model);
      if (errMsg) return errResult(errMsg);
      const settings = store.setModelSettings(args);
      return okResult(
        `Model settings updated: default=${settings.preferredModel || "auto"}, fastAsk=${settings.fastModel || "auto"}, effort=${settings.preferredReasoningEffort || "auto"}, serviceTier=${settings.preferredServiceTier || "auto"}, quotaSaver=${settings.quotaSaverMode}, autoShareSession=${settings.autoShareSession}`,
        { settings }
      );
    }

    if (name === "codex_sync_context") {
      const hasBriefPatch =
        args.goal !== undefined ||
        args.decisions !== undefined ||
        args.constraints !== undefined ||
        args.appendDecision !== undefined ||
        args.appendConstraint !== undefined;
      const action = String(args.action || (hasBriefPatch ? "update" : "get"));
      const key = args.sessionKey || args.cwd || process.cwd();
      if (action === "list") {
        const list = sharedSessions.listSessions();
        return okResult(`Shared sessions: ${list.length}`, { sessions: list });
      }
      if (action === "clear") {
        const cleared = sharedSessions.clearSession(key);
        return okResult(cleared ? `Cleared shared session for ${key}.` : `No shared session found for ${key}.`, {
          cleared,
        });
      }
      if (action === "update") {
        const session = sharedSessions.upsertBrief(key, args);
        return okResult(`Updated shared session (${session.label}): ${session.goal || "(no goal set)"}`, {
          session,
        });
      }
      const session = sharedSessions.getSession(key);
      return okResult(
        session ? `Shared session (${session.label}): goal="${session.goal || ""}", turns=${session.turnCount}` : `No shared session yet for ${key}.`,
        { session }
      );
    }

    if (name === "codex_set_provider") {
      const settings = store.setPreferredProvider(args.provider);
      await appServerClient.reset();
      const health = await getHealth(true);
      const label = settings.preferredProvider || "auto (follow ~/.codex/config.toml)";
      return okResult(`Preferred Codex provider set to: ${label}`, {
        settings,
        providers: health.auth?.customProvider?.providers || [],
      });
    }

    if (name === "codex_set_collab_mode") {
      const settings = store.setCollaborationEnabled(Boolean(args.enabled));
      return okResult(
        settings.collaborationEnabled
          ? "Collaboration Mode is now ON (Antigravity × Codex dual-agent collaboration)."
          : "Collaboration Mode is now OFF (Antigravity Solo mode).",
        { settings }
      );
    }

    if (name === "codex_open_status") {
      const snap = await buildUiSnapshot(args.taskId ? String(args.taskId) : "");
      return okResult(
        `Opened Codex Status sidebar (${snap.stats.total} tasks, ${snap.stats.running} running).`,
        snap
      );
    }

    if (name === "codex_open_console") {
      const snap = await buildUiSnapshot(args.taskId ? String(args.taskId) : "");
      return okResult(
        `Opened Codex Conductor monitor (${snap.stats.total} tasks, ${snap.stats.running} running).`,
        snap
      );
    }

    if (name === "codex_ui_snapshot") {
      const snap = await buildUiSnapshot(args.taskId ? String(args.taskId) : "");
      return okResult("snapshot", snap);
    }

    if (name === "codex_ui_cancel_task") {
      await taskManager.cancelTask(String(args.taskId || ""), "Cancelled from Codex Conductor console");
      const snap = await buildUiSnapshot(String(args.taskId || ""));
      return okResult("cancelled", snap);
    }

    if (name === "codex_ui_clear_finished") {
      const removed = store.clearFinished();
      const snap = await buildUiSnapshot("");
      return okResult(`cleared ${removed}`, snap);
    }

    if (name === "codex_ui_set_provider") {
      store.setPreferredProvider(args.provider);
      await appServerClient.reset();
      await getHealth(true);
      const snap = await buildUiSnapshot("");
      return okResult("provider_updated", snap);
    }

    if (name === "codex_ui_set_collab_mode") {
      store.setCollaborationEnabled(Boolean(args.enabled));
      const snap = await buildUiSnapshot("");
      return okResult("collab_mode_updated", snap);
    }

    if (name === "codex_ui_update_settings") {
      const errMsg = validateCliDefaultModel(args.preferredModel);
      if (errMsg) return errResult(errMsg);
      store.updateSettings(args);
      const snap = await buildUiSnapshot("");
      return okResult("settings_updated", snap);
    }

    if (name === "codex_ui_clear_telemetry") {
      telemetry.clear();
      const snap = await buildUiSnapshot("");
      return okResult("telemetry_cleared", snap);
    }

    if (name === "codex_ui_quota") {
      const quota = await appServerClient.readRateLimits({ forceRefresh: Boolean(args.refresh) });
      return okResult("quota", { quota });
    }

    if (name === "codex_ui_models") {
      const merged = await buildMergedModels(Boolean(args.refresh));
      return okResult("models", merged);
    }

    if (name === "codex_ui_providers") {
      const action = String(args.action || "list");
      let actionResult = null;
      if (action === "upsert") {
        actionResult = externalProviders.upsert(args);
      } else if (action === "enable" || action === "disable") {
        actionResult = externalProviders.setEnabled(args.id, action === "enable");
      } else if (action === "remove") {
        actionResult = { removed: externalProviders.remove(args.id) };
      } else if (action === "ping") {
        actionResult = await externalProviders.pingProvider(args.id);
      } else if (action === "ping_local") {
        const health = await getHealth(true);
        const profiles = health.auth?.customProvider?.providers || [];
        const probed = [];
        for (const p of profiles) {
          if (p.endpointType === "local-loopback" && p.localPort) {
            const res = await probeTcpLatency("127.0.0.1", p.localPort);
            probed.push({ name: p.name, port: p.localPort, ...res });
          }
        }
        actionResult = { localProbes: probed };
      }
      return okResult("providers", {
        action,
        actionResult,
        providers: externalProviders.listSanitized(),
        presets: PROVIDER_PRESETS,
      });
    }

    if (name === "codex_ui_threads") {
      const action = String(args.action || "list");
      const actionResult = await runThreadAction(args);
      const state = action === "list" ? actionResult : await buildThreadsState(args);
      return okResult("threads", { action, actionResult, ...state });
    }

    if (name === "codex_ui_set_model") {
      const errMsg = validateCliDefaultModel(args.model);
      if (errMsg) return errResult(errMsg);
      store.setModelSettings(args);
      const snap = await buildUiSnapshot("");
      return okResult("model_updated", snap);
    }

    if (name === "codex_ui_rework") {
      const blocked = requireCollabMode();
      if (blocked) return blocked;
      const spawned = await taskManager.rework(args);
      let snap;
      try {
        snap = await buildUiSnapshot(spawned.taskId);
      } catch (snapErr) {
        snap = {
          version,
          selectedTaskId: spawned.taskId,
          selectedTask: sanitizeTaskSummary(spawned, {
            includeEvents: true,
            includeReworkHistory: true,
            resolvedReworkHistory: resolveReworkHistory(spawned),
          }),
          snapshotWarning: snapErr && /** @type {any} */ (snapErr).message ? /** @type {any} */ (snapErr).message : String(snapErr),
        };
      }
      return okResult("rework_dispatched", snap);
    }

    if (name === "codex_ui_session") {
      const action = String(args.action || "list");
      const key = args.key || args.cwd || process.cwd();
      if (action === "update") {
        sharedSessions.upsertBrief(key, args);
      } else if (action === "clear") {
        sharedSessions.clearSession(key);
      }
      const snap = await buildUiSnapshot("");
      return okResult("session_updated", snap);
    }

    return null;
  }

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
    close: async () => {
      try {
        store.flush();
      } catch (err) {
        try {
          process.stderr.write(`flush failed: ${err && /** @type {any} */ (err).message ? /** @type {any} */ (err).message : err}\n`);
        } catch {
          // Ignore stderr write failure
        }
      }
      updateChecker.abort();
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
  const updateChecker = new UpdateChecker({ dataDir: store.dataDir, currentVersion: VERSION });
  const [health, updateCheck] = await Promise.all([
    inspectCodexHealth(),
    updateChecker.check({ timeoutMs: 1800 }),
  ]);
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
    console.log(`Provider     : ${s.preferredProvider || "auto (follow config.toml)"}`);
    console.log(`Model        : ${s.preferredModel || "auto"}${s.fastModel ? ` (fast: ${s.fastModel})` : ""} | Effort: ${s.preferredReasoningEffort || "auto"} | Speed: ${s.preferredServiceTier || "auto"}`);
    console.log(`Quota-Saver  : ${s.quotaSaverMode ? "ON" : "OFF"} | Shared Session: ${s.autoShareSession ? "ON" : "OFF"}`);
    for (const line of formatSafetyLines(safetyAudit, health)) {
      console.log(line);
    }
    if (providers) console.log(`Providers    : ${providers}`);
    console.log(`External APIs: ${report.externalProvidersCount} configured`);
    console.log(`Git          : ${health.git?.available ? health.git.version : "Missing"}`);
    console.log(`Hooks / UI   : hooks.json=${hooksPresent ? "ok" : "missing"}, dual-ui=${uiHealthy ? "ok" : "error"}`);
    if (report.store?.lastSaveError) {
      console.log(`State save failing: ${report.store.lastSaveError.code || report.store.lastSaveError.message}`);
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
  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.once(sig, () => {
      safeFlush();
      process.exit(sig === "SIGINT" ? 130 : 143);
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
  let framingMode = "line";
  let rawBuffer = Buffer.alloc(0);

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
  function dispatch(parsed, mode) {
    if (closing) return;
    const p = Promise.resolve(dispatchInner(parsed, mode)).finally(() => {
      inFlight.delete(p);
    });
    inFlight.add(p);
  }

  function drain() {
    while (rawBuffer.length > 0) {
      const head = rawBuffer.subarray(0, Math.min(rawBuffer.length, 64)).toString("utf8");
      if (/^Content-Length:/i.test(head.trimStart())) {
        framingMode = "lsp";
        const sep = rawBuffer.indexOf("\r\n\r\n");
        const lfSep = sep < 0 ? rawBuffer.indexOf("\n\n") : -1;
        const headerEnd = sep >= 0 ? sep : lfSep;
        const sepLen = sep >= 0 ? 4 : 2;
        if (headerEnd < 0) return;
        const header = rawBuffer.subarray(0, headerEnd).toString("utf8");
        const m = header.match(/Content-Length:\s*(\d+)/i);
        if (!m) {
          rawBuffer = rawBuffer.subarray(headerEnd + sepLen);
          continue;
        }
        const contentLen = Number(m[1]);
        const total = headerEnd + sepLen + contentLen;
        if (rawBuffer.length < total) return;
        const text = rawBuffer.subarray(headerEnd + sepLen, total).toString("utf8");
        rawBuffer = rawBuffer.subarray(total);
        try {
          dispatch(JSON.parse(text), "lsp");
        } catch {
          // Ignore malformed frame
        }
        continue;
      }

      const nl = rawBuffer.indexOf(0x0a);
      if (nl < 0) return;
      const line = rawBuffer.subarray(0, nl).toString("utf8").trim();
      rawBuffer = rawBuffer.subarray(nl + 1);
      if (!line) continue;
      try {
        dispatch(JSON.parse(line), framingMode);
      } catch {
        // Ignore malformed JSON line
      }
    }
  }

  process.stdin.on("data", (chunk) => {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
    rawBuffer = rawBuffer.length === 0 ? buf : Buffer.concat([rawBuffer, buf]);
    drain();
  });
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
    // Drain all accepted in-flight requests cleanly (each MCP request enforces its own bounded timeout)
    // and wait for queued stdout response frames to flush via write callbacks before exiting.
    const drainInFlight =
      inFlight.size > 0
        ? Promise.allSettled(Array.from(inFlight))
        : Promise.resolve();
    void drainInFlight
      .then(() => server.close())
      .then(() => waitForPendingWrites())
      .finally(() => {
        process.exit(0);
      });
  };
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
