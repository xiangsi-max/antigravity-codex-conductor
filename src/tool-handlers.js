// @ts-check
"use strict";

const {
  buildTaskTranscript, selectTasksForExport, formatTranscriptMarkdown, formatTranscriptJson,
  saveExportFile, redactTranscriptText,
} = require("./transcript-export");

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

function errResult(message, structuredContent) {
  const result = {
    isError: true,
    content: [{ type: "text", text: `Error: ${message}` }],
  };
  if (structuredContent !== undefined) result.structuredContent = structuredContent;
  return result;
}

const MAX_TRANSCRIPT_EXPORT_BYTES = 512 * 1024;
const MAX_TRANSCRIPT_SAVE_BYTES = 16 * 1024 * 1024;
const TRUNCATION_SUFFIX = "\n...[truncated]";

function inspectStructuredBytes(action, transcript, truncated) {
  try {
    return Buffer.byteLength(JSON.stringify({ action, transcript, truncated }));
  } catch {
    return Infinity;
  }
}

function clipUtf8Safe(text, maxChars) {
  if (text.length <= maxChars) return text;
  let end = Math.max(0, maxChars);
  if (end > 0) {
    const code = text.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  }
  return text.slice(0, end);
}

function compactReviewResult(review, totalFindings) {
  const compact = { verdict: null, summary: null, findingsTruncated: true };
  if (typeof review?.verdict === "string") compact.verdict = clipUtf8Safe(review.verdict, 1000);
  if (typeof review?.summary === "string") compact.summary = clipUtf8Safe(review.summary, 4000);
  const total = totalFindings ?? (Number.isFinite(review?.totalFindings) ? review.totalFindings : null);
  if (total != null) compact.totalFindings = total;
  return compact;
}

function minimalInspectTranscript(transcript, identity = null) {
  const short = (value, max = 200) => typeof value === "string" ? clipUtf8Safe(value, max) : null;
  const pick = (key) => identity && Object.prototype.hasOwnProperty.call(identity, key)
    ? identity[key] : transcript?.[key];
  const full = key => {
    const value = pick(key);
    return typeof value === "string" ? value : null;
  };
  const invocation = transcript?.invocation && typeof transcript.invocation === "object" ? transcript.invocation : {};
  return {
    taskId: short(pick("taskId"), 200) || "",
    title: full("title") || "",
    status: short(pick("status"), 100) || "unknown",
    phase: short(pick("phase"), 100),
    sourceTool: short(pick("sourceTool"), 100) || "unknown",
    hasFullInvocation: Boolean(transcript?.hasFullInvocation),
    legacyFallback: Boolean(transcript?.legacyFallback),
    codexThreadId: short(pick("codexThreadId"), 200),
    parentTaskId: short(pick("parentTaskId"), 200),
    createdAt: short(pick("createdAt"), 100),
    startedAt: short(pick("startedAt"), 100),
    completedAt: short(pick("completedAt"), 100),
    durationMs: typeof pick("durationMs") === "number" ? pick("durationMs") : null,
    role: short(pick("role"), 100),
    model: short(pick("model"), 200),
    provider: full("provider"),
    sandbox: short(pick("sandbox"), 100),
    reasoningEffort: short(pick("reasoningEffort"), 100),
    cwd: full("cwd"),
    sessionKey: short(pick("sessionKey"), 200),
    invocation: {
      sourceTool: short(invocation.sourceTool, 100) || short(pick("sourceTool"), 100) || "unknown",
      rawPrompt: "",
      rawPromptTruncated: Boolean(invocation.rawPromptTruncated || invocation.rawPrompt),
      assembledPrompt: null,
      assembledPromptOmitted: Boolean(invocation.assembledPromptOmitted || invocation.assembledPrompt),
      assembledPromptTruncated: Boolean(invocation.assembledPromptTruncated),
      files: [],
      legacyFallback: Boolean(invocation.legacyFallback ?? transcript?.legacyFallback),
    },
    output: { lastMessage: "", error: full("outputError"), reviewResult: null },
    events: [],
    eventsTruncated: true,
  };
}

function fitMinimalInspectTranscript(action, transcript, pristine, maxBytes, truncated) {
  const candidate = minimalInspectTranscript(transcript, pristine);
  if (inspectStructuredBytes(action, candidate, truncated) <= maxBytes) return candidate;
  const fields = [
    { holder: candidate, key: "title" },
    { holder: candidate, key: "cwd" },
    { holder: candidate, key: "provider" },
    { holder: candidate.output, key: "error" },
  ].map(field => ({ ...field, original: field.holder[field.key] }));
  const maxLen = fields.reduce((max, field) =>
    Math.max(max, typeof field.original === "string" ? field.original.length : 0), 0);
  const applyCap = cap => {
    for (const field of fields) {
      field.holder[field.key] = typeof field.original === "string"
        ? clipUtf8Safe(field.original, cap) : field.original;
    }
  };
  applyCap(0);
  if (inspectStructuredBytes(action, candidate, truncated) <= maxBytes) {
    let low = 0;
    let high = maxLen;
    let best = 0;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      applyCap(mid);
      if (inspectStructuredBytes(action, candidate, truncated) <= maxBytes) {
        best = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    applyCap(best);
  }
  return candidate;
}

function fitInspectTranscript(action, transcript, maxBytes = MAX_TRANSCRIPT_EXPORT_BYTES) {
  let truncated = false;
  const bytes = () => inspectStructuredBytes(action, transcript, truncated);
  if (bytes() <= maxBytes) return { transcript, truncated };
  truncated = true;
  const pristine = transcript && typeof transcript === "object" ? {
    taskId: transcript.taskId,
    title: transcript.title,
    sourceTool: transcript.sourceTool,
    status: transcript.status,
    phase: transcript.phase,
    role: transcript.role,
    model: transcript.model,
    provider: transcript.provider,
    sandbox: transcript.sandbox,
    reasoningEffort: transcript.reasoningEffort,
    cwd: transcript.cwd,
    sessionKey: transcript.sessionKey,
    codexThreadId: transcript.codexThreadId,
    parentTaskId: transcript.parentTaskId,
    createdAt: transcript.createdAt,
    startedAt: transcript.startedAt,
    completedAt: transcript.completedAt,
    durationMs: transcript.durationMs,
    outputError: typeof transcript.output?.error === "string" ? transcript.output.error : null,
  } : null;

  if (Array.isArray(transcript.events) && transcript.events.length > 0) {
    transcript.events = [];
    transcript.eventsTruncated = true;
  }
  if (bytes() <= maxBytes) return { transcript, truncated };

  const review = transcript.output?.reviewResult;
  if (transcript.output && review != null) {
    if (Array.isArray(review)) {
      transcript.output.reviewResult = compactReviewResult({}, review.length);
    } else if (typeof review === "object") {
      let totalFindings = Number.isFinite(review.totalFindings) ? review.totalFindings : null;
      if (Array.isArray(review.findings) && review.findings.length > 0) {
        totalFindings = review.findings.length;
        review.findings = [];
        review.findingsTruncated = true;
        review.totalFindings = totalFindings;
      }
      if (bytes() > maxBytes) transcript.output.reviewResult = compactReviewResult(review, totalFindings);
    } else if (typeof review === "string" && review.length > 0) {
      transcript.output.reviewResult = clipUtf8Safe(review, 4000);
    }
  }
  if (bytes() <= maxBytes) return { transcript, truncated };

  if (transcript.invocation && typeof transcript.invocation === "object") {
    if (transcript.invocation.args !== undefined) delete transcript.invocation.args;
    if (transcript.invocation.assembledPrompt) {
      transcript.invocation.assembledPrompt = null;
      transcript.invocation.assembledPromptOmitted = true;
      transcript.invocation.assembledPromptTruncated = true;
    }
  }
  if (bytes() <= maxBytes) return { transcript, truncated };

  // Cap every remaining string via a single monotonic binary search so shrinking
  // converges quickly without an arbitrary iteration limit.
  const targets = [];
  const seen = new WeakSet();
  const stack = [];
  if (transcript && typeof transcript === "object") seen.add(transcript);
  for (const [key, value] of Object.entries(transcript)) stack.push({ holder: transcript, key, value });
  while (stack.length > 0) {
    const { holder, key, value } = stack.pop();
    if (holder === transcript && key === "taskId") continue;
    if (typeof value === "string") {
      const flags = [];
      if (transcript.invocation && holder === transcript.invocation) {
        if (key === "rawPrompt") flags.push({ obj: transcript.invocation, key: "rawPromptTruncated" });
        else if (key === "assembledPrompt") flags.push({ obj: transcript.invocation, key: "assembledPromptTruncated" });
      }
      targets.push({ get: () => holder[key], set: next => { holder[key] = next; }, flags });
      continue;
    }
    if (!value || typeof value !== "object" || seen.has(value)) continue;
    seen.add(value);
    for (const [childKey, childValue] of Object.entries(value)) {
      stack.push({ holder: value, key: childKey, value: childValue });
    }
  }
  const snapshot = targets.map(target => ({
    target,
    original: target.get(),
    flags: target.flags.map(flag => ({ ...flag, original: Boolean(flag.obj[flag.key]) })),
  }));
  const maxLen = snapshot.reduce((max, entry) =>
    Math.max(max, typeof entry.original === "string" ? entry.original.length : 0), 0);
  if (maxLen > 0) {
    const applyCap = cap => {
      for (const entry of snapshot) {
        const { target, original, flags } = entry;
        for (const flag of flags) flag.obj[flag.key] = flag.original;
        if (typeof original !== "string" || original.length <= cap + TRUNCATION_SUFFIX.length) {
          target.set(original);
          continue;
        }
        target.set(cap > 0 ? clipUtf8Safe(original, cap) + TRUNCATION_SUFFIX : "");
        for (const flag of flags) flag.obj[flag.key] = true;
      }
    };
    applyCap(0);
    if (bytes() <= maxBytes) {
      let low = 0;
      let high = maxLen;
      let best = 0;
      while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        applyCap(mid);
        if (bytes() <= maxBytes) {
          best = mid;
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }
      applyCap(best);
    }
  }
  if (bytes() <= maxBytes) return { transcript, truncated };

  // Absolute postcondition: strip non-essential payloads until the budget holds.
  if (transcript.invocation && Array.isArray(transcript.invocation.files) && transcript.invocation.files.length) {
    transcript.invocation.files = [];
  }
  if (bytes() > maxBytes && transcript.output && transcript.output.reviewResult != null) {
    transcript.output.reviewResult = null;
  }
  if (bytes() > maxBytes && transcript.invocation && typeof transcript.invocation === "object") {
    if (transcript.invocation.args !== undefined) delete transcript.invocation.args;
    transcript.invocation = {
      sourceTool: typeof transcript.invocation.sourceTool === "string"
        ? clipUtf8Safe(transcript.invocation.sourceTool, 100) : "unknown",
      rawPrompt: typeof transcript.invocation.rawPrompt === "string" ? transcript.invocation.rawPrompt : "",
      rawPromptTruncated: Boolean(transcript.invocation.rawPromptTruncated),
      assembledPrompt: null,
      assembledPromptOmitted: Boolean(transcript.invocation.assembledPromptOmitted || transcript.invocation.assembledPrompt),
      assembledPromptTruncated: Boolean(transcript.invocation.assembledPromptTruncated),
      files: [],
      legacyFallback: Boolean(transcript.invocation.legacyFallback ?? transcript.legacyFallback),
    };
  }
  if (bytes() > maxBytes && transcript.output && typeof transcript.output === "object") {
    transcript.output = {
      lastMessage: typeof transcript.output.lastMessage === "string" ? transcript.output.lastMessage : "",
      error: typeof transcript.output.error === "string" ? transcript.output.error : null,
      reviewResult: null,
    };
  }
  if (bytes() > maxBytes && transcript.invocation && transcript.invocation.rawPrompt) {
    transcript.invocation.rawPrompt = "";
    transcript.invocation.rawPromptTruncated = true;
  }
  if (bytes() > maxBytes && transcript.output && transcript.output.lastMessage) {
    transcript.output.lastMessage = "";
  }
  if (bytes() > maxBytes && transcript.output && transcript.output.error) {
    transcript.output.error = null;
  }
  if (bytes() > maxBytes && Array.isArray(transcript.events) && transcript.events.length) {
    transcript.events = [];
    transcript.eventsTruncated = true;
  }
  if (bytes() > maxBytes) {
    transcript = fitMinimalInspectTranscript(action, transcript, pristine, maxBytes, truncated);
  }
  if (bytes() > maxBytes) {
    transcript = { taskId: "", status: "unknown", sourceTool: "unknown", invocation: {}, output: {}, events: [], eventsTruncated: true };
  }
  if (bytes() > maxBytes) {
    transcript = {};
  }

  return { transcript, truncated };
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
      const spawned = await taskManager.rework({ ...args, sourceTool: "codex_rework" });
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
      const snap = await buildUiSnapshot(args.taskId || "", { diffSource: args.diffSource });
      return okResult(
        `Opened Codex Status sidebar (${snap.stats.total} tasks, ${snap.stats.running} running).`,
        snap
      );
    },

    async codex_open_console(args) {
      const snap = await buildUiSnapshot(args.taskId || "", { diffSource: args.diffSource });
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
      store.updateSettings({ preferredProvider: args.provider ?? null }, { expectedSettingsVersion: args.expectedSettingsVersion });
      await appServerClient.reset();
      await getHealth(true);
      const snap = await buildUiSnapshot("");
      return okResult("provider_updated", snap);
    },

    async codex_ui_set_collab_mode(args) {
      store.updateSettings({ collaborationEnabled: Boolean(args.enabled) }, { expectedSettingsVersion: args.expectedSettingsVersion });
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

    async codex_ui_export_transcript(args) {
      const { action, taskId, taskIds, sourceTool, query, limit, format = "markdown" } = args;
      if (action === "save" && !canInvokeUiMutation?.()) {
        return errResult("Saving transcripts requires an MCP Apps UI client.");
      }
      if (typeof taskId === "string" && taskId.length > 256) return errResult("Task ID must be at most 256 characters.");
      if (action === "inspect") {
        if (!taskId) return errResult("taskId is required for inspect.");
        const task = store.getTask(taskId);
        if (!task?.taskId) return errResult("Task not found.");
        const transcript = buildTaskTranscript(task, store, args);
        const fitted = fitInspectTranscript(action, transcript);
        return okResult("Transcript for " + fitted.transcript.taskId, {
          action, transcript: fitted.transcript, truncated: fitted.truncated,
        });
      }
      if (taskIds && (!taskIds.length || taskIds.length > 50 || taskIds.some(id => typeof id !== "string" || !id || id.length > 256))) {
        return errResult("Provide 1 to 50 nonempty task IDs (at most 256 characters each).");
      }
      if (taskId === "") return errResult("Provide a nonempty task ID.");
      const filters = { taskId, taskIds, sourceTool, query, limit: args.limit };
      const allTasks = store.listTasks({ limit: Infinity });
      const tasks = selectTasksForExport(allTasks, filters);
      const matchingTasks = selectTasksForExport(allTasks, filters, { ignoreLimit: true });
      const existingTaskIds = new Set(allTasks.map(task => task.taskId));
      const meta = {
        exportedAt: new Date().toISOString(),
        filters: { sourceTool: redactTranscriptText(sourceTool).slice(0, 100), query: redactTranscriptText(query).slice(0, 1024), limit: limit ?? 20 },
      };
      const requestedIds = taskId ? [taskId] : Array.isArray(taskIds) ? [...new Set(taskIds)] : [];
      const missingTaskIds = requestedIds.filter(id => !existingTaskIds.has(id));
      const render = format === "json" ? formatTranscriptJson : formatTranscriptMarkdown;
      const maxBytes = action === "save" ? MAX_TRANSCRIPT_SAVE_BYTES : MAX_TRANSCRIPT_EXPORT_BYTES;
      const transcripts = [];
      let truncated = matchingTasks.length > tasks.length;
      let saveBudgetExceeded = false;
      const measureExportBytes = items => {
        const content = render(items, meta);
        if (action === "save") return Buffer.byteLength(content);
        try {
          return Buffer.byteLength(JSON.stringify({
            action, format, count: items.length, taskIds: items.map(item => item.taskId),
            ...(missingTaskIds.length ? { missingTaskIds } : {}),
            content, truncated: Boolean(truncated), meta,
          }));
        } catch {
          return Infinity;
        }
      };
      // Keep JSON parseable and stop reading sidecars once the next task exceeds the budget.
      let bytes = action === "save" ? Buffer.byteLength(render([], meta)) : 0;
      for (const task of tasks) {
        const item = buildTaskTranscript(task, store, args);
        let nextBytes;
        if (action === "save") {
          // Save writes the raw rendered text, so the 16 MiB cap applies to content bytes.
          // A single-task render overestimates incremental size by the header; check the
          // actual batch near the limit so repeated headers never cost a task.
          nextBytes = bytes + Buffer.byteLength(render([item], meta));
          if (nextBytes > maxBytes) nextBytes = measureExportBytes([...transcripts, item]);
        } else {
          // Export embeds content as a JSON string in structuredContent; quotes, newlines
          // and NUL bytes expand when escaped, so measure the serialized envelope directly.
          nextBytes = measureExportBytes([...transcripts, item]);
          if (nextBytes > maxBytes && item.events.length) {
            item.events = [];
            item.eventsTruncated = true;
            truncated = true;
            nextBytes = measureExportBytes([...transcripts, item]);
          }
        }
        bytes = nextBytes;
        if (bytes > maxBytes) {
          truncated = true;
          if (action === "save") saveBudgetExceeded = true;
          break;
        }
        transcripts.push(item);
      }
      if (saveBudgetExceeded) {
        return errResult(
          `Export exceeds ${MAX_TRANSCRIPT_SAVE_BYTES / (1024 * 1024)} MiB. Select fewer tasks or omit events.`,
          {
            code: "EXPORT_TOO_LARGE",
            action: "save",
            format,
            maxBytes: MAX_TRANSCRIPT_SAVE_BYTES,
            includeEvents: args.includeEvents !== false,
            ...(missingTaskIds.length ? { missingTaskIds } : {}),
          }
        );
      }
      if (action === "save" && transcripts.length === 0) {
        return errResult(missingTaskIds.length
          ? "No matching tasks to save. Missing task IDs: " + missingTaskIds.join(", ") + "."
          : "No matching tasks to save.");
      }
      const content = render(transcripts, meta);
      const summary = {
        action, format, count: transcripts.length, taskIds: transcripts.map(t => t.taskId),
        ...(missingTaskIds.length ? { missingTaskIds } : {}),
        ...(truncated ? { truncated: true } : {}),
      };
      if (action === "save") {
        const saved = saveExportFile(store.dataDir, { format, content, filenameHint: taskId });
        return okResult("Saved transcript to " + saved.filePath, { ...summary, ...saved });
      }
      return okResult("Exported tasks: " + summary.count, { ...summary, content, truncated, meta });
    },

    async codex_ui_rework(args) {
      const blocked = requireCollabMode();
      if (blocked) return blocked;
      const spawned = await taskManager.rework({ ...args, sourceTool: "codex_ui_rework" });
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
  fitInspectTranscript,
};
