// @ts-check
"use strict";

const { truncateText } = require("./event-parser");
const { validateDynamicCodexBaseUrl } = require("./external-providers");
const { assertSafeModelId } = require("./validate");
const {
  MAX_RESULT_TEXT_CHARS,
  COMPACT_HANDOFF_CHARS,
  LIST_PREVIEW_TEXT_CHARS,
  buildSafetyAudit,
  buildSafetyPolicy,
  formatSafetyLines,
  sanitizeTaskSummary,
} = require("./snapshot-builder");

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

/**
 * Create the modular MCP tool request handler registry decoupled from tool definitions
 * and JSON-RPC framing (R07-C).
 *
 * @param {{
 *   version: string,
 *   store: any,
 *   telemetry: any,
 *   sharedSessions: any,
 *   externalProviders: any,
 *   appServerClient: any,
 *   taskManager: any,
 *   updateChecker: any,
 *   dshSetup?: any,
 *   canInvokeUiMutation?: () => boolean,
 *   getHealth: (force?: boolean) => Promise<any>,
 *   snapshots: ReturnType<import("./snapshot-builder").createSnapshotHelpers>,
 *   providerPresets: Record<string, any>,
 *   probeTcpLatency: (host: string, port: number) => Promise<any>,
 * }} deps
 */
function createToolHandlers(deps) {
  const {
    version,
    store,
    telemetry,
    sharedSessions,
    externalProviders,
    appServerClient,
    taskManager,
    updateChecker,
    dshSetup,
    canInvokeUiMutation,
    getHealth,
    snapshots,
    providerPresets,
    probeTcpLatency,
  } = deps;

  const {
    resolveReworkHistory,
    buildUiSnapshot,
    buildMergedModels,
    buildThreadsState,
    formatTaskOutcomeText,
    formatUpdateVersionLine,
  } = snapshots;

  const requireCollabMode = () => {
    if (!store.getSettings().collaborationEnabled) {
      return errResult(
        "Codex collaboration mode is currently OFF (Antigravity Solo mode). Turn ON the Collaboration switch in the Codex Conductor console or call codex_set_collab_mode({ enabled: true }) first."
      );
    }
    return null;
  };

  const validateCliDefaultModel = (candidate) => {
    const cleaned = typeof candidate === "string" ? candidate.trim() : "";
    if (!cleaned || cleaned.toLowerCase() === "auto") return null;
    const extInfo = externalProviders.inspectExternalModel
      ? externalProviders.inspectExternalModel(cleaned)
      : null;
    if (extInfo) {
      if (!extInfo.allowCodexCli) {
        return `External model "${cleaned}" is Ask-only (only supported for codex_ask / fastModel). Enable Codex CLI mode (allowCodexCli) on provider "${extInfo.providerId}", pass it in fastModel instead, or pick a Codex CLI model for default model.`;
      }
      if (!extInfo.enabled) {
        return `External provider "${extInfo.providerId}" is currently disabled. Enable it before setting "${cleaned}" as the default model.`;
      }
      try {
        assertSafeModelId(extInfo.modelId);
        validateDynamicCodexBaseUrl(extInfo.provider.baseUrl);
      } catch (err) {
        return err && /** @type {any} */ (err).message ? /** @type {any} */ (err).message : String(err);
      }
      return null;
    }
    try {
      assertSafeModelId(cleaned);
    } catch (err) {
      return err && /** @type {any} */ (err).message ? /** @type {any} */ (err).message : String(err);
    }
    return null;
  };

  const summarizeTaskForModel = (task, opts = {}) => {
    const compact = Boolean(store.getSettings().quotaSaverMode);
    const defaultBudget = compact ? COMPACT_HANDOFF_CHARS : MAX_RESULT_TEXT_CHARS;
    return sanitizeTaskSummary(task, {
      maxMessageChars: defaultBudget,
      compactReview: compact,
      compactEvents: compact,
      ...opts,
    });
  };

  async function runThreadAction(args = {}, opts = {}) {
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
    return buildThreadsState(args, opts);
  }

  /** @type {Record<string, (args: Record<string, any>) => Promise<any>>} */
  const handlers = {
    async codex_doctor(args) {
      const health = await getHealth(Boolean(args.refresh));
      const updateCheck = updateChecker.getCachedState();
      const authed =
        typeof health.auth?.configured === "boolean"
          ? health.auth.configured
          : Boolean(health.auth?.cliLoggedIn || health.auth?.hasOpenAiApiKey);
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
      const extList = externalProviders.listSanitized();
      const extCliCount = extList.filter((p) => p.enabled && p.allowCodexCli).length;
      const summary = [
        `Conductor Version: ${formatUpdateVersionLine(updateCheck)}`,
        `Codex Binary: ${health.ok ? `${health.version || "detected"} (${health.binary?.executable})` : "NOT FOUND"}`,
        `Collaboration Mode: ${settings.collaborationEnabled ? "ON (Antigravity × Codex)" : "OFF (Antigravity Solo)"}`,
        `Auth: ${authed ? `Configured (${authMethod})` : "Not configured"}`,
        `Preferred Provider: ${settings.preferredProvider || "auto (Codex CLI settings)"}`,
        `Preferred Model: ${settings.preferredModel || "auto (Codex CLI settings)"}${settings.fastModel ? ` (fast ask: ${settings.fastModel})` : ""}${settings.preferredReasoningEffort ? ` | effort: ${settings.preferredReasoningEffort}` : ""}${settings.preferredServiceTier ? ` | speedTier: ${settings.preferredServiceTier}` : ""}`,
        `Quota-Saver & Shared Session: quotaSaver=${settings.quotaSaverMode}, autoShareSession=${settings.autoShareSession}`,
        ...formatSafetyLines(safetyAudit, health),
        providerDetails ? `Providers: ${providerDetails}` : "",
        extList.length > 0
          ? `External APIs: ${extList.length} configured${extCliCount > 0 ? ` (${extCliCount} codex-cli enabled)` : ""}`
          : "",
        `Git: ${health.git?.available ? health.git.version : "Missing"}`,
        health.store?.lastSaveError
          ? `State save failing: ${health.store.lastSaveError.code || health.store.lastSaveError.message}`
          : "",
        health.store?.stateLoadError
          ? `State file could not be loaded: ${[health.store.stateLoadError.code, health.store.stateLoadError.message].filter(Boolean).join(": ")}`
          : "",
        health.appServer?.stderrTail
          ? `App-Server Stderr Tail: ${health.appServer.stderrTail}`
          : "",
        health.warnings?.length ? `Warnings: ${health.warnings.join(" | ")}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      return okResult(summary, {
        ...health,
        settings,
        safetyAudit,
        safetyPolicy,
        updateCheck,
        externalProvidersCount: extList.length,
        externalCliProvidersCount: extCliCount,
      });
    },

    async codex_ask(args) {
      const blocked = requireCollabMode();
      if (blocked) return blocked;
      const res = await taskManager.ask(args);
      const sanitized = summarizeTaskForModel(res.task);
      return okResult(
        formatTaskOutcomeText("Codex consultation", res.task, res.settled),
        { settled: res.settled, timedOut: res.timedOut, task: sanitized }
      );
    },

    async codex_dispatch(args) {
      const blocked = requireCollabMode();
      if (blocked) return blocked;
      const spawned = await taskManager.dispatch(args);
      const res = await taskManager.maybeSyncWait(spawned, args.syncWaitMs);
      return okResult(
        formatTaskOutcomeText(`Dispatched Codex ${spawned.roleLabel} task`, res.task, res.settled),
        { settled: res.settled, timedOut: res.timedOut, task: summarizeTaskForModel(res.task) }
      );
    },

    async codex_wait(args) {
      const res = await taskManager.waitForTasks(args);
      const compact = Boolean(store.getSettings().quotaSaverMode);
      const budget = compact ? COMPACT_HANDOFF_CHARS : MAX_RESULT_TEXT_CHARS;
      const sanitized = res.tasks.map((t) =>
        summarizeTaskForModel(t, { includeEvents: false })
      );
      const textCap = Math.min(600, budget);
      const lines = sanitized.map(
        (t) =>
          `- ${t.taskId} [${t.status}]${t.reusedSession ? " (shared-session)" : ""}${t.codexThreadId ? ` thread=${t.codexThreadId}` : ""}${t.lastMessage ? `\n  ${truncateText(t.lastMessage, textCap)}` : t.error ? `\n  error: ${t.error}` : ""}`
      );
      const text = `Wait (${res.mode}) ${res.settled ? "settled" : "timed out"}:\n${lines.join("\n")}`;
      return okResult(text, { ...res, tasks: sanitized });
    },

    async codex_resume(args) {
      const blocked = requireCollabMode();
      if (blocked) return blocked;
      const spawned = await taskManager.resume(args);
      const res = await taskManager.maybeSyncWait(spawned, args.syncWaitMs);
      return okResult(
        formatTaskOutcomeText(`Resumed Codex thread ${spawned.parentThreadId} as`, res.task, res.settled),
        { settled: res.settled, timedOut: res.timedOut, task: summarizeTaskForModel(res.task) }
      );
    },

    async codex_fork(args) {
      const blocked = requireCollabMode();
      if (blocked) return blocked;
      const spawned = await taskManager.fork(args);
      const res = await taskManager.maybeSyncWait(spawned, args.syncWaitMs);
      return okResult(
        formatTaskOutcomeText(`Forked Codex thread ${spawned.parentThreadId} into`, res.task, res.settled),
        { settled: res.settled, timedOut: res.timedOut, task: summarizeTaskForModel(res.task) }
      );
    },

    async codex_review(args) {
      const blocked = requireCollabMode();
      if (blocked) return blocked;
      const spawned = await taskManager.review(args);
      const res = await taskManager.maybeSyncWait(spawned, args.syncWaitMs);
      return okResult(
        formatTaskOutcomeText(`Codex cross-model review (${spawned.roleLabel})`, res.task, res.settled),
        { settled: res.settled, timedOut: res.timedOut, task: summarizeTaskForModel(res.task) }
      );
    },

    async codex_rework(args) {
      const blocked = requireCollabMode();
      if (blocked) return blocked;
      const spawned = await taskManager.rework(args);
      const res = await taskManager.maybeSyncWait(spawned, args.syncWaitMs);
      return okResult(
        formatTaskOutcomeText(`Dispatched Codex rework round #${spawned.reworkRound}`, res.task, res.settled),
        {
          settled: res.settled,
          timedOut: res.timedOut,
          task: summarizeTaskForModel(res.task, {
            includeReworkHistory: true,
            resolvedReworkHistory: resolveReworkHistory(res.task),
          }),
        }
      );
    },

    async codex_status(args) {
      const task = store.getTask(String(args.taskId || ""));
      if (!task) return errResult(`Task not found: ${args.taskId}`);
      const includeEvents = args.includeEvents !== false;
      const includeDiff = Boolean(args.includeDiff);
      const diffSource = args.diffSource === "snapshot" ? "snapshot" : "live";
      const diff = includeDiff ? await taskManager.getTaskDiff(task.taskId, 32 * 1024, { diffSource }) : null;
      const sanitized = summarizeTaskForModel(task, {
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
        sanitized.threadDecision && sanitized.threadDecision.explanation
          ? `Thread Selection: ${sanitized.threadDecision.reused ? (sanitized.threadDecision.resumeSucceeded === false ? "resume_failed" : "reused") : "new_thread"} (${sanitized.threadDecision.explanation})`
          : "",
        sanitized.serviceTier ? `Service Tier: ${sanitized.serviceTier}${sanitized.serviceTierDegraded ? " (degraded)" : ""}` : "",
        sanitized.serviceTierWarning ? `[Service Tier Warning] ${sanitized.serviceTierWarning}` : "",
        sanitized.reviewCoverage && !sanitized.reviewCoverage.complete && sanitized.reviewCoverage.warning
          ? `[Review Coverage Warning] ${sanitized.reviewCoverage.warning}`
          : "",
        sanitized.reworkRound > 0 ? `Rework Round: #${sanitized.reworkRound} (root=${sanitized.reworkRootTaskId || sanitized.parentTaskId || ""})` : "",
        Array.isArray(touched) && touched.length > 0 ? `Delta files: ${touched.join(", ")}` : "",
        diff
          ? `Diff source: ${diff.sourceLabel || diff.source || diffSource}${diff.capturedAt ? ` (captured ${diff.capturedAt})` : diff.readAt ? ` (read ${diff.readAt})` : ""}${diff.available === false ? ` — unavailable: ${diff.reason || diff.reasonCode || "unknown"}` : ""}`
          : "",
        sanitized.lastMessage ? `\n${sanitized.lastMessage}` : sanitized.error ? `\nError: ${sanitized.error}` : "",
        shouldShowNotable ? `\nRecent events:\n${notableEvents.join("\n")}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      return okResult(text, { task: sanitized, diff });
    },

    async codex_list_tasks(args) {
      const list = store.listTasks({ status: args.status, limit: args.limit });
      const sanitized = list.map((t) =>
        summarizeTaskForModel(t, {
          includeEvents: false,
          maxMessageChars: LIST_PREVIEW_TEXT_CHARS,
          compactReview: true,
        })
      );
      const text =
        sanitized.length === 0
          ? "No Codex tasks recorded."
          : sanitized.map((t) => `- ${t.taskId} [${t.status}] (${t.roleLabel}) ${t.title}`).join("\n");
      return okResult(text, { tasks: sanitized });
    },

    async codex_cancel(args) {
      const res = await taskManager.cancelTask(String(args.taskId || ""), args.reason);
      return okResult(
        res.cancelled ? `Cancelled task ${args.taskId}.` : `Task ${args.taskId} was already ${res.task.status}.`,
        { ...res, task: summarizeTaskForModel(res.task, { includeEvents: false }) }
      );
    },

    async codex_list_models(args) {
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
    },

    async codex_manage_threads(args) {
      const action = String(args.action || "list");
      const result = await runThreadAction(args, { forModel: true });
      if (action === "list") {
        const countApp = result.appServer?.threads?.length || 0;
        const countLocal = result.localTasks?.length || 0;
        return okResult(
          `Threads: ${countApp} app-server threads, ${countLocal} Conductor sessions.`,
          result
        );
      }
      return okResult(`Thread action "${action}" completed.`, result);
    },

    async codex_set_model(args) {
      const errMsg = validateCliDefaultModel(args.model);
      if (errMsg) return errResult(errMsg);
      const modelPatch = { ...args };
      if (Object.prototype.hasOwnProperty.call(args, "model")) {
        modelPatch.preferredModelExternal = Boolean(
          args.model && externalProviders?.inspectExternalModel?.(args.model)
        );
      }
      if (Object.prototype.hasOwnProperty.call(args, "fastModel")) {
        modelPatch.fastModelExternal = Boolean(
          args.fastModel && externalProviders?.inspectExternalModel?.(args.fastModel)
        );
      }
      const settings = store.setModelSettings(modelPatch);
      return okResult(
        `Model settings updated: default=${settings.preferredModel || "auto"}, fastAsk=${settings.fastModel || "auto"}, effort=${settings.preferredReasoningEffort || "auto"}, serviceTier=${settings.preferredServiceTier || "auto"}, quotaSaver=${settings.quotaSaverMode}, autoShareSession=${settings.autoShareSession}`,
        { settings }
      );
    },

    async codex_sync_context(args) {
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
    },

    async codex_set_provider(args) {
      const settings = store.setPreferredProvider(args.provider);
      await appServerClient.reset();
      const health = await getHealth(true);
      const label = settings.preferredProvider || "auto (Codex CLI settings)";
      return okResult(`Preferred Codex provider set to: ${label}`, {
        settings,
        providers: health.auth?.customProvider?.providers || [],
      });
    },

    async codex_set_collab_mode(args) {
      const settings = store.setCollaborationEnabled(Boolean(args.enabled));
      return okResult(
        settings.collaborationEnabled
          ? "Collaboration Mode is now ON (Antigravity × Codex dual-agent collaboration)."
          : "Collaboration Mode is now OFF (Antigravity Solo mode).",
        { settings }
      );
    },

    async codex_open_status(args) {
      const snap = await buildUiSnapshot(args.taskId ? String(args.taskId) : "");
      return okResult(
        `Opened Codex Status sidebar (${snap.stats.total} tasks, ${snap.stats.running} running).`,
        snap
      );
    },

    async codex_open_console(args) {
      const snap = await buildUiSnapshot(args.taskId ? String(args.taskId) : "");
      return okResult(
        `Opened Codex Conductor monitor (${snap.stats.total} tasks, ${snap.stats.running} running).`,
        snap
      );
    },

    async codex_ui_snapshot(args) {
      const snap = await buildUiSnapshot(args.taskId ? String(args.taskId) : "", {
        diffSource: args.diffSource === "snapshot" ? "snapshot" : "live",
      });
      return okResult("snapshot", snap);
    },

    async codex_ui_cancel_task(args) {
      await taskManager.cancelTask(String(args.taskId || ""), "Cancelled from Codex Conductor console");
      const snap = await buildUiSnapshot(String(args.taskId || ""));
      return okResult("cancelled", snap);
    },

    async codex_ui_clear_finished() {
      const removed = store.clearFinished();
      const snap = await buildUiSnapshot("");
      return okResult(`cleared ${removed}`, snap);
    },

    async codex_ui_set_provider(args) {
      store.setPreferredProvider(args.provider);
      await appServerClient.reset();
      await getHealth(true);
      const snap = await buildUiSnapshot("");
      return okResult("provider_updated", snap);
    },

    async codex_ui_set_collab_mode(args) {
      store.setCollaborationEnabled(Boolean(args.enabled));
      const snap = await buildUiSnapshot("");
      return okResult("collab_mode_updated", snap);
    },

    async codex_ui_update_settings(args) {
      const errMsg = validateCliDefaultModel(args.preferredModel);
      if (errMsg) return errResult(errMsg);
      const settingsPatch = { ...args };
      if (Object.prototype.hasOwnProperty.call(args, "preferredModel")) {
        settingsPatch.preferredModelExternal = Boolean(
          args.preferredModel && externalProviders?.inspectExternalModel?.(args.preferredModel)
        );
      }
      if (Object.prototype.hasOwnProperty.call(args, "fastModel")) {
        settingsPatch.fastModelExternal = Boolean(
          args.fastModel && externalProviders?.inspectExternalModel?.(args.fastModel)
        );
      }
      store.updateSettings(settingsPatch);
      if (Object.prototype.hasOwnProperty.call(settingsPatch, "updateCheckIntervalHours")) {
        updateChecker.rescheduleAutoRefresh?.();
      }
      const snap = await buildUiSnapshot("");
      return okResult("settings_updated", snap);
    },

    async codex_ui_check_updates(args) {
      await updateChecker.check({ force: args.force !== false });
      const snap = await buildUiSnapshot("");
      return okResult("update_checked", snap);
    },

    async codex_ui_clear_telemetry() {
      telemetry.clear();
      const snap = await buildUiSnapshot("");
      return okResult("telemetry_cleared", snap);
    },

    async codex_ui_quota(args) {
      const quota = await appServerClient.readRateLimits({ forceRefresh: Boolean(args.refresh) });
      return okResult("quota", { quota });
    },

    async codex_ui_models(args) {
      const merged = await buildMergedModels(Boolean(args.refresh));
      return okResult("models", merged);
    },

    async codex_ui_providers(args) {
      const action = String(args.action || "list");
      let actionResult = null;
      if (action === "upsert") {
        actionResult = externalProviders.upsert(args);
      } else if (action === "enable" || action === "disable") {
        actionResult = externalProviders.setEnabled(args.id, action === "enable");
      } else if (action === "set_codex_cli") {
        if (typeof args.allowCodexCli !== "boolean") {
          return errResult("Invalid argument 'allowCodexCli': boolean is required when action='set_codex_cli'.");
        }
        actionResult = externalProviders.setCodexCliEnabled(args.id, args.allowCodexCli);
      } else if (action === "remove") {
        const removedId = String(args.id || "").trim().toLowerCase();
        const removed = externalProviders.remove(removedId);
        if (removed && removedId) {
          const cur = store.getSettings();
          const prefix = `${removedId}/`;
          /** @type {Record<string, any>} */
          const clearPatch = {};
          if (cur.preferredModel && String(cur.preferredModel).toLowerCase().startsWith(prefix)) {
            clearPatch.model = "";
            clearPatch.preferredModelExternal = false;
          }
          if (cur.fastModel && String(cur.fastModel).toLowerCase().startsWith(prefix)) {
            clearPatch.fastModel = "";
            clearPatch.fastModelExternal = false;
          }
          if (Object.keys(clearPatch).length > 0) {
            store.setModelSettings(clearPatch);
          }
        }
        actionResult = { removed };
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
        presets: providerPresets,
      });
    },

    async codex_ui_threads(args) {
      const action = String(args.action || "list");
      const actionResult = await runThreadAction(args);
      const state = action === "list" ? actionResult : await buildThreadsState(args);
      return okResult("threads", { action, actionResult, ...state });
    },

    async codex_ui_set_model(args) {
      const errMsg = validateCliDefaultModel(args.model);
      if (errMsg) return errResult(errMsg);
      const modelPatch = { ...args };
      if (Object.prototype.hasOwnProperty.call(args, "model")) {
        modelPatch.preferredModelExternal = Boolean(
          args.model && externalProviders?.inspectExternalModel?.(args.model)
        );
      }
      if (Object.prototype.hasOwnProperty.call(args, "fastModel")) {
        modelPatch.fastModelExternal = Boolean(
          args.fastModel && externalProviders?.inspectExternalModel?.(args.fastModel)
        );
      }
      store.setModelSettings(modelPatch);
      const snap = await buildUiSnapshot("");
      return okResult("model_updated", snap);
    },

    async codex_ui_rework(args) {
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
    },

    async codex_ui_session(args) {
      const action = String(args.action || "list");
      const key = args.key || args.cwd || process.cwd();
      if (action === "update") {
        sharedSessions.upsertBrief(key, args);
      } else if (action === "clear") {
        sharedSessions.clearSession(key);
      }
      const snap = await buildUiSnapshot("");
      return okResult("session_updated", snap);
    },

    async codex_ui_dsh_setup(args) {
      if (typeof canInvokeUiMutation === "function" && !canInvokeUiMutation()) {
        return errResult(
          "codex_ui_dsh_setup is an app-only UI tool restricted to MCP Apps UI clients (io.modelcontextprotocol/ui)."
        );
      }
      if (!dshSetup) {
        return errResult("DSH setup manager is unavailable in this server instance.");
      }
      const action = String(args.action || "inspect");
      try {
        if (action === "inspect") {
          const status = await dshSetup.inspect({
            launchMode: args.launchMode,
            envKeys: args.envKeys,
          });
          return okResult("dsh_setup", { action: "inspect", ok: true, status });
        }
        if (action === "install") {
          if (!Array.isArray(args.profiles) || args.profiles.length === 0) {
            return errResult("Invalid argument 'profiles': at least one DSH profile name is required for install.");
          }
          const result = await dshSetup.install({
            profiles: args.profiles,
            launchMode: args.launchMode,
            envKeys: args.envKeys,
            enableCollabMode: Boolean(args.enableCollabMode),
            skipPluginInstall: Boolean(args.skipPluginInstall),
          });
          return okResult("dsh_setup", { action: "install", ...result });
        }
        if (action === "uninstall") {
          if (!Array.isArray(args.profiles) || args.profiles.length === 0) {
            return errResult("Invalid argument 'profiles': at least one DSH profile name is required for uninstall.");
          }
          const result = await dshSetup.uninstall({
            profiles: args.profiles,
          });
          return okResult("dsh_setup", { action: "uninstall", ...result });
        }
        return errResult(`Unsupported DSH setup action: ${action}`);
      } catch (err) {
        return errResult(err && /** @type {any} */ (err).message ? /** @type {any} */ (err).message : String(err));
      }
    },
  };

  async function handleToolCall(name, args) {
    if (!Object.prototype.hasOwnProperty.call(handlers, name)) {
      return null;
    }
    return handlers[name](args);
  }

  return {
    handlers,
    handleToolCall,
    runThreadAction,
  };
}

module.exports = {
  okResult,
  errResult,
  createToolHandlers,
};
