#!/usr/bin/env node
// @ts-check
"use strict";

const { TaskStore } = require("./store");
const { TaskManager } = require("./task-manager");
const { inspectCodexHealth } = require("./codex-resolver");
const { buildConsoleHtml } = require("./ui-builder");
const { truncateText } = require("./event-parser");

const APP_RESOURCE_URI = "ui://codex-conductor/console.html";
const APP_MIME_TYPE = "text/html;profile=mcp-app";
const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
]);
const MAX_RESULT_TEXT_CHARS = 24000;

/**
 * Summarize a task cleanly without overflowing CallToolResult size limits.
 * @param {Record<string, any>} task
 * @param {{ includeEvents?: boolean }} [opts]
 */
function sanitizeTaskSummary(task, opts = {}) {
  if (!task) return null;
  const out = {
    taskId: task.taskId,
    kind: task.kind,
    role: task.role,
    roleLabel: task.roleLabel,
    title: task.title,
    status: task.status,
    cwd: task.cwd,
    worktreePath: task.worktreePath,
    sandbox: task.sandbox,
    autoApprove: task.autoApprove,
    worktree: task.worktree,
    model: task.model,
    provider: task.provider || null,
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
    commandsRunCount: task.commandsRunCount || 0,
    eventsCount: task.eventsCount || 0,
    lastMessage: truncateText(task.lastMessage || "", MAX_RESULT_TEXT_CHARS),
    reviewResult: task.reviewResult || null,
    error: task.error ? truncateText(task.error, 4000) : null,
  };
  if (opts.includeEvents) {
    out.recentEvents = Array.isArray(task.recentEvents) ? task.recentEvents.slice(-40) : [];
  }
  return out;
}

/**
 * Create a testable Codex Conductor MCP Server instance.
 * @param {{
 *   dataDir?: string,
 *   store?: TaskStore,
 *   taskManager?: TaskManager,
 *   healthInspector?: (opts?: any) => Promise<any>,
 *   version?: string,
 *   uiBaseDir?: string,
 * }} [opts]
 */
function createConductorServer(opts = {}) {
  const version = String(opts.version || "0.1.0");
  const store = opts.store || new TaskStore({ dataDir: opts.dataDir });
  const taskManager = opts.taskManager || new TaskManager({ store });
  const healthInspector = opts.healthInspector || inspectCodexHealth;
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
        "Inspect local OpenAI Codex CLI installation, Windows shim/binary resolution, authentication status, Git availability, and supported subcommands (exec, review, resume, fork, worktree, output-schema).",
      inputSchema: {
        type: "object",
        properties: {
          refresh: { type: "boolean", description: "Force fresh probe instead of short cache." },
        },
        additionalProperties: false,
      },
    },
    {
      name: "codex_dispatch",
      title: "Dispatch Codex Worker",
      description:
        "Launch an asynchronous Codex CLI worker (`codex exec`) with a specialized role preset (`implementer`, `refactorer`, `reviewer`, `debugger`, `second_opinion`, `custom`), sandbox policy, and optional isolated `--worktree`. Returns immediately with `taskId` so Antigravity can work in parallel or wait with `codex_wait`.",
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
            enum: ["low", "medium", "high"],
            description: "Optional model_reasoning_effort override.",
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
          skipGitRepoCheck: { type: "boolean", description: "Allow running outside a Git repository." },
          outputSchema: {
            type: "object",
            description: "Optional JSON Schema enforcing structured final output.",
          },
        },
        required: ["prompt"],
        additionalProperties: false,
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
          skipGitRepoCheck: { type: "boolean" },
          images: { type: "array", items: { type: "string" } },
          outputSchema: { type: "object" },
        },
        required: ["prompt"],
        additionalProperties: false,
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
          skipGitRepoCheck: { type: "boolean" },
          images: { type: "array", items: { type: "string" } },
          outputSchema: { type: "object" },
        },
        required: ["prompt"],
        additionalProperties: false,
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
          prompt: { type: "string", description: "Optional focus areas or review criteria." },
          title: { type: "string" },
          model: { type: "string" },
          provider: {
            type: "string",
            description: "Optional custom model_provider name from ~/.codex/config.toml (e.g. CC Switch provider).",
          },
          reasoningEffort: { type: "string", enum: ["low", "medium", "high"] },
          skipGitRepoCheck: { type: "boolean" },
        },
        additionalProperties: false,
      },
    },
    {
      name: "codex_status",
      title: "Get Codex Task Status & Diff",
      description:
        "Inspect detailed status, thread ID, recent timeline events, handoff summary, and optional git status/diff for a specific Codex task.",
      inputSchema: {
        type: "object",
        properties: {
          taskId: { type: "string", description: "Conductor taskId." },
          includeEvents: { type: "boolean", description: "Include recent event timeline (default: true)." },
          includeDiff: { type: "boolean", description: "Include read-only git status/diff (default: false)." },
        },
        required: ["taskId"],
        additionalProperties: false,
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
            enum: ["all", "running", "completed", "failed", "cancelled", "interrupted"],
          },
          limit: { type: "integer", minimum: 1, maximum: 100 },
        },
        additionalProperties: false,
      },
    },
    {
      name: "codex_cancel",
      title: "Cancel Codex Task",
      description: "Terminate a running Codex worker process tree cleanly.",
      inputSchema: {
        type: "object",
        properties: {
          taskId: { type: "string" },
          reason: { type: "string" },
        },
        required: ["taskId"],
        additionalProperties: false,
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
    },
    {
      name: "codex_open_console",
      title: "Codex Conductor",
      description:
        "Open the live Codex Conductor side-pane or full-page MCP App console to inspect active workers, Codex thread IDs, event timelines, touched files, and structured cross-review findings. All parameters are optional.",
      inputSchema: {
        type: "object",
        properties: {
          taskId: { type: "string", description: "Optional taskId to pre-select in the console." },
        },
        additionalProperties: false,
      },
      _meta: {
        ui: { resourceUri: APP_RESOURCE_URI },
        "com.google.antigravity/ui": {
          entrypoints: [
            { type: "aux_pane", title: "Codex Conductor" },
            { type: "global", title: "Codex Conductor" },
          ],
        },
      },
    },
    // App-only tools (callable only by the MCP App iframe)
    {
      name: "codex_ui_snapshot",
      title: "UI Snapshot",
      description: "App-only snapshot of Codex health, task queue, selected task detail, and git diff.",
      inputSchema: {
        type: "object",
        properties: {
          taskId: { type: "string" },
        },
        additionalProperties: false,
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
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
      _meta: {
        ui: { visibility: ["app"] },
      },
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
      _meta: {
        ui: { visibility: ["app"] },
      },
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
      _meta: {
        ui: { visibility: ["app"] },
      },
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
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
  ];

  const resources = [
    {
      uri: APP_RESOURCE_URI,
      name: "Codex Conductor Console",
      description: "Live interactive console for Antigravity × OpenAI Codex worker orchestration and cross-model review.",
      mimeType: APP_MIME_TYPE,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
  ];

  async function buildUiSnapshot(selectedId) {
    const health = await getHealth(false);
    const allTasks = store.listTasks({ limit: 50 });
    const running = allTasks.filter((t) => t.status === "running").length;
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
      health,
      settings: store.getSettings(),
      stats: { total: allTasks.length, running },
      tasks: allTasks.map((t) => sanitizeTaskSummary(t, { includeEvents: false })),
      selectedTaskId: chosenId,
      selectedTask,
      selectedDiff,
    };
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
        providerDetails ? `Providers: ${providerDetails}` : "",
        `Git: ${health.git?.available ? health.git.version : "Missing"}`,
        health.warnings?.length ? `Warnings: ${health.warnings.join(" | ")}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      return okResult(summary, { ...health, settings });
    }

    const requireCollabMode = () => {
      if (!store.getSettings().collaborationEnabled) {
        return errResult(
          "Codex collaboration mode is currently OFF (Antigravity Solo mode). Turn ON the Collaboration switch in the Codex Conductor console or call codex_set_collab_mode({ enabled: true }) first."
        );
      }
      return null;
    };

    if (name === "codex_dispatch") {
      const blocked = requireCollabMode();
      if (blocked) return blocked;
      const task = await taskManager.dispatch(args);
      const summary = `Dispatched Codex ${task.roleLabel} task ${task.taskId} (sandbox=${task.sandbox}${task.worktree ? ", worktree=true" : ""}, pid=${task.pid}). Use codex_wait or codex_status to track completion.`;
      return okResult(summary, { task: sanitizeTaskSummary(task) });
    }

    if (name === "codex_wait") {
      const res = await taskManager.waitForTasks(args);
      const sanitized = res.tasks.map((t) => sanitizeTaskSummary(t, { includeEvents: false }));
      const lines = sanitized.map(
        (t) =>
          `- ${t.taskId} [${t.status}]${t.codexThreadId ? ` thread=${t.codexThreadId}` : ""}${t.lastMessage ? `\n  ${truncateText(t.lastMessage, 600)}` : t.error ? `\n  error: ${t.error}` : ""}`
      );
      const text = `Wait (${res.mode}) ${res.settled ? "settled" : "timed out"}:\n${lines.join("\n")}`;
      return okResult(text, { ...res, tasks: sanitized });
    }

    if (name === "codex_resume") {
      const blocked = requireCollabMode();
      if (blocked) return blocked;
      const task = await taskManager.resume(args);
      const summary = `Resumed Codex thread ${task.parentThreadId} as task ${task.taskId} (pid=${task.pid}).`;
      return okResult(summary, { task: sanitizeTaskSummary(task) });
    }

    if (name === "codex_fork") {
      const blocked = requireCollabMode();
      if (blocked) return blocked;
      const task = await taskManager.fork(args);
      const summary = `Forked Codex thread ${task.parentThreadId} into new task ${task.taskId} (pid=${task.pid}).`;
      return okResult(summary, { task: sanitizeTaskSummary(task) });
    }

    if (name === "codex_review") {
      const blocked = requireCollabMode();
      if (blocked) return blocked;
      const task = await taskManager.review(args);
      const summary = `Started Codex cross-model review task ${task.taskId} (${task.roleLabel}, pid=${task.pid}). Use codex_wait to collect findings.`;
      return okResult(summary, { task: sanitizeTaskSummary(task) });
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
      const text = [
        `Task ${sanitized.taskId}: ${sanitized.status} (${sanitized.roleLabel})`,
        sanitized.codexThreadId ? `Thread ID: ${sanitized.codexThreadId}` : "",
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

    if (name === "codex_set_provider") {
      const settings = store.setPreferredProvider(args.provider);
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

    if (name === "codex_open_console") {
      const snap = await buildUiSnapshot(args.taskId ? String(args.taskId) : "");
      return okResult(
        `Opened Codex Conductor console (${snap.stats.total} tasks, ${snap.stats.running} running).`,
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
      await getHealth(true);
      const snap = await buildUiSnapshot("");
      return okResult("provider_updated", snap);
    }

    if (name === "codex_ui_set_collab_mode") {
      store.setCollaborationEnabled(Boolean(args.enabled));
      const snap = await buildUiSnapshot("");
      return okResult("collab_mode_updated", snap);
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
      if (uri !== APP_RESOURCE_URI) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32002, message: `Resource not found: ${uri}` },
        };
      }
      const html = buildConsoleHtml({ baseDir: opts.uiBaseDir });
      return {
        jsonrpc: "2.0",
        id,
        result: {
          contents: [
            {
              uri: APP_RESOURCE_URI,
              mimeType: APP_MIME_TYPE,
              text: html,
              _meta: { ui: { prefersBorder: false } },
            },
          ],
        },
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
    taskManager,
    getClientState: () => ({ ...clientState }),
  };
}

/**
 * Start stdio MCP transport supporting both newline-delimited JSON and `Content-Length` LSP frames.
 */
function startStdioServer(argv = process.argv.slice(2)) {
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
  process.stdin.on("end", () => process.exit(0));
  process.stdin.on("close", () => process.exit(0));
  process.stdin.resume();
}

if (require.main === module) {
  startStdioServer();
}

module.exports = {
  APP_RESOURCE_URI,
  APP_MIME_TYPE,
  createConductorServer,
  sanitizeTaskSummary,
};
