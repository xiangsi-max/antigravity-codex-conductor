// @ts-check
"use strict";

const { inferSourceTool, redactTranscriptText, safeSlice } = require("./transcript-export");

const { truncateText } = require("./event-parser");
const { resolveRoleOptions } = require("./roles");

const MAX_RESULT_TEXT_CHARS = 24000;
const COMPACT_HANDOFF_CHARS = 4000;
const LIST_PREVIEW_TEXT_CHARS = 600;

/**
 * Inspect whether a user-overridden executable path matches a well-known standard Codex install directory.
 * Informational only — never upgrades `officialCliOnly` or `provenanceVerified` without signature verification.
 * @param {string} executablePath
 * @returns {"known-codex-install-dir" | "custom-path"}
 */
function classifyOverrideExecutablePath(executablePath) {
  const norm = String(executablePath || "").replace(/\\/g, "/").toLowerCase();
  if (
    norm.includes("/windowsapps/openai.codex_") ||
    norm.includes("/.codex/.sandbox-bin/")
  ) {
    return "known-codex-install-dir";
  }
  return "custom-path";
}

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
  const overridePathKind = isCustomOverride
    ? classifyOverrideExecutablePath(health?.binary?.executable || "")
    : null;
  return {
    officialCliOnly,
    officialCliProtocolOnly: true,
    binarySource,
    customOverride: isCustomOverride,
    overridePathKind,
    binaryProvenance: isCustomOverride
      ? "custom-override"
      : (binaryOk && versionVerified ? "discovered-unverified" : "missing"),
    provenanceVerified: false,
    shellFallback,
    note: isCustomOverride
      ? (overridePathKind === "known-codex-install-dir"
          ? `Explicit binary path override (${binarySource}) points to a standard Codex install directory; strictly official CLI flags are used (officialCliProtocolOnly=true), while officialCliOnly=false reflects the explicit override and unverified OS signature.`
          : `Custom binary override (${binarySource}) is active; strictly official CLI flags are used (officialCliProtocolOnly=true) without scraping cookies or browser sessions, though binary provenance is user-supplied.`)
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
    `Official Protocol Safety: officialCliOnly=${Boolean(a.officialCliOnly)}, provenance=${a.binaryProvenance || "missing"}, provenanceVerified=${Boolean(a.provenanceVerified)}, shellFallback=${Boolean(a.shellFallback)}, protocolOnly=${a.officialCliProtocolOnly !== false}`,
    "Policy (declared, not measured): noCookieOrSessionAccess, noCredentialExfiltration, localOnlyStorage",
  ];
  if (a.customOverride) {
    const hint = a.overridePathKind === "known-codex-install-dir"
      ? "standard Codex install path, explicit override"
      : "user-supplied path";
    lines.push(`Binary override: ACTIVE (source=${a.binarySource || "custom"}, ${hint}; official CLI flags only)`);
  }
  if (a.shellFallback || health?.binary?.needsShellFallback) {
    const bin = health?.binary?.executable || health?.binary?.spawnCommand || "unknown";
    const reason = health?.binary?.source || "cmd-shim";
    lines.push(`Shell fallback: ACTIVE (binary=${bin}, reason=${reason})`);
  }
  return lines;
}

/**
 * Compact large structured review objects when Quota-Saver mode is active.
 * @param {any} reviewResult
 * @param {boolean} [compact]
 */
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
 * Summarize a task cleanly without overflowing CallToolResult size limits.
 * @param {Record<string, any>} task
 * @param {{ includeEvents?: boolean, compactEvents?: boolean, includeReworkHistory?: boolean, resolvedReworkHistory?: any[], maxMessageChars?: number, compactReview?: boolean }} [opts]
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
  let roleLabel = task.roleLabel;
  if (
    task.kind === "external_ask" &&
    typeof roleLabel === "string" &&
    roleLabel.startsWith("undefined (")
  ) {
    const resolvedLabel = resolveRoleOptions(task.role || "second_opinion").roleLabel;
    roleLabel = `${resolvedLabel}${roleLabel.slice("undefined".length)}`;
  }
  const out = {
    taskId: task.taskId,
    sourceTool: inferSourceTool(task),
    invocationFiles: Array.isArray(task.invocationFiles) ? task.invocationFiles.slice(0, 12) : [],
    promptSummary: task.promptSummary ? safeSlice(redactTranscriptText(task.promptSummary), 300) : "",
    hasInvocationTranscript: Boolean(task.hasInvocationTranscript),
    kind: task.kind,
    role: task.role,
    roleLabel,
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
    briefShared: Boolean(task.briefShared),
    reusedSession: Boolean(task.reusedSession),
    threadDecision: task.threadDecision || null,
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
    diffSnapshotMeta: task.diffSnapshotMeta || null,
    commandsRunCount: task.commandsRunCount || 0,
    eventsCount: task.eventsCount || 0,
    lastMessage: truncateText(task.lastMessage || "", maxMsg),
    reviewCoverage: task.reviewCoverage || null,
    reviewAcceptance: task.reviewAcceptance || null,
    reviewResult: compactReviewSummary(task.reviewResult, opts.compactReview),
    error: task.error ? truncateText(task.error, 4000) : null,
  };
  if (opts.includeEvents) {
    const rawEvents = Array.isArray(task.recentEvents) ? task.recentEvents : [];
    if (opts.compactEvents) {
      out.recentEvents = rawEvents.slice(-10).map((evt) => {
        if (!evt || typeof evt !== "object") return evt;
        const slim = { ...evt };
        if (typeof slim.text === "string" && slim.text.length > 240) {
          slim.text = truncateText(slim.text, 240);
        }
        if (typeof slim.command === "string" && slim.command.length > 240) {
          slim.command = truncateText(slim.command, 240);
        }
        return slim;
      });
    } else {
      out.recentEvents = rawEvents.slice(-40);
    }
  }
  return out;
}

/**
 * Create UI snapshot, model aggregation, thread state, and outcome formatting helpers
 * decoupled from MCP JSON-RPC transport and tool dispatch.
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
 *   getHealth: (force?: boolean) => Promise<any>,
 *   providerPresets: Record<string, any>,
 * }} deps
 */
function createSnapshotHelpers(deps) {
  const {
    version,
    store,
    telemetry,
    sharedSessions,
    externalProviders,
    appServerClient,
    taskManager,
    updateChecker,
    getHealth,
    providerPresets,
  } = deps;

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

  async function buildUiSnapshot(selectedId, optsSnap = {}) {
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
    const diffSource = optsSnap && optsSnap.diffSource === "snapshot" ? "snapshot" : "live";
    let selectedDiff = null;
    if (selectedRaw) {
      try {
        selectedDiff = await taskManager.getTaskDiff(selectedRaw.taskId, 16 * 1024, { diffSource });
      } catch {
        selectedDiff = null;
      }
    }
    // Diff inspection can yield to a settings write. Capture the revision and
    // the displayed values together after that work finishes.
    const health = await getHealth(false);
    const settings = store.getSettings();
    return {
      version,
      updateCheck: updateChecker.getCachedState(),
      health,
      safetyAudit: buildSafetyAudit(health),
      safetyPolicy: buildSafetyPolicy(),
      settings,
      telemetry: telemetry.summarize({ days: 7 }),
      sessions: sharedSessions.listSessions(),
      externalProviders: externalProviders.listSanitized(),
      providerPresets,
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

  async function buildThreadsState(args = {}, opts = {}) {
    const appRes = await appServerClient.listThreads({
      limit: args.limit || 30,
      archived: Boolean(args.archived),
    });
    const forModel = Boolean(opts && opts.forModel);
    const compact = forModel && Boolean(store.getSettings().quotaSaverMode);
    const localTasks = store
      .listTasks({ limit: 50 })
      .map((t) =>
        sanitizeTaskSummary(t, {
          includeEvents: false,
          maxMessageChars: forModel ? LIST_PREVIEW_TEXT_CHARS : MAX_RESULT_TEXT_CHARS,
          compactReview: compact,
        })
      );
    return { appServer: appRes, localTasks };
  }

  function formatTaskOutcomeText(prefix, task, settled) {
    const budget = store.getSettings().quotaSaverMode ? COMPACT_HANDOFF_CHARS : MAX_RESULT_TEXT_CHARS;
    const s = sanitizeTaskSummary(task, { includeEvents: false, maxMessageChars: budget });
    const tierWarn = s.serviceTierWarning ? `\n[Service Tier Warning] ${s.serviceTierWarning}` : "";
    const tierTag = s.serviceTier ? `, tier=${s.serviceTier}` : "";
    const reworkTag = s.reworkRound > 0 ? `, rework=#${s.reworkRound}` : "";
    const td = s.threadDecision || null;
    const threadNote = td && td.explanation
      ? `Thread selection: ${td.reused ? (td.resumeSucceeded === false ? "resume failed" : "resumed") : "new thread"} (${td.explanation})`
      : "";
    if (!settled) {
      return `${prefix} ${s.taskId} [${s.status}] (phase=${s.phase}, sandbox=${s.sandbox}${s.worktree ? ", worktree=true" : ""}${tierTag}${reworkTag}${s.reusedSession ? ", sharedSession=reused" : ""}${s.codexThreadId ? `, thread=${s.codexThreadId}` : ""}). Use codex_wait or codex_status to track completion.${tierWarn}${threadNote ? `\n${threadNote}` : ""}`;
    }
    return [
      `${prefix} ${s.taskId} [${s.status}]${s.reusedSession ? " (shared-session)" : ""}${s.serviceTier ? ` [tier=${s.serviceTier}]` : ""}${s.reworkRound > 0 ? ` [rework=#${s.reworkRound}]` : ""}${s.codexThreadId ? ` thread=${s.codexThreadId}` : ""}`,
      threadNote,
      s.serviceTierWarning ? `[Service Tier Warning] ${s.serviceTierWarning}` : "",
      s.reviewCoverage && !s.reviewCoverage.complete && s.reviewCoverage.warning
        ? `[Review Coverage Warning] ${s.reviewCoverage.warning}`
        : "",
      s.lastMessage ? `\n${s.lastMessage}` : s.error ? `\nError: ${s.error}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  }

  function formatUpdateVersionLine(uc) {
    if (!uc) return `v${version}`;
    if (uc.disabled) return `v${uc.currentVersion} (update check disabled)`;
    if (uc.status === "error") {
      return uc.latestVersion
        ? `v${uc.currentVersion} (update check failed; cached latest: v${uc.latestVersion})`
        : `v${uc.currentVersion} (update check failed)`;
    }
    if (uc.updateAvailable && uc.latestVersion) {
      return `v${uc.currentVersion} -> v${uc.latestVersion} available (${uc.releaseUrl || ""})`;
    }
    if (uc.latestVersion) return `v${uc.currentVersion} (latest: v${uc.latestVersion}, up to date)`;
    return `v${uc.currentVersion} (latest: unavailable)`;
  }

  return {
    resolveReworkHistory,
    buildUiSnapshot,
    buildMergedModels,
    buildThreadsState,
    formatTaskOutcomeText,
    formatUpdateVersionLine,
  };
}

module.exports = {
  MAX_RESULT_TEXT_CHARS,
  COMPACT_HANDOFF_CHARS,
  LIST_PREVIEW_TEXT_CHARS,
  buildSafetyPolicy,
  buildSafetyAudit,
  formatSafetyLines,
  compactReviewSummary,
  sanitizeTaskSummary,
  createSnapshotHelpers,
};
