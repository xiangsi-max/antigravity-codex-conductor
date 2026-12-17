// @ts-check
"use strict";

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
 * @param {{ supportsUi?: boolean, exposeAll?: boolean }} [opts]
 */
function filterToolsForClient(tools, { supportsUi = false, exposeAll = false } = {}) {
  if (supportsUi || exposeAll) return tools;
  return tools.filter((t) => !isAppOnlyTool(t));
}

/**
 * Build the complete 36-tool MCP registry (19 core + 17 app-only).
 * @param {{ openWorld?: boolean }} [opts]
 */
function buildToolDefinitions({ openWorld = true } = {}) {
  const workspace = { type: "string", description: "Existing working dir (default: server cwd)." };
  const taskTitle = { type: "string", description: "Short console label (default: prompt excerpt)." };
  const cliModel = { type: "string", description: "Codex CLI model ID from codex_list_models ('auto' uses CLI config; external IDs require allowCodexCli)." };
  const cliProvider = { type: "string", description: "CLI model_provider name ([A-Za-z0-9_.-]+; 'auto' follows config.toml)." };
  const cliEffort = {
    type: "string",
    description: "CLI reasoning effort supported by the model, e.g. 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent' ('auto' uses CLI config; default: saved preference).",
  };
  const cliServiceTier = {
    type: "string",
    description: "Speed tier override ('standard', 'priority'/'fast', 'ultrafast', 'flex', or 'auto'). Unsupported explicit tiers fail.",
  };
  const savedServiceTier = {
    type: "string",
    description: "Default speed tier ('standard', 'priority'/'fast', 'ultrafast', 'flex'; 'auto'/'' clears). Incompatible models degrade to standard.",
  };
  const reworkFindingsSchema = {
    type: "array",
    items: {
      description: "Issue string or { severity?, file?, line?, title?, detail?, suggestion? }.",
    },
    description: "Findings to fix; omitted + reviewTaskId imports findings from that review.",
  };
  const ephemeral = { type: "boolean", description: "Omit run from Codex CLI history, not local task records (default: CODEX_EPHEMERAL or false)." };
  const syncWaitMs = {
    type: "integer", minimum: 0, maximum: 150000,
    description: "Foreground wait in ms (0-150000, default 0; positive floors at 100). Timeout leaves work running.",
  };
  const idleTimeoutMs = {
    type: "integer", minimum: 0,
    description: "CLI inactivity timeout in ms (>=0; 0 disables; default CODEX_IDLE_TIMEOUT_MS or 300000).",
  };
  const skipGitRepoCheck = { type: "boolean", description: "Bypass CLI Git repo check for a trusted directory (default false)." };
  const images = { type: "array", items: { type: "string" }, description: "Local image paths to attach via -i (e.g. ['ui.png'])." };
  const outputSchema = { type: "object", description: "JSON Schema for final response (--output-schema)." };
  const extraContext = { type: "string", description: "One-off background text for this prompt." };
  const sharedContext = {
    sessionKey: { type: "string", description: "Workspace path or session slug (default: cwd; falls back on workspace mismatch)." },
    sessionContext: {
      description: 'Note string (appended as decision) or { goal?, decisions?, constraints?, appendDecision?, appendConstraint? }.',
    },
    reuseSession: { type: "boolean", description: "Allow compatible warm CLI thread reuse when autoShareSession is on (default true)." },
  };
  const threadRun = {
    taskId: { type: "string", description: "Prior Conductor task ID (cdx_...) with codexThreadId; supplies fallback cwd/model unless threadId given." },
    threadId: { type: "string", description: "Codex thread ID (overrides taskId's thread)." },
    cwd: { type: "string", description: "Existing working dir (default: parent task cwd, then server cwd)." },
    title: taskTitle,
    model: { type: "string", description: "Codex CLI model ID (default: parent model, then saved pref; 'auto' follows CLI config; external IDs require allowCodexCli)." },
    provider: cliProvider,
    reasoningEffort: cliEffort,
    serviceTier: cliServiceTier,
    worktree: { type: "boolean", description: "Use isolated Git --worktree (default false)." },
    syncWaitMs,
    idleTimeoutMs,
    skipGitRepoCheck,
    images,
    outputSchema,
  };

  const providerSetting = { type: "string", description: "CLI model_provider name ([A-Za-z0-9_.-]+); omit, '' or 'auto' clears override." };
  const expectedSettingsVersion = { type: "integer", minimum: 0, description: "Optional settings version check; conflicts if stale." };
  const collaboration = { type: "boolean", description: "True enables Codex runs; false blocks ask/dispatch/resume/fork/review/rework without stopping active tasks." };
  const modelRefresh = { type: "boolean", description: "Bypass 60s Codex model cache (default false)." };
  const preferredModel = { type: "string", description: "Default Codex CLI model ID ('auto'/'' clears; external IDs require allowCodexCli)." };
  const fastModel = { type: "string", description: "CLI or external providerId/modelId for codex_ask in Quota-Saver mode ('auto'/'' clears)." };
  const uiEffort = {
    type: "string",
    description: "Default CLI effort supported by the model, e.g. 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent' ('auto'/'' restores CLI default).",
  };
  const quotaSaverMode = { type: "boolean", description: "Request concise handoffs, cap summaries to 4 KB and route codex_ask via fastModel (default true)." };
  const autoShareSession = { type: "boolean", description: "Share workspace briefs and allow compatible warm thread reuse (default true)." };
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
        "Ask Codex or an enabled external model a repository, document, or deliverable question (including outside Git with skipGitRepoCheck: true). " +
        "Use for analysis, independent verification, or a second opinion, not edits (codex_dispatch) or a Git diff review (codex_review). " +
        "Read-only against cwd (sandbox='read-only'; never edits workspace files or user configuration). Each non-idempotent external LLM call sends context to the provider and logs local run metadata (and shared context when enabled). " +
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
        "Wait for specified Codex tasks to finish (completed, failed, cancelled or interrupted). " +
        "Use after dispatch, fork or review, not for an immediate snapshot (codex_status) or ID lookup (codex_list_tasks).\n" +
        "Behavior: Read-only, idempotent and local-only (no network I/O or file writes); works with Collaboration Mode OFF. " +
        "Returns immediately if satisfied. Otherwise listens for local completions and shared state file changes for peer tasks, rechecking at timeout. " +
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
        "Use to continue the same conversation, not to explore an alternative branch (codex_fork). " +
        "Runs codex exec resume asynchronously (positive syncWaitMs waits without cancelling on expiry). " +
        "Returns status/handoff text and structuredContent {settled, timedOut, task} (4000-char lastMessage budget in Quota-Saver mode, 24000 otherwise).",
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
        "Immediate launches (non-locking or unlocked repo) reserve one of the 4 global worker slots atomically and reject with isError: true when full; locking forks on a busy repo queue without holding a slot until the repo lock frees.\n" +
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
        "structured mode validates Git repo/refs first (isError: true on bad ref, timeout, or maxBuffer without spawning), caps diff at 120 KiB UTF-8, validates JSON strictly on exit, and blocks auto-approval on truncated/empty/untracked-only coverage; native modes run codex exec review without the 120 KiB cap. " +
        "Reviews skip write locks and reserve one of 4 global slots atomically (isError: true when full).\n" +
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
        "Inspect one task's phase, thread ID, events and optional Git diff (local read-only). " +
        "Returns status text and structuredContent {task, diff} (up to 40 recentEvents by default; 4000-char lastMessage and compact reviewResult in Quota-Saver mode, 24000 otherwise).",
      inputSchema: {
        type: "object",
        properties: {
          taskId: { type: "string", description: "Required Conductor task ID (cdx_...) from a worker or codex_list_tasks, not a thread ID." },
          includeEvents: { type: "boolean", description: "Optional: include up to 40 recent events in the structured task (default true)." },
          includeDiff: { type: "boolean", description: "Optional: read Git status and diff with a 32 KiB patch budget, scoped to touched files when a delta exists (default false)." },
          diffSource: { type: "string", enum: ["live", "snapshot"], description: "Optional diff source when includeDiff=true: live (default) or snapshot." },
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
        "List local Conductor tasks newest first. Use for task ID lookup, not full details (codex_status) or waiting (codex_wait).\n" +
        "Behavior: Read-only local lookup; works regardless of Collaboration Mode (oldest finished tasks prune toward 200).\n" +
        "Parameters: status ('all'/'' skips filter), limit (1-100, default 50).\n" +
        "Returns: Task lines and structuredContent {tasks} with compact summaries (600-char lastMessage preview, compact reviewResult, no recentEvents).",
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
        "Cancel a queued or running task in the Conductor instance that started it. Use codex_manage_threads for history.\n" +
        "Behavior: Works regardless of Collaboration Mode; terminal tasks return unchanged. Active tasks persist status='cancelled', abort in-flight external HTTP asks, and terminate CLI process trees (Windows taskkill /T /F; POSIX SIGTERM -> SIGKILL process group).\n" +
        "Parameters: Required taskId (cdx_...) and optional reason ('' clears error; omission uses default).\n" +
        "Returns: Confirmation text and structuredContent {cancelled, alreadyFinished, task} (Quota-Saver trimmed, no recentEvents).",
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
        "External IDs (e.g. 'deepseek/deepseek-reasoner') work in codex_ask/fastModel, and in CLI runs when allowCodexCli is enabled.\n" +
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
        "Applies an idempotent, reversible patch to local state.json, leaving omitted settings and ~/.codex/config.toml unchanged. Invalid model IDs, invalid serviceTier values, or an Ask-only/disabled external model as the CLI default return isError: true; enable allowCodexCli on the provider or use fastModel. " +
        "Returns a preference summary and structuredContent {settings}.",
      inputSchema: {
        type: "object",
        properties: {
          model: preferredModel,
          fastModel,
          reasoningEffort: {
            type: "string",
            description: "Optional default CLI effort supported by the model (e.g. 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'). 'auto' restores CLI defaults; omission preserves the current setting.",
          },
          serviceTier: savedServiceTier,
          quotaSaverMode,
          autoShareSession,
          expectedSettingsVersion,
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
        "get and list read briefs. update applies goal, replaces supplied arrays before deduplicated appends (max 12), bumps briefRevision on changes, prunes past 40 sessions and saves. clear deletes the brief, handoffs and thread binding (not the Codex CLI thread). " +
        "Mutations lock and merge sessions.json across instances with revision conflict checks; disk errors roll back memory.\n" +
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
          expectedBriefRevision: { type: "integer", minimum: 0, description: "Optional brief revision check; conflicts if stale." },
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
          diffSource: { type: "string", enum: ["live", "snapshot"], description: "Optional diff view for selectedTask: live (default) or snapshot." },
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
          diffSource: { type: "string", enum: ["live", "snapshot"], description: "Optional diff view for selectedTask: live (default) or snapshot." },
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
          diffSource: { type: "string", enum: ["live", "snapshot"], description: "Optional diff view for selectedTask: live (default) or snapshot." },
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
        "Stop a queued or running task from its owning instance's console. " + appOnly +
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
          expectedSettingsVersion,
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
          expectedSettingsVersion,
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
          saveDiffSnapshots: { type: "boolean", description: "Optional: save completion diff snapshots under tasks/<taskId>/diff-snapshot.json before releasing write locks (initially false)." },
          updateCheckIntervalHours: { type: "integer", minimum: 0, maximum: 168, description: "Optional: hours between automatic GitHub update checks (0-168, default 6); set 0 to disable periodic checks." },
          expectedSettingsVersion,
        },
        additionalProperties: false,
      },
      annotations: { title: "UI Update Settings", readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_check_updates",
      title: "UI Check Updates",
      description:
        "Check GitHub Releases for a newer Codex Conductor version and refresh the update banner. " + appOnly +
        "Use for an explicit manual check, not polling; no model-visible tool forces update checks. " +
        "Queries GitHub Releases (bypassing cache and backoff when force is true, default true), updates local update-check.json cache, respects CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK=1, and makes no repository or config edits. " +
        "Returns 'update_checked' and a refreshed structuredContent snapshot with updated updateCheck.",
      inputSchema: {
        type: "object",
        properties: {
          force: { type: "boolean", description: "Optional: bypass update cache and backoff to query GitHub Releases immediately (default true)." },
        },
        additionalProperties: false,
      },
      annotations: { title: "UI Check Updates", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: openWorld },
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
        "Behavior: Works regardless of Collaboration Mode; mutations and ping write providers.json (0600, serialized via providers.json.lock with configRevision ping merge protection). " +
        "list reads memory (refreshing when providers.json changes on disk); set_codex_cli toggles opt-in dynamic Codex CLI execution (Responses API, without editing ~/.codex/config.toml); ping sends GET <baseUrl>/models (6s timeout, saved Bearer key if set), replaces up to 100 cached models on non-empty 2xx lists (filling empty defaultModel) and persists latency/error; ping_local forces a health refresh and TCP-probes config.toml loopback relays (1200ms timeout) without writing providers.json.\n" +
        "Parameters: list/ping_local ignore id and upsert fields; enable/disable/remove/ping use only id; set_codex_cli uses id and allowCodexCli. " +
        "On upsert, id lowercases, baseUrl is always required (no user:pass@; query/hash disallowed when allowCodexCli is true), omitted name resets to id, blank apiKey keeps the saved secret only when the normalized baseUrl origin is unchanged (changing origin clears the saved key; remove to clear), models=[] clears cached IDs while keeping omitted defaultModel, and omitted allowCodexCli preserves the existing value (default false). " +
        "Example: {action: 'upsert', id: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', defaultModel: 'deepseek-reasoner', allowCodexCli: false}, then {action: 'ping', id: 'deepseek'}.\n" +
        "Returns: 'providers' and structuredContent {action, actionResult, providers, presets} with masked apiKeyPreview; invalid config or unknown id on enable/disable/set_codex_cli/ping returns isError: true, unknown remove returns removed=false, and ping HTTP/timeout failures return actionResult.ok=false.",
      inputSchema: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["list", "upsert", "enable", "disable", "set_codex_cli", "remove", "ping", "ping_local"],
            description: "Required: list records, upsert a configuration, enable or disable routing, set_codex_cli to toggle Codex CLI execution mode, remove a record, ping an endpoint or ping_local to probe configured loopback relays.",
          },
          id: { type: "string", description: "Provider ID required to target a provider (all actions except list and ping_local). Use ^[a-z0-9][a-z0-9_-]{0,31}$, e.g. 'ollama'." },
          name: { type: "string", description: "Optional upsert display label, e.g. 'Local Ollama'. Defaults to the provider ID even on updates." },
          baseUrl: { type: "string", description: "Required for upsert: HTTP(S) API root without /models or /chat/completions, e.g. http://127.0.0.1:11434/v1." },
          apiKey: { type: "string", description: "Optional upsert bearer key stored locally in providers.json. Omit or leave blank to keep the existing key when baseUrl keeps the same normalized origin (origin changes clear it; none for a new provider)." },
          defaultModel: { type: "string", description: "Optional upsert model ID without provider prefix, e.g. 'deepseek-chat'. Omission preserves the current default or starts empty." },
          models: { type: "array", items: { type: "string" }, description: "Optional upsert list of raw model IDs. Keeps up to 100 distinct nonblank IDs; defaults to the saved list or the supplied default model if any." },
          enabled: { type: "boolean", description: "Optional upsert flag for discovery and external ask routing. Defaults to the saved value or true for a new provider." },
          allowCodexCli: { type: "boolean", description: "Optional opt-in flag (default false) allowing this provider's models as Codex CLI execution channels (Responses API via dynamic -c flags and env-injected key; ~/.codex/config.toml stays untouched)." },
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
        "Idempotently patches local state.json without editing CLI config. Reset to auto to undo overrides. Invalid serviceTier values or an Ask-only/disabled external model as the CLI default return isError: true; enable allowCodexCli or use fastModel instead. " +
        "Returns 'model_updated' and a structuredContent snapshot including settings, models and tasks.",
      inputSchema: {
        type: "object",
        properties: {
          model: preferredModel,
          fastModel,
          reasoningEffort: uiEffort,
          serviceTier: savedServiceTier,
          expectedSettingsVersion,
        },
        additionalProperties: false,
      },
      annotations: { title: "UI Set Default Model, Effort & Speed Tier", readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_export_transcript",
      title: "UI Task Transcripts",
      description: "Inspect, export or save redacted task transcripts. " + appOnly,
      inputSchema: {
        type: "object", additionalProperties: false, required: ["action"],
        properties: {
          action: { type: "string", enum: ["inspect", "export", "save"], description: "Inspect one task, return text, or save locally." },
          taskId: { type: "string", description: "Single task ID, required for inspect." },
          taskIds: { type: "array", items: { type: "string" }, maxItems: 50, description: "Task IDs in export order." },
          format: { type: "string", enum: ["markdown", "json"], default: "markdown", description: "Export format." },
          includeAssembledPrompt: { type: "boolean", default: true, description: "Include the prompt sent to Codex." },
          includeEvents: { type: "boolean", default: true, description: "Include timeline events." },
          sourceTool: { type: "string", description: "Filter by invoking tool." },
          query: { type: "string", description: "Filter by keyword." },
          limit: { type: "integer", minimum: 1, maximum: 50, default: 20, description: "Maximum tasks to export." },
        },
      },
      annotations: { title: "UI Task Transcripts", readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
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
        "Applies the action, then awaits a full snapshot (15s-cached health with possible loopback TCP probes, up to 50 tasks, retained telemetry totals with a 7-day trend, 16 KiB patch-body diff). Snapshot errors do not roll back saved mutations. " +
        "update bumps briefRevision on changes and prunes past 40 sessions; clear removes the brief, handoffs and binding (not the Codex CLI thread). " +
        "Mutations lock and merge sessions.json across instances with revision conflict checks; disk errors roll back memory.\n" +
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
          expectedBriefRevision: { type: "integer", minimum: 0, description: "Optional brief revision check; conflicts if stale." },
        },
        required: ["action"],
        additionalProperties: false,
      },
      annotations: { title: "UI Shared Session Context Manager", readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "codex_ui_dsh_setup",
      title: "UI Auto-Configure DeepSeek Harness (DSH)",
      description:
        "Inspect local DeepSeek Harness (DSH) profiles and automatically install, update, or remove Codex Conductor's MCP integration. " + appOnly +
        "Use from the Console's Use with DSH tab; no model-visible tool modifies DSH profiles.\n" +
        "Behavior: Works regardless of Collaboration Mode; marked destructiveHint=true because install/uninstall edit ~/.dsh/profiles/<profile>/cordis.patch.yml (via lockfile, sibling backup, and atomic write inside a delimited managed block) and openWorldHint=true because install may run `dsh plugin --profile <profile> add @deepseek-ai/dsh-mcp-client@<dsh-version>` to match the local DSH CLI version. " +
        "inspect is read-only (runs `dsh --version`, lists profiles, inspects package.json/cordis.patch.yml, and renders preview YAML). " +
        "install skips already-matching MCP client installs, refuses symlinks and manual mcp-codex-conductor conflicts, verifies non-desktop profiles via `dsh --profile <profile> --dump-config`, and optionally enables shared Collaboration Mode. " +
        "uninstall removes only the Codex Conductor managed block without uninstalling @deepseek-ai/dsh-mcp-client.\n" +
        "Parameters: Required action ('inspect', 'install', 'uninstall'); profiles (1-16 safe profile names, required for install/uninstall); optional launchMode ('local' node+server.js default when persistent, or 'npx'), envKeys (up to 10 safe env var names forwarded via !!js process.env.<KEY>), enableCollabMode (boolean, install only), and skipPluginInstall (boolean, install only). " +
        "Example: {action: 'install', profiles: ['desktop', 'tui'], launchMode: 'local', enableCollabMode: true}.\n" +
        "Returns: 'dsh_setup' and structuredContent {action, ok, partial, collabEnabled, collabUpdated, results, status} (or {action, status} on inspect); invalid profile names, unsafe envKeys, or missing profiles on install/uninstall return isError: true.",
      inputSchema: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["inspect", "install", "uninstall"], description: "Required: inspect local DSH profiles, install/update MCP config for selected profiles, or uninstall Conductor's managed block." },
          profiles: { type: "array", items: { type: "string" }, description: "Target DSH profile names (e.g. ['desktop', 'tui']). Required for install and uninstall; ignored by inspect." },
          launchMode: { type: "string", enum: ["local", "npx"], description: "Optional MCP server launch mode: 'local' (node + active server.js, default when persistent) or 'npx' (npx -y antigravity-codex-conductor)." },
          envKeys: { type: "array", items: { type: "string" }, description: "Optional environment variable names to forward into DSH via !!js process.env.<KEY> (max 10 valid identifier names)." },
          enableCollabMode: { type: "boolean", description: "Optional (install only): enable Collaboration Mode in the shared Conductor data directory if currently OFF." },
          skipPluginInstall: { type: "boolean", description: "Optional (install only): skip `dsh plugin add` and only update cordis.patch.yml." },
        },
        required: ["action"],
        additionalProperties: false,
      },
      annotations: { title: "UI Auto-Configure DeepSeek Harness (DSH)", readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: openWorld },
      _meta: { ui: { visibility: ["app"] } },
    },
  ];

  return tools;
}

/**
 * Build the MCP Apps UI resource list.
 */
function buildResources() {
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
  return resources;
}

module.exports = {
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
};
