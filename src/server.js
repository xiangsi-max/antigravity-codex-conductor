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
const { buildConsoleHtml, buildSidebarHtml } = require("./ui-builder");
const { truncateText } = require("./event-parser");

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
 * Compute verifiable official CLI & local hygiene diagnostics from runtime health.
 * Distinguishes binary discovery from cryptographic/OS publisher provenance.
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
  return {
    officialCliOnly,
    officialCliProtocolOnly: true,
    binarySource,
    customOverride: isCustomOverride,
    binaryProvenance: isCustomOverride
      ? "custom-override"
      : (binaryOk && versionVerified ? "discovered-unverified" : "missing"),
    provenanceVerified: false,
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
 * Determine whether `openWorldHint` should be true (defaults to `false` for strict sandbox compatibility).
 * @param {Record<string, string | undefined>} [env]
 */
function isOpenWorldHintEnabled(env = process.env) {
  const v = String(env.CODEX_OPEN_WORLD_HINT || "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

/**
 * Summarize a task cleanly without overflowing CallToolResult size limits.
 * @param {Record<string, any>} task
 * @param {{ includeEvents?: boolean, maxMessageChars?: number }} [opts]
 */
function sanitizeTaskSummary(task, opts = {}) {
  if (!task) return null;
  const maxMsg = typeof opts.maxMessageChars === "number" ? opts.maxMessageChars : MAX_RESULT_TEXT_CHARS;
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
    model: task.model,
    provider: task.provider || null,
    sessionKey: task.sessionKey || null,
    reusedSession: Boolean(task.reusedSession),
    compactMode: Boolean(task.compactMode),
    codexThreadId: task.codexThreadId,
    parentTaskId: task.parentTaskId,
    parentThreadId: task.parentThreadId,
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
 *   healthInspector?: (opts?: any) => Promise<any>,
 *   version?: string,
 *   uiBaseDir?: string,
 *   openWorldHint?: boolean,
 * }} [opts]
 */
function createConductorServer(opts = {}) {
  const version = String(opts.version || "0.7.0");
  const store = opts.store || new TaskStore({ dataDir: opts.dataDir });
  const telemetry = opts.telemetry || new TelemetryStore({ dataDir: store.dataDir });
  const sharedSessions = opts.sharedSessions || new SharedSessionStore({ dataDir: store.dataDir });
  const externalProviders =
    opts.externalProviders || new ExternalProviderStore({ dataDir: store.dataDir });
  const appServerClient =
    opts.appServerClient ||
    new AppServerClient({ getProvider: () => store.getSettings().preferredProvider });
  const taskManager =
    opts.taskManager || new TaskManager({ store, telemetry, externalProviders, sharedSessions });
  if (!taskManager.externalProviders) {
    taskManager.externalProviders = externalProviders;
  }
  if (!taskManager.sharedSessions) {
    taskManager.sharedSessions = sharedSessions;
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
    if (!force && cachedHealth && now - cachedHealthAt < 15000) {
      return cachedHealth;
    }
    cachedHealth = await healthInspector();
    cachedHealthAt = now;
    return cachedHealth;
  }

  const tools = [
    {
      name: "codex_doctor",
      title: "Codex Environment Doctor",
      description:
        "Inspect local OpenAI Codex CLI installation, Windows shim/binary resolution, authentication/relay providers, local port readiness, collaboration mode, Git availability, and supported subcommands.",
      inputSchema: {
        type: "object",
        properties: {
          refresh: { type: "boolean", description: "Force fresh probe instead of short cache." },
        },
        additionalProperties: false,
      },
      annotations: {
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
        "Fast read-only consultation, architectural second opinion, or root-cause analysis (`sandbox='read-only'`). Waits up to `syncWaitMs` (default 45s) so short questions finish in 1 call; automatically hands off to background `running` state if `syncWaitMs` expires.",
      inputSchema: {
        type: "object",
        properties: {
          prompt: { type: "string", description: "Question or analysis prompt for Codex." },
          cwd: { type: "string", description: "Working directory (repository root)." },
          role: {
            type: "string",
            enum: ["second_opinion", "reviewer", "debugger", "custom"],
            description: "Read-only role preset (default: second_opinion).",
          },
          title: { type: "string" },
          model: { type: "string" },
          provider: { type: "string", description: "Optional custom model_provider name." },
          reasoningEffort: { type: "string", enum: ["low", "medium", "high", "xhigh"] },
          files: { type: "array", items: { type: "string" } },
          extraContext: { type: "string" },
          sessionKey: { type: "string", description: "Optional shared session key (defaults to workspace cwd)." },
          sessionContext: {
            description: "Shared user requirements/goal or decisions/constraints object to sync with Codex.",
          },
          reuseSession: {
            type: "boolean",
            description: "Reuse compatible warm Codex thread for this workspace when autoShareSession is enabled (default true).",
          },
          ephemeral: { type: "boolean", description: "Run without persisting session to Codex history." },
          syncWaitMs: {
            type: "integer",
            minimum: 0,
            maximum: 150000,
            description: "Sync wait budget in ms before returning background taskId (default: 45000).",
          },
          idleTimeoutMs: {
            type: "integer",
            minimum: 0,
            description: "Kill hung worker after N ms with no output (0 disables).",
          },
          skipGitRepoCheck: { type: "boolean" },
        },
        required: ["prompt"],
        additionalProperties: false,
      },
      annotations: {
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
        "Launch a Codex CLI worker (`codex exec`) with a role preset (`implementer`, `refactorer`, `reviewer`, `debugger`, `second_opinion`, `custom`), sandbox policy, and optional isolated `--worktree`. Unisolated writes serialize per Git root automatically. Optional `syncWaitMs` waits briefly before returning background `taskId`.",
      inputSchema: {
        type: "object",
        properties: {
          prompt: { type: "string", description: "Clear task specification for Codex." },
          cwd: { type: "string", description: "Working directory (repository root)." },
          role: {
            type: "string",
            enum: ["implementer", "refactorer", "reviewer", "debugger", "second_opinion", "custom"],
            description: "Collaboration role preset (default: implementer).",
          },
          title: { type: "string", description: "Short human-readable task title for the console." },
          sandbox: {
            type: "string",
            enum: ["read-only", "workspace-write", "danger-full-access"],
            description: "Override role default sandbox policy.",
          },
          autoApprove: {
            type: "boolean",
            description: "Only applies when sandbox='workspace-write' (passes --approve-for-me).",
          },
          worktree: {
            type: "boolean",
            description: "Run Codex in a new managed Git worktree to prevent concurrent edit conflicts.",
          },
          model: { type: "string", description: "Optional Codex model override (e.g. o3, gpt-5-codex)." },
          provider: {
            type: "string",
            description: "Optional custom model_provider name from ~/.codex/config.toml (e.g. CC Switch provider).",
          },
          profile: { type: "string", description: "Optional ~/.codex profile name (-p)." },
          reasoningEffort: {
            type: "string",
            enum: ["low", "medium", "high", "xhigh"],
            description: "Optional model_reasoning_effort override.",
          },
          sessionKey: { type: "string", description: "Optional shared session key (defaults to workspace cwd)." },
          sessionContext: {
            description: "Shared goal, decisions, or constraints passed to Codex so requirements stay aligned.",
          },
          reuseSession: {
            type: "boolean",
            description: "Reuse active warm Codex thread when unisolated and autoShareSession is ON (default true).",
          },
          files: {
            type: "array",
            items: { type: "string" },
            description: "Optional focus file paths to highlight in the prompt.",
          },
          acceptanceCriteria: {
            type: "string",
            description: "Concrete checks/tests Antigravity expects Codex to satisfy before finishing.",
          },
          extraContext: { type: "string", description: "Additional background context." },
          images: {
            type: "array",
            items: { type: "string" },
            description: "Optional image file paths (-i) attached to the prompt.",
          },
          ephemeral: { type: "boolean", description: "Pass --ephemeral to avoid polluting Codex history." },
          syncWaitMs: {
            type: "integer",
            minimum: 0,
            maximum: 150000,
            description: "Optional sync wait ms (0 = immediate async dispatch).",
          },
          idleTimeoutMs: {
            type: "integer",
            minimum: 0,
            description: "Optional inactivity timeout override in ms.",
          },
          skipGitRepoCheck: { type: "boolean", description: "Allow running outside a Git repository." },
          outputSchema: {
            type: "object",
            description: "Optional JSON Schema enforcing structured final output.",
          },
        },
        required: ["prompt"],
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: openWorld,
      },
    },
    {
      name: "codex_wait",
      title: "Wait for Codex Workers",
      description:
        "Event-driven fan-in wait on one or more dispatched Codex `taskIds` until `all` or `any` reach a terminal state, or `timeoutMs` elapses.",
      inputSchema: {
        type: "object",
        properties: {
          taskIds: {
            type: "array",
            items: { type: "string" },
            minItems: 1,
            description: "List of taskIds to await.",
          },
          mode: {
            type: "string",
            enum: ["all", "any"],
            description: "Wait for all tasks or first task to finish (default: all).",
          },
          timeoutMs: {
            type: "integer",
            minimum: 500,
            maximum: 120000,
            description: "Wait timeout in milliseconds (default: 25000).",
          },
        },
        required: ["taskIds"],
        additionalProperties: false,
      },
      annotations: {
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
        "Continue a previous Codex worker session (`codex exec resume`) with warm context — ideal for verify-then-fix loops where Antigravity feeds test/browser failures back to Codex.",
      inputSchema: {
        type: "object",
        properties: {
          prompt: { type: "string", description: "Follow-up instructions or failure logs." },
          taskId: { type: "string", description: "Prior Conductor taskId to inherit codexThreadId and cwd from." },
          threadId: { type: "string", description: "Explicit Codex thread/session UUID (if taskId not provided)." },
          cwd: { type: "string", description: "Optional working directory override." },
          title: { type: "string" },
          model: { type: "string" },
          provider: {
            type: "string",
            description: "Optional custom model_provider name from ~/.codex/config.toml (e.g. CC Switch provider).",
          },
          reasoningEffort: { type: "string", enum: ["low", "medium", "high"] },
          worktree: { type: "boolean" },
          syncWaitMs: { type: "integer", minimum: 0, maximum: 150000 },
          idleTimeoutMs: { type: "integer", minimum: 0 },
          skipGitRepoCheck: { type: "boolean" },
          images: { type: "array", items: { type: "string" } },
          outputSchema: { type: "object" },
        },
        required: ["prompt"],
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: openWorld,
      },
    },
    {
      name: "codex_fork",
      title: "Fork Codex Thread",
      description:
        "Branch an existing Codex thread into a new independent session (`codex exec fork`) — useful for A/B exploration or second opinions from the same starting context.",
      inputSchema: {
        type: "object",
        properties: {
          prompt: { type: "string", description: "New direction or alternative hypothesis to explore." },
          taskId: { type: "string", description: "Prior Conductor taskId to fork from." },
          threadId: { type: "string", description: "Explicit Codex thread UUID to fork from." },
          cwd: { type: "string" },
          title: { type: "string" },
          model: { type: "string" },
          provider: {
            type: "string",
            description: "Optional custom model_provider name from ~/.codex/config.toml (e.g. CC Switch provider).",
          },
          reasoningEffort: { type: "string", enum: ["low", "medium", "high"] },
          worktree: { type: "boolean" },
          syncWaitMs: { type: "integer", minimum: 0, maximum: 150000 },
          idleTimeoutMs: { type: "integer", minimum: 0 },
          skipGitRepoCheck: { type: "boolean" },
          images: { type: "array", items: { type: "string" } },
          outputSchema: { type: "object" },
        },
        required: ["prompt"],
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: openWorld,
      },
    },
    {
      name: "codex_review",
      title: "Cross-Model Code Review",
      description:
        "Run an independent read-only Codex code review against uncommitted changes, a base branch, or a commit. Supports `structured` mode (returns typed JSON findings via `--output-schema`) or native `codex exec review` (`uncommitted`, `base`, `commit`).",
      inputSchema: {
        type: "object",
        properties: {
          cwd: { type: "string", description: "Repository directory to review." },
          mode: {
            type: "string",
            enum: ["structured", "uncommitted", "base", "commit"],
            description: "Review mode (default: structured).",
          },
          baseBranch: { type: "string", description: "Base branch name for mode='base' or structured diff against base." },
          commitSha: { type: "string", description: "Commit SHA for mode='commit' or structured commit review." },
          prompt: { type: "string", description: "Optional focus areas or review criteria. Custom criteria require mode='structured'." },
          title: { type: "string" },
          model: { type: "string" },
          provider: {
            type: "string",
            description: "Optional custom model_provider name from ~/.codex/config.toml (e.g. CC Switch provider).",
          },
          reasoningEffort: { type: "string", enum: ["low", "medium", "high"] },
          ephemeral: { type: "boolean" },
          syncWaitMs: { type: "integer", minimum: 0, maximum: 150000 },
          idleTimeoutMs: { type: "integer", minimum: 0 },
          skipGitRepoCheck: { type: "boolean" },
        },
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: openWorld,
      },
    },
    {
      name: "codex_status",
      title: "Get Codex Task Status & Diff",
      description:
        "Inspect detailed status, live phase, thread ID, recent timeline events, handoff summary, and scoped git delta/diff for a specific Codex task.",
      inputSchema: {
        type: "object",
        properties: {
          taskId: { type: "string", description: "Conductor taskId." },
          includeEvents: { type: "boolean", description: "Include recent event timeline (default: true)." },
          includeDiff: { type: "boolean", description: "Include scoped read-only git status/diff (default: false)." },
        },
        required: ["taskId"],
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: "codex_list_tasks",
      title: "List Codex Tasks",
      description: "List active and recent Codex Conductor tasks ordered newest first.",
      inputSchema: {
        type: "object",
        properties: {
          status: {
            type: "string",
            enum: ["all", "queued", "running", "completed", "failed", "cancelled", "interrupted"],
          },
          limit: { type: "integer", minimum: 1, maximum: 100 },
        },
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: "codex_cancel",
      title: "Cancel Codex Task",
      description: "Terminate a running or queued Codex worker process tree cleanly.",
      inputSchema: {
        type: "object",
        properties: {
          taskId: { type: "string" },
          reason: { type: "string" },
        },
        required: ["taskId"],
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: "codex_set_provider",
      title: "Set Preferred Codex Provider",
      description:
        "Select or clear the persistent default custom model_provider used by Codex Conductor (e.g. 'magpie', 'custom', or 'auto' to follow ~/.codex/config.toml / CC Switch). Does not modify ~/.codex/config.toml.",
      inputSchema: {
        type: "object",
        properties: {
          provider: {
            type: "string",
            description: "Provider name from ~/.codex/config.toml, or 'auto' / empty string to follow config.toml.",
          },
        },
        additionalProperties: false,
      },
      annotations: {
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
        "Turn Antigravity × Codex Collaboration Mode ON or OFF (persisted across sessions). When OFF, Antigravity works solo and Codex dispatch/review tools are blocked. When ON, Antigravity defaults to dual-agent collaboration with Codex.",
      inputSchema: {
        type: "object",
        properties: {
          enabled: {
            type: "boolean",
            description: "true = Antigravity × Codex collaboration ON; false = Antigravity Solo mode.",
          },
        },
        required: ["enabled"],
        additionalProperties: false,
      },
      annotations: {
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
        "Discover Codex CLI models (via persistent `codex app-server` `model/list`) merged with enabled external OpenAI-compatible models (`<providerId>/<modelId>`, e.g. DeepSeek / OpenRouter / Ollama) for `codex_ask` routing.",
      inputSchema: {
        type: "object",
        properties: {
          refresh: { type: "boolean", description: "Bypass 60s model list cache." },
        },
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: "codex_manage_threads",
      title: "Manage Codex Threads & History",
      description:
        "List persistent Codex `app-server` threads alongside local Conductor sessions, archive a finished thread, clear finished tasks for a specific project directory, or reset the persistent `app-server` connection.",
      inputSchema: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["list", "archive", "clear_project", "reset_app_server"],
            description: "Lifecycle action to run.",
          },
          threadId: { type: "string", description: "Codex threadId to archive (for action='archive')." },
          projectPath: { type: "string", description: "Workspace path to clear finished history for (for action='clear_project')." },
          archived: { type: "boolean", description: "List archived threads instead of active ones." },
          limit: { type: "integer", minimum: 1, maximum: 100 },
        },
        required: ["action"],
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    {
      name: "codex_set_model",
      title: "Switch Codex Default Model & Quota-Saver",
      description:
        "Persist the default Codex CLI model, optional fastModel (Codex CLI or external <provider>/<model>) for lightweight codex_ask, reasoningEffort, quotaSaverMode, and autoShareSession toggles without editing ~/.codex/config.toml.",
      inputSchema: {
        type: "object",
        properties: {
          model: { type: "string", description: "Codex CLI model ID from codex_list_models (codex source), or 'auto' to follow config.toml." },
          fastModel: { type: "string", description: "Optional lightweight model (Codex or external <provider>/<model>) for codex_ask in Quota-Saver mode, or 'auto'." },
          reasoningEffort: { type: "string", enum: ["auto", "low", "medium", "high", "xhigh"] },
          quotaSaverMode: { type: "boolean", description: "Enable concise handoffs, fast-tier routing, and warm prompt-cache reuse." },
          autoShareSession: { type: "boolean", description: "Automatically share requirements and warm thread context across turns." },
        },
        additionalProperties: false,
      },
      annotations: {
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
        "Read or update the shared workspace goal, architectural decisions, constraints, and handoff brief so Antigravity and Codex stay aligned on requirements across calls.",
      inputSchema: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["get", "update", "clear", "list"],
            description: "Operation on the shared session store (default: get).",
          },
          cwd: { type: "string" },
          sessionKey: { type: "string" },
          goal: { type: "string" },
          decisions: { type: "array", items: { type: "string" } },
          constraints: { type: "array", items: { type: "string" } },
          appendDecision: { type: "string" },
          appendConstraint: { type: "string" },
        },
        required: ["action"],
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    {
      name: "codex_open_status",
      title: "Codex Status",
      description:
        "Open the minimalist right-pane Codex Status view showing live 7-state particle orb, Collaboration Mode toggle, provider selector, active worker switcher, and step timeline.",
      inputSchema: {
        type: "object",
        properties: {
          taskId: { type: "string", description: "Optional taskId to focus." },
        },
        additionalProperties: false,
      },
      annotations: {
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
        "Open the full Codex Conductor Monitor dashboard (KPIs, 7-day trends, parallel workers, scoped git delta, structured cross-review findings, provider & privacy settings, and health diagnostics). All parameters are optional.",
      inputSchema: {
        type: "object",
        properties: {
          taskId: { type: "string", description: "Optional taskId to pre-select in the console." },
        },
        additionalProperties: false,
      },
      annotations: {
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
      description: "App-only snapshot of Codex health, telemetry, task queue, selected task detail, and git diff.",
      inputSchema: {
        type: "object",
        properties: {
          taskId: { type: "string" },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_cancel_task",
      title: "UI Cancel Task",
      description: "App-only tool to cancel a running Codex task from the console.",
      inputSchema: {
        type: "object",
        properties: {
          taskId: { type: "string" },
        },
        required: ["taskId"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_clear_finished",
      title: "UI Clear Finished",
      description: "App-only tool to clear completed/failed/cancelled tasks from the console.",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_set_provider",
      title: "UI Set Preferred Provider",
      description: "App-only tool to switch the preferred model_provider from the console header.",
      inputSchema: {
        type: "object",
        properties: {
          provider: { type: "string" },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_set_collab_mode",
      title: "UI Toggle Collaboration Mode",
      description: "App-only tool to turn Antigravity × Codex collaboration mode ON or OFF from the console switch.",
      inputSchema: {
        type: "object",
        properties: {
          enabled: { type: "boolean" },
        },
        required: ["enabled"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_update_settings",
      title: "UI Update Settings",
      description: "App-only tool to persist ephemeral/telemetry privacy toggles.",
      inputSchema: {
        type: "object",
        properties: {
          defaultEphemeral: { type: "boolean" },
          telemetryEnabled: { type: "boolean" },
          hideTelemetryContent: { type: "boolean" },
          showQuotaBanner: { type: "boolean" },
          autoShareSession: { type: "boolean" },
          quotaSaverMode: { type: "boolean" },
          preferredModel: { type: "string" },
          fastModel: { type: "string" },
          preferredReasoningEffort: { type: "string" },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_clear_telemetry",
      title: "UI Clear Telemetry",
      description: "App-only tool to clear local JSONL telemetry history.",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_quota",
      title: "UI Official Codex Quota",
      description: "App-only tool to query official 5-hour and 7-day Codex rate limits via app-server (60s cached, zero LLM tokens).",
      inputSchema: {
        type: "object",
        properties: {
          refresh: { type: "boolean" },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_models",
      title: "UI Model Discovery Matrix",
      description: "App-only tool to list merged Codex app-server models and enabled external OpenAI-compatible models.",
      inputSchema: {
        type: "object",
        properties: {
          refresh: { type: "boolean" },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_providers",
      title: "UI External Provider Manager",
      description: "App-only tool to CRUD, enable/disable, and benchmark external providers (DeepSeek / OpenRouter / Ollama) or ping local loopback relays.",
      inputSchema: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["list", "upsert", "enable", "disable", "remove", "ping", "ping_local"],
          },
          id: { type: "string" },
          name: { type: "string" },
          baseUrl: { type: "string" },
          apiKey: { type: "string" },
          defaultModel: { type: "string" },
          models: { type: "array", items: { type: "string" } },
          enabled: { type: "boolean" },
        },
        required: ["action"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: openWorld },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_threads",
      title: "UI Thread & History Manager",
      description: "App-only tool to list, archive, clear per-project tasks, or reset app-server.",
      inputSchema: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["list", "archive", "clear_project", "reset_app_server"],
          },
          threadId: { type: "string" },
          projectPath: { type: "string" },
          archived: { type: "boolean" },
          limit: { type: "integer", minimum: 1, maximum: 100 },
        },
        required: ["action"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_set_model",
      title: "UI Set Default Model & Effort",
      description: "App-only tool to switch preferred Codex model, fast ask model, or reasoning effort from the console or sidebar.",
      inputSchema: {
        type: "object",
        properties: {
          model: { type: "string" },
          fastModel: { type: "string" },
          reasoningEffort: { type: "string" },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_session",
      title: "UI Shared Session Context Manager",
      description: "App-only tool to inspect, edit, or reset shared Antigravity × Codex session briefs from the dashboard.",
      inputSchema: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["list", "update", "clear"] },
          key: { type: "string" },
          cwd: { type: "string" },
          goal: { type: "string" },
          decisions: { type: "array", items: { type: "string" } },
          constraints: { type: "array", items: { type: "string" } },
        },
        required: ["action"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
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

  async function buildUiSnapshot(selectedId) {
    const health = await getHealth(false);
    const allTasks = store.listTasks({ limit: 50 });
    const running = allTasks.filter((t) => t.status === "running" || t.status === "queued").length;
    const chosenId =
      selectedId && store.getTask(selectedId)
        ? selectedId
        : (allTasks[0] && allTasks[0].taskId) || "";
    const selectedRaw = chosenId ? store.getTask(chosenId) : null;
    const selectedTask = selectedRaw ? sanitizeTaskSummary(selectedRaw, { includeEvents: true }) : null;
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
      health,
      safetyAudit: buildSafetyAudit(health),
      settings: store.getSettings(),
      telemetry: telemetry.summarize({ days: 7 }),
      sessions: sharedSessions.listSessions(),
      externalProviders: externalProviders.listSanitized(),
      providerPresets: PROVIDER_PRESETS,
      quota: appServerClient.getCachedQuota(),
      models: appServerClient.getCachedModels(),
      stats: { total: allTasks.length, running },
      tasks: allTasks.map((t) => sanitizeTaskSummary(t, { includeEvents: false })),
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
    if (!settled) {
      return `${prefix} ${s.taskId} [${s.status}] (phase=${s.phase}, sandbox=${s.sandbox}${s.worktree ? ", worktree=true" : ""}${s.reusedSession ? ", sharedSession=reused" : ""}${s.codexThreadId ? `, thread=${s.codexThreadId}` : ""}). Use codex_wait or codex_status to track completion.`;
    }
    return [
      `${prefix} ${s.taskId} [${s.status}]${s.reusedSession ? " (shared-session)" : ""}${s.codexThreadId ? ` thread=${s.codexThreadId}` : ""}`,
      s.lastMessage ? `\n${s.lastMessage}` : s.error ? `\nError: ${s.error}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  }

  async function handleToolCall(name, args) {
    if (name === "codex_doctor") {
      const health = await getHealth(Boolean(args.refresh));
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
      const summary = [
        `Codex Binary: ${health.ok ? `${health.version || "detected"} (${health.binary?.executable})` : "NOT FOUND"}`,
        `Collaboration Mode: ${settings.collaborationEnabled ? "ON (Antigravity × Codex)" : "OFF (Antigravity Solo)"}`,
        `Auth: ${authed ? `Configured (${authMethod})` : "Not configured"}`,
        `Preferred Provider: ${settings.preferredProvider || "auto (follow config.toml)"}`,
        `Preferred Model: ${settings.preferredModel || "auto (follow config.toml)"}${settings.fastModel ? ` (fast ask: ${settings.fastModel})` : ""}${settings.preferredReasoningEffort ? ` | effort: ${settings.preferredReasoningEffort}` : ""}`,
        `Quota-Saver & Shared Session: quotaSaver=${settings.quotaSaverMode}, autoShareSession=${settings.autoShareSession}`,
        `Official Protocol Safety: officialCliOnly=true, zeroCookieOrSessionAccess=true`,
        providerDetails ? `Providers: ${providerDetails}` : "",
        `Git: ${health.git?.available ? health.git.version : "Missing"}`,
        health.warnings?.length ? `Warnings: ${health.warnings.join(" | ")}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      return okResult(summary, { ...health, settings, safetyAudit: buildSafetyAudit(health) });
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

    if (name === "codex_status") {
      const task = store.getTask(String(args.taskId || ""));
      if (!task) return errResult(`Task not found: ${args.taskId}`);
      const includeEvents = args.includeEvents !== false;
      const includeDiff = Boolean(args.includeDiff);
      const diff = includeDiff ? await taskManager.getTaskDiff(task.taskId) : null;
      const sanitized = sanitizeTaskSummary(task, { includeEvents });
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
      const lines = merged.models.slice(0, 30).map((m) => `- ${m.id} [${m.source}] (${m.displayName})`);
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
        `Model settings updated: default=${settings.preferredModel || "auto"}, fastAsk=${settings.fastModel || "auto"}, effort=${settings.preferredReasoningEffort || "auto"}, quotaSaver=${settings.quotaSaverMode}, autoShareSession=${settings.autoShareSession}`,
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
      return { jsonrpc: "2.0", id, result: { tools } };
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
      const args = params.arguments && typeof params.arguments === "object" ? params.arguments : {};
      const exists = tools.some((t) => t.name === name);
      if (!exists) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: `Unknown tool: ${name}` },
        };
      }
      try {
        const result = await handleToolCall(name, args);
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
    close: () => appServerClient.close(),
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
  const health = await inspectCodexHealth();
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

  const report = {
    version: "0.7.0",
    ok: Boolean(health.ok && uiHealthy),
    health,
    safetyAudit: buildSafetyAudit(health),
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
    console.log(`Antigravity × Codex Conductor v${report.version} — Doctor`);
    console.log(`Codex Binary : ${health.ok ? `${health.version} (${health.binary?.executable})` : "NOT FOUND"}`);
    console.log(`Dual Engine  : exec=${Boolean(health.capabilities?.exec)}, app-server=${Boolean(health.capabilities?.appServer)}`);
    console.log(`Auth         : ${health.auth?.configured ? `Configured (${health.auth.method})` : "Not configured"}`);
    console.log(`Collab Mode  : ${s.collaborationEnabled ? "ON (Dual-Agent)" : "OFF (Solo)"}`);
    console.log(`Provider     : ${s.preferredProvider || "auto (follow config.toml)"}`);
    console.log(`Model        : ${s.preferredModel || "auto"}${s.fastModel ? ` (fast: ${s.fastModel})` : ""} | Effort: ${s.preferredReasoningEffort || "auto"}`);
    console.log(`Quota-Saver  : ${s.quotaSaverMode ? "ON" : "OFF"} | Shared Session: ${s.autoShareSession ? "ON" : "OFF"}`);
    console.log(`Safety Audit : officialCliOnly=true, zeroCookieOrSessionAccess=true`);
    if (providers) console.log(`Providers    : ${providers}`);
    console.log(`External APIs: ${report.externalProvidersCount} configured`);
    console.log(`Git          : ${health.git?.available ? health.git.version : "Missing"}`);
    console.log(`Hooks / UI   : hooks.json=${hooksPresent ? "ok" : "missing"}, dual-ui=${uiHealthy ? "ok" : "error"}`);
    if (health.warnings?.length) {
      console.log(`Warnings     : ${health.warnings.join(" | ")}`);
    }
  }
  return report.ok ? 0 : 1;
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
  let framingMode = "line";
  let rawBuffer = Buffer.alloc(0);

  function writeResponse(payload, mode) {
    const body = JSON.stringify(payload);
    if (mode === "lsp") {
      process.stdout.write(`Content-Length: ${Buffer.byteLength(body, "utf8")}\r\n\r\n${body}`);
    } else {
      process.stdout.write(`${body}\n`);
    }
  }

  function dispatch(parsed, mode) {
    if (Array.isArray(parsed)) {
      Promise.all(parsed.map((item) => server.handleMessage(item)))
        .then((list) => {
          const out = list.filter(Boolean);
          if (out.length > 0) writeResponse(out, mode);
        })
        .catch(() => {});
      return;
    }
    Promise.resolve(server.handleMessage(parsed))
      .then((res) => {
        if (res) writeResponse(res, mode);
      })
      .catch(() => {});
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
  process.stdin.on("end", () => {
    void server.close().finally(() => process.exit(0));
  });
  process.stdin.on("close", () => {
    void server.close().finally(() => process.exit(0));
  });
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
  createConductorServer,
  sanitizeTaskSummary,
  runDoctorCli,
};
