// @ts-check
"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { EventEmitter } = require("events");
const { spawn, execFile } = require("child_process");

const { resolveCodexBinary } = require("./codex-resolver");
const { STRUCTURED_REVIEW_SCHEMA, buildRolePrompt, resolveRoleOptions } = require("./roles");
const { createStreamParser, truncateText } = require("./event-parser");
const { TERMINAL_STATES } = require("./store");
const { buildSharedContextBlock, normalizeSessionKey } = require("./shared-session");
const { getGitRoot, snapshotGitWorkspace, computeGitDelta, buildScopedDiff, canonicalPath } = require("./git-audit");

const MAX_TIMELINE_EVENTS = 60;
const MAX_STRUCTURED_DIFF_BYTES = 120 * 1024;
const DEFAULT_WAIT_MS = 25000;
const MIN_WAIT_MS = 500;
const MAX_WAIT_MS = 120000;
const MAX_SYNC_WAIT_MS = 150000;
const DEFAULT_IDLE_TIMEOUT_MS = 300000;

/**
 * Run a short git command without throwing.
 * @param {string} cwd
 * @param {string[]} args
 * @param {typeof execFile} [execFileFn]
 * @param {number} [timeoutMs]
 * @returns {Promise<{ ok: boolean, stdout: string, stderr: string }>}
 */
function runGit(cwd, args, execFileFn = execFile, timeoutMs = 8000) {
  return new Promise((resolve) => {
    execFileFn(
      "git",
      args,
      { cwd, timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          resolve({
            ok: false,
            stdout: String(stdout || ""),
            stderr: String(stderr || err.message || ""),
          });
          return;
        }
        resolve({ ok: true, stdout: String(stdout || ""), stderr: String(stderr || "") });
      }
    );
  });
}

/**
 * Return a copy of `env` ensuring `NO_PROXY` / `no_proxy` bypass localhost/loopback
 * so local relays (e.g. CC Switch / 127.0.0.1) are never hijacked by HTTP_PROXY.
 * @param {Record<string, string | undefined>} [baseEnv]
 * @returns {Record<string, string | undefined>}
 */
function mergeLocalNoProxy(baseEnv = process.env) {
  const out = Object.assign({}, baseEnv);
  const existing = String(out.NO_PROXY || out.no_proxy || "").trim();
  const entries = existing
    ? existing.split(",").map((s) => s.trim()).filter(Boolean)
    : [];
  const seen = new Set(entries.map((s) => s.toLowerCase()));
  for (const host of ["127.0.0.1", "localhost", "::1"]) {
    if (!seen.has(host)) {
      seen.add(host);
      entries.push(host);
    }
  }
  const merged = entries.join(",");
  out.NO_PROXY = merged;
  out.no_proxy = merged;
  return out;
}

/**
 * Validate and append `-c model_provider="..."` when a provider override is requested.
 * @param {string[]} cliArgs
 * @param {unknown} provider
 */
function appendProviderOverride(cliArgs, provider) {
  if (!provider) return;
  const name = String(provider).trim();
  if (!name) return;
  if (!/^[A-Za-z0-9_.-]+$/.test(name)) {
    throw new Error(`Invalid provider name: ${name}`);
  }
  cliArgs.push("-c", `model_provider="${name}"`);
}

/**
 * Truncate UTF-8 text cleanly by byte budget.
 * @param {string} text
 * @param {number} maxBytes
 */
function capUtf8Bytes(text, maxBytes) {
  const buf = Buffer.from(String(text || ""), "utf8");
  if (buf.length <= maxBytes) {
    return { text: String(text || ""), truncated: false, totalBytes: buf.length };
  }
  const sliced = buf.subarray(0, maxBytes).toString("utf8");
  return {
    text: `${sliced}\n\n... [diff truncated at ${maxBytes} of ${buf.length} bytes]`,
    truncated: true,
    totalBytes: buf.length,
  };
}

/**
 * Async orchestrator managing Codex CLI worker processes, threads, reviews, and fan-in waits.
 */
class TaskManager extends EventEmitter {
  /**
   * @param {{
   *   store: import("./store").TaskStore,
   *   telemetry?: import("./telemetry").TelemetryStore | null,
   *   externalProviders?: import("./external-providers").ExternalProviderStore | null,
   *   sharedSessions?: import("./shared-session").SharedSessionStore | null,
   *   resolver?: (opts?: any) => any,
   *   spawnFn?: typeof spawn,
   *   execFileFn?: typeof execFile,
   *   now?: () => number,
   *   maxConcurrent?: number,
   *   defaultIdleTimeoutMs?: number,
   * }} opts
   */
  constructor(opts) {
    super();
    this.store = opts.store;
    this.telemetry = opts.telemetry || null;
    this.externalProviders = opts.externalProviders || null;
    this.sharedSessions = opts.sharedSessions || null;
    this.resolver = opts.resolver || resolveCodexBinary;
    this.spawnFn = opts.spawnFn || spawn;
    this.execFileFn = opts.execFileFn || execFile;
    this.now = opts.now || Date.now;
    this.maxConcurrent = opts.maxConcurrent || 4;
    if (typeof opts.defaultIdleTimeoutMs === "number") {
      this.defaultIdleTimeoutMs = opts.defaultIdleTimeoutMs;
    } else if (process.env.CODEX_IDLE_TIMEOUT_MS !== undefined) {
      const parsed = Number(process.env.CODEX_IDLE_TIMEOUT_MS);
      this.defaultIdleTimeoutMs = Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_IDLE_TIMEOUT_MS;
    } else {
      this.defaultIdleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS;
    }
    /** @type {Map<string, import("child_process").ChildProcess>} */
    this.processes = new Map();
    /** @type {Map<string, Promise<void>>} */
    this.writeLocks = new Map();
    this.store.reconcileStaleTasks(process.pid);
  }

  _newTaskId() {
    const stamp = new Date(this.now()).toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
    const rand = crypto.randomBytes(3).toString("hex");
    return `cdx_${stamp}_${rand}`;
  }

  _runningCount() {
    return Object.values(this.store.tasks).filter((t) => t && t.status === "running").length;
  }

  _resolveThreadId(input) {
    if (input.threadId && String(input.threadId).trim()) {
      return String(input.threadId).trim();
    }
    if (input.taskId) {
      const prev = this.store.getTask(String(input.taskId));
      if (prev && prev.codexThreadId) return prev.codexThreadId;
      throw new Error(
        prev
          ? `Task ${input.taskId} does not have a captured Codex threadId yet.`
          : `Task ${input.taskId} not found.`
      );
    }
    throw new Error("Either threadId or taskId (with a captured codexThreadId) is required.");
  }

  _resolveEffectiveProvider(explicitProvider) {
    const raw =
      explicitProvider === null || explicitProvider === undefined
        ? ""
        : String(explicitProvider).trim();
    if (raw && raw.toLowerCase() !== "auto") {
      return raw;
    }
    if (raw.toLowerCase() === "auto") {
      return null;
    }
    return this.store.getSettings().preferredProvider || null;
  }

  _resolveEphemeral(explicitEphemeral) {
    if (typeof explicitEphemeral === "boolean") return explicitEphemeral;
    if (String(process.env.CODEX_EPHEMERAL || "").trim() === "1") return true;
    return Boolean(this.store.getSettings().defaultEphemeral);
  }

  _resolveEffectiveModel(explicitModel, kind = "exec") {
    const raw = explicitModel === null || explicitModel === undefined ? "" : String(explicitModel).trim();
    if (raw && raw.toLowerCase() !== "auto") {
      if (kind !== "ask" && this.externalProviders?.isExternalModelId(raw)) {
        throw new Error(
          `External provider model "${raw}" is only supported for codex_ask / fastModel; choose a Codex CLI model or "auto" for ${kind}.`
        );
      }
      return raw;
    }
    if (raw.toLowerCase() === "auto") return null;
    const settings = this.store.getSettings();
    if (kind === "ask" && settings.quotaSaverMode && settings.fastModel) {
      return settings.fastModel;
    }
    const pref = settings.preferredModel || null;
    if (pref && kind !== "ask" && this.externalProviders?.isExternalModelId(pref)) {
      return null;
    }
    return pref;
  }

  _resolveEffectiveEffort(explicitEffort) {
    const raw = explicitEffort === null || explicitEffort === undefined ? "" : String(explicitEffort).trim();
    if (raw && raw.toLowerCase() !== "auto") return raw;
    if (raw.toLowerCase() === "auto") return null;
    return this.store.getSettings().preferredReasoningEffort || null;
  }

  _prepareSharedContext(args, { cwd, sandbox, autoApprove = false, worktree, ephemeral, provider, allowResume = true }) {
    const settings = this.store.getSettings();
    const canonCwd = canonicalPath(cwd);
    const requestedKey = normalizeSessionKey(args.sessionKey || cwd);

    // Prevent explicit keys already bound to a different workspace from leaking or mixing briefs
    let sessionKey = requestedKey;
    if (this.sharedSessions) {
      const existingByKey = this.sharedSessions.getSession(requestedKey);
      const existingCanon =
        existingByKey?.canonicalCwd || (existingByKey?.cwd ? canonicalPath(existingByKey.cwd) : null);
      if (existingByKey && existingCanon && existingCanon !== canonCwd) {
        sessionKey = normalizeSessionKey(cwd);
      }
    }

    if (!settings.autoShareSession) {
      return {
        sessionKey,
        autoResumeThreadId: null,
        contextHeader: args.sessionContext ? buildSharedContextBlock(null, args.sessionContext) : "",
        briefRevision: 0,
        recordSession: false,
      };
    }

    if (this.sharedSessions && args.sessionContext) {
      const briefPatch =
        typeof args.sessionContext === "string"
          ? { cwd, appendDecision: args.sessionContext }
          : { cwd, ...args.sessionContext };
      this.sharedSessions.upsertBrief(sessionKey, briefPatch);
    }
    const session = this.sharedSessions ? this.sharedSessions.getSession(sessionKey) : null;
    const canReuseThread = Boolean(
      this.sharedSessions &&
        allowResume !== false &&
        args.reuseSession !== false &&
        !ephemeral &&
        !worktree &&
        !autoApprove &&
        !args.profile &&
        !session?.activeThreadAutoApprove &&
        !session?.activeThreadProfile &&
        !args.outputSchema &&
        !Array.isArray(args.images) &&
        session?.activeThreadId &&
        session.activeThreadCwd === canonCwd &&
        session.activeThreadSandbox === sandbox &&
        (session.activeThreadProvider || null) === (provider || null)
    );
    const briefRev = Number(session?.briefRevision || 1);
    const briefChangedSinceThread =
      canReuseThread && briefRev !== Number(session?.activeThreadBriefRev || 0);
    const contextHeader = canReuseThread
      ? (briefChangedSinceThread || args.sessionContext
          ? buildSharedContextBlock(session, args.sessionContext, { authoritativeUpdate: briefChangedSinceThread })
          : "")
      : buildSharedContextBlock(session, args.sessionContext);
    return {
      sessionKey,
      autoResumeThreadId: canReuseThread ? session.activeThreadId : null,
      contextHeader,
      briefRevision: briefRev,
      recordSession: true,
    };
  }

  /**
   * Fast read-only consultation / Q&A / second opinion (`syncWaitMs` defaults to 45s).
   * Supports routing `<providerId>/<modelId>` to enabled OpenAI-compatible external providers
   * and fast-tier routing when Quota-Saver Mode is enabled.
   * @param {Record<string, any>} args
   */
  async ask(args = {}) {
    const syncWaitMs =
      typeof args.syncWaitMs === "number" ? args.syncWaitMs : 45000;
    const effectiveModel = this._resolveEffectiveModel(args.model, "ask");
    const route = this.externalProviders?.resolveModelRoute(effectiveModel);
    if (route) {
      return this._runExternalAsk(route, { ...args, model: effectiveModel }, syncWaitMs);
    }
    const task = await this.dispatch({
      ...args,
      _askTier: true,
      model: effectiveModel || args.model,
      role: args.role || "second_opinion",
      sandbox: "read-only",
      autoApprove: false,
      worktree: false,
    });
    return this.maybeSyncWait(task, syncWaitMs);
  }

  _collectReadOnlyFileContext(cwd, files) {
    if (!Array.isArray(files) || files.length === 0) return "";
    const MAX_TOTAL_BYTES = 64 * 1024;
    let remaining = MAX_TOTAL_BYTES;
    const chunks = [];
    const resolvedCwd = path.resolve(cwd);
    for (const rel of files.slice(0, 12)) {
      if (!rel || remaining <= 0) break;
      const abs = path.resolve(resolvedCwd, String(rel));
      // Restrict read-only snippets cleanly within the task's working directory
      const relCheck = path.relative(resolvedCwd, abs);
      if (relCheck.startsWith("..") || path.isAbsolute(relCheck)) continue;
      try {
        const st = fs.statSync(abs);
        if (!st.isFile()) continue;
        const raw = fs.readFileSync(abs, "utf8");
        const snippet = raw.length > remaining ? `${raw.slice(0, remaining)}\n...[truncated]` : raw;
        remaining -= Buffer.byteLength(snippet, "utf8");
        chunks.push(`### File: ${String(rel)}\n\`\`\`\n${snippet}\n\`\`\``);
      } catch {
        // Ignore unreadable file reference
      }
    }
    return chunks.join("\n\n");
  }

  async _runExternalAsk(route, args, syncWaitMs) {
    if (!args.prompt || !String(args.prompt).trim()) {
      throw new Error("prompt is required.");
    }
    const cwd = this._validateCwd(args.cwd);
    const roleCfg = resolveRoleOptions(args.role || "second_opinion", {
      sandbox: "read-only",
      autoApprove: false,
      worktree: false,
    });
    const fullPromptBase = buildRolePrompt(roleCfg.role, args.prompt, {
      files: args.files,
      acceptanceCriteria: args.acceptanceCriteria,
      extraContext: args.extraContext,
    });
    const ctxPrep = this._prepareSharedContext(args, {
      cwd,
      sandbox: "read-only",
      worktree: false,
      ephemeral: true,
      provider: route.provider.id,
    });
    const fileContext = this._collectReadOnlyFileContext(cwd, args.files);
    const settings = this.store.getSettings();
    const parts = [ctxPrep.contextHeader, fullPromptBase];
    if (fileContext) parts.push(`## Referenced Files (Read-Only)\n${fileContext}`);
    if (settings.quotaSaverMode) {
      parts.push("[Quota-Saver Mode] Keep your final response concise (<= 25 lines, bulleted summary & verified facts); omit raw file echoes.");
    }
    const userPrompt = parts.filter(Boolean).join("\n\n");

    const taskId = this._newTaskId();
    this.store.ensureTaskDir(taskId);
    const nowIso = new Date(this.now()).toISOString();

    const task = {
      taskId,
      kind: "external_ask",
      role: roleCfg.role,
      roleLabel: `${roleCfg.label} (${route.provider.name})`,
      title: args.title || `Ask ${route.provider.name}: ${truncateText(args.prompt, 56)}`,
      promptSummary: truncateText(args.prompt, 300),
      cwd,
      sandbox: "read-only",
      autoApprove: false,
      worktree: false,
      worktreePath: null,
      model: `${route.provider.id}/${route.modelId}`,
      reasoningEffort: this._resolveEffectiveEffort(args.reasoningEffort) || null,
      provider: route.provider.id,
      sessionKey: ctxPrep.sessionKey,
      reusedSession: false,
      compactMode: Boolean(settings.quotaSaverMode),
      savedHandoffChars: 0,
      status: "running",
      phase: "connecting",
      pid: null,
      serverPid: process.pid,
      codexThreadId: null,
      parentTaskId: null,
      parentThreadId: null,
      exitCode: null,
      createdAt: nowIso,
      startedAt: nowIso,
      updatedAt: nowIso,
      finishedAt: null,
      lastMessage: "",
      reviewResult: null,
      usage: null,
      filesChanged: [],
      gitDelta: null,
      commandsRunCount: 0,
      eventsCount: 0,
      recentEvents: [],
      error: null,
    };

    const startEvt = {
      ts: nowIso,
      kind: "turn_started",
      text: `Routing read-only consultation to ${route.provider.name} (${route.modelId})`,
    };
    task.eventsCount = 1;
    task.recentEvents = [startEvt];
    this.store.putTask(task);
    this.store.appendEvent(taskId, startEvt);
    this.emit("task_updated", task);

    const runAsync = async () => {
      try {
        const curThink = this.store.getTask(taskId);
        if (!curThink || curThink.status === "cancelled") return;
        curThink.phase = "thinking";
        curThink.updatedAt = new Date(this.now()).toISOString();
        this.store.putTask(curThink);
        this.emit("task_updated", curThink);

        const res = await this.externalProviders.chatCompletion({
          provider: route.provider,
          modelId: route.modelId,
          systemPrompt: roleCfg.preamble || "You are an expert technical advisor. Answer concisely and accurately.",
          userPrompt,
          timeoutMs: typeof args.idleTimeoutMs === "number" && args.idleTimeoutMs > 0 ? args.idleTimeoutMs : 120000,
        });

        const cur = this.store.getTask(taskId);
        if (!cur || cur.status === "cancelled") return;
        const doneIso = new Date(this.now()).toISOString();
        cur.status = "completed";
        cur.phase = "completed";
        cur.exitCode = 0;
        cur.finishedAt = doneIso;
        cur.updatedAt = doneIso;
        cur.lastMessage = res.content;
        cur.usage = res.usage;
        if (cur.compactMode && res.content.length > 4000) {
          cur.savedHandoffChars = res.content.length - 4000;
        }
        if (this.sharedSessions && ctxPrep.recordSession) {
          this.sharedSessions.recordTurn(ctxPrep.sessionKey, {
            taskId,
            cwd,
            role: cur.role,
            bindThread: false,
            summary: res.content,
          });
        }
        const msgEvt = {
          ts: doneIso,
          kind: "agent_message",
          text: `${route.provider.name} responded in ${res.latencyMs}ms`,
        };
        cur.eventsCount += 1;
        cur.recentEvents.push(msgEvt);
        this.store.appendEvent(taskId, msgEvt);
        this.store.putTask(cur);
        if (this.telemetry) {
          this.telemetry.record(cur, this.store.getSettings());
        }
        this.emit("task_updated", cur);
        this.emit("task_finished", cur);
      } catch (err) {
        const cur = this.store.getTask(taskId);
        if (!cur || cur.status === "cancelled") return;
        const errIso = new Date(this.now()).toISOString();
        cur.status = "failed";
        cur.phase = "failed";
        cur.exitCode = 1;
        cur.finishedAt = errIso;
        cur.updatedAt = errIso;
        cur.error = err && err.message ? err.message : String(err);
        const errEvt = { ts: errIso, kind: "error", text: cur.error };
        cur.eventsCount += 1;
        cur.recentEvents.push(errEvt);
        this.store.appendEvent(taskId, errEvt);
        this.store.putTask(cur);
        if (this.telemetry) {
          this.telemetry.record(cur, this.store.getSettings());
        }
        this.emit("task_updated", cur);
        this.emit("task_finished", cur);
      }
    };

    void runAsync();
    return this.maybeSyncWait(task, syncWaitMs);
  }

  /**
   * Optionally wait up to `syncWaitMs` (0..150000ms) for a task to finish before handing back.
   * @param {Record<string, any>} task
   * @param {number | undefined} syncWaitMs
   */
  async maybeSyncWait(task, syncWaitMs) {
    if (typeof syncWaitMs !== "number" || !Number.isFinite(syncWaitMs) || syncWaitMs <= 0) {
      return { task, settled: TERMINAL_STATES.has(task.status), timedOut: false };
    }
    const clamped = Math.max(100, Math.min(MAX_SYNC_WAIT_MS, syncWaitMs));
    const res = await this._waitInternal([task.taskId], "all", clamped);
    const latest = res.tasks[0] || this.store.getTask(task.taskId) || task;
    return {
      task: latest,
      settled: Boolean(res.settled),
      timedOut: Boolean(res.timedOut),
    };
  }

  _validateCwd(cwdInput) {
    const cwd = path.resolve(cwdInput || process.cwd());
    if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
      throw new Error(`Working directory does not exist: ${cwd}`);
    }
    return cwd;
  }

  /**
   * Dispatch a fresh `codex exec` worker asynchronously.
   * @param {Record<string, any>} args
   */
  async dispatch(args = {}) {
    if (!args.prompt || !String(args.prompt).trim()) {
      throw new Error("prompt is required.");
    }
    const cwd = this._validateCwd(args.cwd);
    const roleCfg = resolveRoleOptions(args.role || "implementer", {
      sandbox: args.sandbox,
      autoApprove: args.autoApprove,
      worktree: args.worktree,
    });
    const settings = this.store.getSettings();
    const effectiveProvider = this._resolveEffectiveProvider(args.provider);
    const effectiveModel = this._resolveEffectiveModel(args.model, args._askTier ? "ask" : "exec");
    const effectiveEffort = this._resolveEffectiveEffort(args.reasoningEffort);
    const ephemeral = this._resolveEphemeral(args.ephemeral);
    const allowResume = !args.profile && !roleCfg.autoApprove;
    const ctxPrep = this._prepareSharedContext(args, {
      cwd,
      sandbox: roleCfg.sandbox,
      autoApprove: Boolean(roleCfg.autoApprove),
      worktree: roleCfg.worktree,
      ephemeral,
      provider: effectiveProvider,
      allowResume,
    });

    const rolePrompt = buildRolePrompt(roleCfg.role, args.prompt, {
      files: args.files,
      acceptanceCriteria: args.acceptanceCriteria,
      extraContext: args.extraContext,
    });
    const promptParts = [ctxPrep.contextHeader, rolePrompt];
    if (settings.quotaSaverMode) {
      promptParts.push("[Quota-Saver Mode] Keep your final handoff concise (bulleted summary, touched files, verification output); avoid pasting raw file contents.");
    }
    const fullPrompt = promptParts.filter(Boolean).join("\n\n");

    const taskId = this._newTaskId();
    const taskDir = this.store.ensureTaskDir(taskId);
    const lastMessagePath = path.join(taskDir, "last-message.txt");

    let cliArgs;
    if (ctxPrep.autoResumeThreadId) {
      cliArgs = ["exec", "resume", "--json", "-o", lastMessagePath];
      if (effectiveModel) cliArgs.push("-m", String(effectiveModel));
      appendProviderOverride(cliArgs, effectiveProvider);
      if (effectiveEffort) {
        cliArgs.push("-c", `model_reasoning_effort="${String(effectiveEffort)}"`);
      }
      if (args.skipGitRepoCheck) cliArgs.push("--skip-git-repo-check");
      cliArgs.push(ctxPrep.autoResumeThreadId, "-");
    } else {
      cliArgs = [
        "exec",
        "--json",
        "-o",
        lastMessagePath,
        "-C",
        cwd,
      ];
      if (roleCfg.sandbox === "workspace-write" && roleCfg.autoApprove) {
        cliArgs.push("--approve-for-me");
      } else {
        cliArgs.push("-s", roleCfg.sandbox);
      }
      if (roleCfg.worktree) cliArgs.push("--worktree");
      if (args.skipGitRepoCheck) cliArgs.push("--skip-git-repo-check");
      if (ephemeral) cliArgs.push("--ephemeral");
      if (effectiveModel) cliArgs.push("-m", String(effectiveModel));
      if (args.profile) cliArgs.push("-p", String(args.profile));
      appendProviderOverride(cliArgs, effectiveProvider);
      if (effectiveEffort) {
        cliArgs.push("-c", `model_reasoning_effort="${String(effectiveEffort)}"`);
      }
      if (Array.isArray(args.images)) {
        for (const img of args.images) {
          if (img) cliArgs.push("-i", String(img));
        }
      }
    }

    let outputSchemaPath = "";
    if (!ctxPrep.autoResumeThreadId && args.outputSchema && typeof args.outputSchema === "object") {
      outputSchemaPath = path.join(taskDir, "output-schema.json");
      fs.writeFileSync(outputSchemaPath, JSON.stringify(args.outputSchema, null, 2), "utf8");
      cliArgs.push("--output-schema", outputSchemaPath);
    }
    if (!ctxPrep.autoResumeThreadId) {
      cliArgs.push("-");
    }

    return this._spawnTask({
      taskId,
      kind: ctxPrep.autoResumeThreadId ? "resume" : "exec",
      role: roleCfg.role,
      roleLabel: roleCfg.roleLabel,
      title: args.title || truncateText(args.prompt, 72),
      promptSummary: truncateText(args.prompt, 300),
      cwd,
      sandbox: roleCfg.sandbox,
      autoApprove: roleCfg.autoApprove,
      worktree: roleCfg.worktree,
      model: effectiveModel || null,
      reasoningEffort: effectiveEffort || null,
      provider: effectiveProvider || null,
      parentTaskId: null,
      parentThreadId: ctxPrep.autoResumeThreadId || null,
      sessionKey: ctxPrep.sessionKey,
      reusedSession: Boolean(ctxPrep.autoResumeThreadId),
      bindThread: Boolean(ctxPrep.recordSession && !ephemeral && !roleCfg.worktree && !args.profile),
      recordSession: Boolean(ctxPrep.recordSession),
      profile: args.profile ? String(args.profile) : null,
      briefRevision: ctxPrep.briefRevision,
      compactMode: Boolean(settings.quotaSaverMode),
      lastMessagePath,
      outputSchemaPath,
      cliArgs,
      stdinText: fullPrompt,
      structuredReview: false,
      idleTimeoutMs: args.idleTimeoutMs,
    });
  }

  /**
   * Resume an existing Codex thread (`codex exec resume`).
   * Note: `exec resume` does NOT accept `-C`, `-s`, or `--approve-for-me`; pass `cwd` via spawn.
   * @param {Record<string, any>} args
   */
  async resume(args = {}) {
    if (!args.prompt || !String(args.prompt).trim()) {
      throw new Error("prompt is required to resume a Codex thread.");
    }
    const threadId = this._resolveThreadId(args);
    const parentTask = args.taskId ? this.store.getTask(String(args.taskId)) : null;
    const cwd = this._validateCwd(args.cwd || parentTask?.cwd || process.cwd());

    const taskId = this._newTaskId();
    const taskDir = this.store.ensureTaskDir(taskId);
    const lastMessagePath = path.join(taskDir, "last-message.txt");

    const effectiveProvider = this._resolveEffectiveProvider(args.provider);
    const effectiveModel = this._resolveEffectiveModel(args.model || parentTask?.model, "exec");
    const effectiveEffort = this._resolveEffectiveEffort(args.reasoningEffort);
    const cliArgs = ["exec", "resume", "--json", "-o", lastMessagePath];
    if (effectiveModel) cliArgs.push("-m", String(effectiveModel));
    appendProviderOverride(cliArgs, effectiveProvider);
    if (effectiveEffort) {
      cliArgs.push("-c", `model_reasoning_effort="${String(effectiveEffort)}"`);
    }
    if (args.worktree) cliArgs.push("--worktree");
    if (args.skipGitRepoCheck) cliArgs.push("--skip-git-repo-check");
    if (Array.isArray(args.images)) {
      for (const img of args.images) {
        if (img) cliArgs.push("-i", String(img));
      }
    }
    let outputSchemaPath = "";
    if (args.outputSchema && typeof args.outputSchema === "object") {
      outputSchemaPath = path.join(taskDir, "output-schema.json");
      fs.writeFileSync(outputSchemaPath, JSON.stringify(args.outputSchema, null, 2), "utf8");
      cliArgs.push("--output-schema", outputSchemaPath);
    }
    cliArgs.push(threadId, "-");

    return this._spawnTask({
      taskId,
      kind: "resume",
      role: parentTask?.role || "implementer",
      roleLabel: parentTask?.roleLabel || "Thread Resume",
      title: args.title || `Resume: ${truncateText(args.prompt, 64)}`,
      promptSummary: truncateText(args.prompt, 300),
      cwd,
      sandbox: parentTask?.sandbox || "workspace-write",
      autoApprove: Boolean(parentTask?.autoApprove),
      worktree: Boolean(args.worktree),
      model: effectiveModel || null,
      reasoningEffort: effectiveEffort || null,
      provider: effectiveProvider || null,
      sessionKey: normalizeSessionKey(args.sessionKey || parentTask?.sessionKey || cwd),
      recordSession: Boolean(this.store.getSettings().autoShareSession),
      bindThread: false,
      parentTaskId: parentTask?.taskId || null,
      parentThreadId: threadId,
      lastMessagePath,
      outputSchemaPath,
      cliArgs,
      stdinText: String(args.prompt).trim(),
      structuredReview: false,
      idleTimeoutMs: args.idleTimeoutMs,
    });
  }

  /**
   * Fork an existing Codex thread into a brand new branch (`codex exec fork`).
   * Note: `exec fork` does NOT accept `-C`, `-s`, or `--approve-for-me`; pass `cwd` via spawn.
   * @param {Record<string, any>} args
   */
  async fork(args = {}) {
    if (!args.prompt || !String(args.prompt).trim()) {
      throw new Error("prompt is required when forking a Codex thread.");
    }
    const threadId = this._resolveThreadId(args);
    const parentTask = args.taskId ? this.store.getTask(String(args.taskId)) : null;
    const cwd = this._validateCwd(args.cwd || parentTask?.cwd || process.cwd());

    const taskId = this._newTaskId();
    const taskDir = this.store.ensureTaskDir(taskId);
    const lastMessagePath = path.join(taskDir, "last-message.txt");

    const effectiveProvider = this._resolveEffectiveProvider(args.provider);
    const effectiveModel = this._resolveEffectiveModel(args.model || parentTask?.model, "exec");
    const effectiveEffort = this._resolveEffectiveEffort(args.reasoningEffort);
    const cliArgs = ["exec", "fork", "--json", "-o", lastMessagePath];
    if (effectiveModel) cliArgs.push("-m", String(effectiveModel));
    appendProviderOverride(cliArgs, effectiveProvider);
    if (effectiveEffort) {
      cliArgs.push("-c", `model_reasoning_effort="${String(effectiveEffort)}"`);
    }
    if (args.worktree) cliArgs.push("--worktree");
    if (args.skipGitRepoCheck) cliArgs.push("--skip-git-repo-check");
    if (Array.isArray(args.images)) {
      for (const img of args.images) {
        if (img) cliArgs.push("-i", String(img));
      }
    }
    let outputSchemaPath = "";
    if (args.outputSchema && typeof args.outputSchema === "object") {
      outputSchemaPath = path.join(taskDir, "output-schema.json");
      fs.writeFileSync(outputSchemaPath, JSON.stringify(args.outputSchema, null, 2), "utf8");
      cliArgs.push("--output-schema", outputSchemaPath);
    }
    cliArgs.push(threadId, "-");

    return this._spawnTask({
      taskId,
      kind: "fork",
      role: parentTask?.role || "second_opinion",
      roleLabel: "Thread Fork",
      title: args.title || `Fork: ${truncateText(args.prompt, 64)}`,
      promptSummary: truncateText(args.prompt, 300),
      cwd,
      sandbox: parentTask?.sandbox || "workspace-write",
      autoApprove: Boolean(parentTask?.autoApprove),
      worktree: Boolean(args.worktree),
      model: effectiveModel || null,
      reasoningEffort: effectiveEffort || null,
      provider: effectiveProvider || null,
      sessionKey: normalizeSessionKey(args.sessionKey || parentTask?.sessionKey || cwd),
      recordSession: Boolean(this.store.getSettings().autoShareSession),
      bindThread: false,
      parentTaskId: parentTask?.taskId || null,
      parentThreadId: threadId,
      lastMessagePath,
      outputSchemaPath,
      cliArgs,
      stdinText: String(args.prompt).trim(),
      structuredReview: false,
      idleTimeoutMs: args.idleTimeoutMs,
    });
  }

  /**
   * Launch an independent cross-model code review (either native `codex exec review` or `structured` JSON Schema mode).
   * @param {Record<string, any>} args
   */
  async review(args = {}) {
    const mode = args.mode || "structured";
    const customPrompt = String(args.prompt || "").trim();
    if (mode !== "structured" && customPrompt) {
      throw new Error(`Native review mode '${mode}' cannot accept custom review criteria. Use mode='structured' with the same prompt and scope (baseBranch or commitSha when applicable).`);
    }
    const cwd = this._validateCwd(args.cwd);
    const taskId = this._newTaskId();
    const taskDir = this.store.ensureTaskDir(taskId);
    const lastMessagePath = path.join(taskDir, "last-message.txt");

    const effectiveProvider = this._resolveEffectiveProvider(args.provider);
    const effectiveModel = this._resolveEffectiveModel(args.model, "exec");
    const effectiveEffort = this._resolveEffectiveEffort(args.reasoningEffort);
    if (mode === "structured") {
      const diffPayload = await this._collectGitDiffForReview(cwd, {
        baseBranch: args.baseBranch,
        commitSha: args.commitSha,
      });
      const schemaPath = path.join(taskDir, "review-schema.json");
      fs.writeFileSync(schemaPath, JSON.stringify(STRUCTURED_REVIEW_SCHEMA, null, 2), "utf8");

      const promptParts = [
        "[Role: Independent Cross-Model Code Reviewer]",
        "Review the repository changes below critically for bugs, security risks, edge cases, contract mismatches, and missing tests.",
        "Return structured JSON strictly conforming to the output schema. Only cite files/lines actually present in the diff or repository.",
      ];
      if (customPrompt) {
        promptParts.push(`[Focus Instructions]\n${customPrompt}`);
      }
      promptParts.push(`[Git Status]\n${diffPayload.statusText || "(clean / unavailable)"}`);
      promptParts.push(`[Git Diff]\n${diffPayload.diffText || "(no diff captured)"}`);

      const cliArgs = [
        "exec",
        "--json",
        "-o",
        lastMessagePath,
        "-C",
        cwd,
        "-s",
        "read-only",
        "--output-schema",
        schemaPath,
      ];
      if (args.skipGitRepoCheck) cliArgs.push("--skip-git-repo-check");
      if (this._resolveEphemeral(args.ephemeral)) cliArgs.push("--ephemeral");
      if (effectiveModel) cliArgs.push("-m", String(effectiveModel));
      appendProviderOverride(cliArgs, effectiveProvider);
      if (effectiveEffort) {
        cliArgs.push("-c", `model_reasoning_effort="${String(effectiveEffort)}"`);
      }
      cliArgs.push("-");

      return this._spawnTask({
        taskId,
        kind: "review",
        role: "reviewer",
        roleLabel: "Structured Review",
        title: args.title || "Structured Cross-Model Review",
        promptSummary: truncateText(args.prompt || `Structured review (${diffPayload.scope})`, 300),
        cwd,
        sandbox: "read-only",
        autoApprove: false,
        worktree: false,
        model: effectiveModel || null,
        reasoningEffort: effectiveEffort || null,
        provider: effectiveProvider || null,
        sessionKey: normalizeSessionKey(args.sessionKey || cwd),
        recordSession: Boolean(this.store.getSettings().autoShareSession),
        bindThread: false,
        parentTaskId: null,
        parentThreadId: null,
        lastMessagePath,
        outputSchemaPath: schemaPath,
        cliArgs,
        stdinText: promptParts.join("\n\n"),
        structuredReview: true,
        idleTimeoutMs: args.idleTimeoutMs,
      });
    }

    // Native `codex exec review` (uncommitted | base | commit)
    const cliArgs = ["exec", "review", "--json", "-o", lastMessagePath];
    if (mode === "base") {
      if (!args.baseBranch) throw new Error("baseBranch is required when mode='base'.");
      cliArgs.push("--base", String(args.baseBranch));
    } else if (mode === "commit") {
      if (!args.commitSha) throw new Error("commitSha is required when mode='commit'.");
      cliArgs.push("--commit", String(args.commitSha));
    } else {
      cliArgs.push("--uncommitted");
    }

    if (effectiveModel) cliArgs.push("-m", String(effectiveModel));
    appendProviderOverride(cliArgs, effectiveProvider);
    if (effectiveEffort) {
      cliArgs.push("-c", `model_reasoning_effort="${String(effectiveEffort)}"`);
    }
    if (args.title) cliArgs.push("--title", String(args.title));
    if (args.skipGitRepoCheck) cliArgs.push("--skip-git-repo-check");
    if (this._resolveEphemeral(args.ephemeral)) cliArgs.push("--ephemeral");

    return this._spawnTask({
      taskId,
      kind: "review",
      role: "reviewer",
      roleLabel: `Review (${mode})`,
      title: args.title || `Code Review (${mode})`,
      promptSummary: `codex exec review --${mode}`,
      cwd,
      sandbox: "read-only",
      autoApprove: false,
      worktree: false,
      model: effectiveModel || null,
      reasoningEffort: effectiveEffort || null,
      provider: effectiveProvider || null,
      sessionKey: normalizeSessionKey(args.sessionKey || cwd),
      recordSession: Boolean(this.store.getSettings().autoShareSession),
      bindThread: false,
      parentTaskId: null,
      parentThreadId: null,
      lastMessagePath,
      outputSchemaPath: "",
      cliArgs,
      stdinText: "",
      structuredReview: false,
      idleTimeoutMs: args.idleTimeoutMs,
    });
  }

  async _collectGitDiffForReview(cwd, { baseBranch, commitSha }) {
    let scope = "uncommitted";
    const statusRes = await runGit(cwd, ["status", "--short"], this.execFileFn);
    let diffRaw = "";
    if (commitSha) {
      scope = `commit:${commitSha}`;
      const r = await runGit(cwd, ["show", "--no-color", commitSha], this.execFileFn);
      diffRaw = r.ok ? r.stdout : r.stderr;
    } else if (baseBranch) {
      scope = `base:${baseBranch}`;
      const r = await runGit(cwd, ["diff", "--no-color", `${baseBranch}...HEAD`], this.execFileFn);
      diffRaw = r.ok ? r.stdout : r.stderr;
    } else {
      const headDiff = await runGit(cwd, ["diff", "--no-color", "HEAD"], this.execFileFn);
      if (headDiff.ok && headDiff.stdout.trim()) {
        diffRaw = headDiff.stdout;
      } else {
        const unstaged = await runGit(cwd, ["diff", "--no-color"], this.execFileFn);
        const staged = await runGit(cwd, ["diff", "--cached", "--no-color"], this.execFileFn);
        diffRaw = [staged.stdout, unstaged.stdout].filter(Boolean).join("\n");
      }
    }

    const capped = capUtf8Bytes(diffRaw, MAX_STRUCTURED_DIFF_BYTES);
    return {
      scope,
      statusText: statusRes.ok ? statusRes.stdout.trim() : "",
      diffText: capped.text,
      truncated: capped.truncated,
    };
  }

  /**
   * Internal spawner shared across dispatch / resume / fork / review.
   * Supports per-Git-root write locks for non-worktree edits, pre/post git delta audit,
   * live semantic phase tracking, and activity-based idle timeouts.
   * @param {Record<string, any>} cfg
   */
  async _spawnTask(cfg) {
    const binary = this.resolver();
    if (!binary || !binary.ok) {
      throw new Error(binary?.error || "Codex CLI binary could not be resolved.");
    }

    const needsWriteLock = cfg.sandbox !== "read-only" && !cfg.worktree;
    const gitRoot = await getGitRoot(cfg.cwd, this.execFileFn);
    const lockKey = needsWriteLock
      ? (gitRoot || path.resolve(cfg.cwd)).toLowerCase()
      : "";

    if (!lockKey && this._runningCount() >= this.maxConcurrent) {
      throw new Error(
        `Max concurrent Codex workers (${this.maxConcurrent}) reached. Wait for or cancel an active task first.`
      );
    }

    const nowIso = new Date(this.now()).toISOString();
    const task = {
      taskId: cfg.taskId,
      kind: cfg.kind,
      role: cfg.role,
      roleLabel: cfg.roleLabel,
      title: cfg.title,
      promptSummary: cfg.promptSummary,
      status: lockKey ? "queued" : "running",
      phase: lockKey ? "queued" : "connecting",
      cwd: cfg.cwd,
      worktreePath: null,
      sandbox: cfg.sandbox,
      autoApprove: cfg.autoApprove,
      worktree: cfg.worktree,
      model: cfg.model,
      reasoningEffort: cfg.reasoningEffort || null,
      provider: cfg.provider || null,
      sessionKey: cfg.sessionKey || null,
      reusedSession: Boolean(cfg.reusedSession),
      compactMode: Boolean(cfg.compactMode),
      savedHandoffChars: 0,
      codexThreadId: null,
      parentTaskId: cfg.parentTaskId,
      parentThreadId: cfg.parentThreadId,
      pid: null,
      serverPid: process.pid,
      exitCode: null,
      createdAt: nowIso,
      startedAt: lockKey ? null : nowIso,
      updatedAt: nowIso,
      finishedAt: null,
      lastMessagePath: cfg.lastMessagePath,
      outputSchemaPath: cfg.outputSchemaPath || null,
      structuredReview: Boolean(cfg.structuredReview),
      reviewResult: null,
      lastMessage: "",
      usage: null,
      filesChanged: [],
      gitDelta: null,
      commandsRunCount: 0,
      eventsCount: 0,
      recentEvents: [],
      error: null,
    };

    this.store.putTask(task);
    this.emit("task_updated", task);

    const launchInsideLock = () =>
      new Promise((resolveLaunch, rejectLaunch) => {
        const execute = async () => {
          const cur = this.store.getTask(task.taskId);
          if (!cur || cur.status === "cancelled") {
            resolveLaunch(cur || task);
            return;
          }

          if (this._runningCount() >= this.maxConcurrent) {
            const errMsg = `Max concurrent Codex workers (${this.maxConcurrent}) reached. Wait for or cancel an active task first.`;
            cur.status = "failed";
            cur.phase = "failed";
            cur.error = errMsg;
            cur.finishedAt = new Date(this.now()).toISOString();
            cur.updatedAt = cur.finishedAt;
            this.store.putTask(cur);
            this.emit("task_updated", cur);
            this.emit("task_finished", cur);
            rejectLaunch(new Error(errMsg));
            return;
          }

          const beforeSnap = await snapshotGitWorkspace(cfg.cwd, this.execFileFn);

          const startIso = new Date(this.now()).toISOString();
          cur.status = "running";
          cur.phase = "connecting";
          cur.startedAt = startIso;
          cur.updatedAt = startIso;

          const fullArgs = [...(binary.spawnPrefixArgs || []), ...cfg.cliArgs];
          let child;
          try {
            child = this.spawnFn(binary.spawnCommand, fullArgs, {
              cwd: cfg.cwd,
              env: mergeLocalNoProxy(process.env),
              stdio: ["pipe", "pipe", "pipe"],
              windowsHide: true,
            });
          } catch (spawnErr) {
            cur.status = "failed";
            cur.phase = "failed";
            cur.error = spawnErr && /** @type {any} */ (spawnErr).message ? /** @type {any} */ (spawnErr).message : String(spawnErr);
            cur.finishedAt = new Date(this.now()).toISOString();
            cur.updatedAt = cur.finishedAt;
            this.store.putTask(cur);
            this.emit("task_updated", cur);
            this.emit("task_finished", cur);
            rejectLaunch(spawnErr);
            return;
          }

          cur.pid = child.pid || null;
          this.store.putTask(cur);
          this.processes.set(task.taskId, child);
          this.emit("task_updated", cur);
          resolveLaunch(this.store.getTask(task.taskId));

          if (child.stdin) {
            if (cfg.stdinText) {
              child.stdin.write(cfg.stdinText, "utf8");
            }
            child.stdin.end();
          }

          const idleMs =
            typeof cfg.idleTimeoutMs === "number" && Number.isFinite(cfg.idleTimeoutMs)
              ? Math.max(0, cfg.idleTimeoutMs)
              : this.defaultIdleTimeoutMs;
          /** @type {NodeJS.Timeout | null} */
          let idleTimer = null;
          let idleTimedOut = false;

          const clearIdleTimer = () => {
            if (idleTimer) {
              clearTimeout(idleTimer);
              idleTimer = null;
            }
          };

          const resetIdleTimer = () => {
            clearIdleTimer();
            if (idleMs <= 0) return;
            idleTimer = setTimeout(() => {
              const latest = this.store.getTask(task.taskId);
              if (!latest || TERMINAL_STATES.has(latest.status)) return;
              idleTimedOut = true;
              latest.error = `Codex worker timed out after ${idleMs}ms of inactivity.`;
              this.store.putTask(latest);
              if (child.pid) {
                void this._killProcessTree(child.pid, child);
              }
            }, idleMs);
          };

          resetIdleTimer();

          const seenFiles = new Set();
          const parser = createStreamParser((evt) => {
            if (!evt) return;
            const current = this.store.getTask(task.taskId);
            if (!current) return;

            const timestamp = new Date(this.now()).toISOString();
            const stamped = Object.assign({ ts: timestamp }, evt);
            this.store.appendEvent(task.taskId, stamped);

            if (evt.threadId && !current.codexThreadId) {
              current.codexThreadId = evt.threadId;
            }
            if (evt.worktreePath && !current.worktreePath) {
              current.worktreePath = evt.worktreePath;
            }
            if (evt.usage) {
              current.usage = evt.usage;
            }
            if (evt.kind === "turn_started" || evt.kind === "reasoning") {
              current.phase = "thinking";
            } else if (evt.kind === "file_change") {
              current.phase = "coding";
            } else if (evt.kind === "command_execution") {
              current.phase = evt.status === "completed" ? "thinking" : "executing";
              if (evt.status === "completed") current.commandsRunCount += 1;
            }
            if (evt.kind === "file_change" && Array.isArray(evt.files)) {
              for (const f of evt.files) {
                if (f.path && !seenFiles.has(f.path)) {
                  seenFiles.add(f.path);
                  current.filesChanged.push(f);
                }
              }
            }
            if (evt.kind === "agent_message" && evt.text) {
              current.lastMessage = evt.text;
            }

            current.eventsCount += 1;
            current.recentEvents.push(stamped);
            if (current.recentEvents.length > MAX_TIMELINE_EVENTS) {
              current.recentEvents = current.recentEvents.slice(-MAX_TIMELINE_EVENTS);
            }
            current.updatedAt = timestamp;
            this.store.putTask(current);
            this.emit("task_updated", current);
          });

          if (child.stdout) {
            child.stdout.on("data", (chunk) => {
              resetIdleTimer();
              parser.push(chunk);
            });
          }
          if (child.stderr) {
            child.stderr.on("data", (chunk) => {
              resetIdleTimer();
              const text = Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
              this.store.appendStderr(task.taskId, text);
            });
          }

          await new Promise((resolveFinish) => {
            let finalized = false;
            const finalize = async (code, signal, spawnErr) => {
              if (finalized) return;
              finalized = true;
              clearIdleTimer();
              parser.flush();
              this.processes.delete(task.taskId);

              const current = this.store.getTask(task.taskId);
              if (!current) {
                resolveFinish();
                return;
              }

              const endIso = new Date(this.now()).toISOString();
              if (current.status !== "cancelled") {
                if (idleTimedOut) {
                  current.status = "failed";
                } else if (spawnErr) {
                  current.status = "failed";
                  current.error = spawnErr.message || String(spawnErr);
                } else if (code === 0) {
                  current.status = "completed";
                } else {
                  current.status = "failed";
                  const stderrTail = this.store.readStderr(task.taskId, 800);
                  current.error =
                    stderrTail || `Codex exited with code ${code}${signal ? ` (signal ${signal})` : ""}`;
                }
              }
              current.phase = current.status;
              current.exitCode = typeof code === "number" ? code : null;
              current.finishedAt = current.finishedAt || endIso;
              current.updatedAt = endIso;

              const fileMsg = this.store.readLastMessage(task.taskId);
              if (fileMsg) {
                current.lastMessage = fileMsg;
              }

              if (current.structuredReview && current.lastMessage) {
                try {
                  current.reviewResult = JSON.parse(current.lastMessage);
                } catch {
                  // Keep raw lastMessage if non-JSON
                }
              }

              const diffDir =
                current.worktreePath && fs.existsSync(current.worktreePath)
                  ? current.worktreePath
                  : current.cwd;
              try {
                const afterSnap = await snapshotGitWorkspace(diffDir, this.execFileFn);
                let baselineSnap = beforeSnap;
                // Linked worktree starts clean at beforeSnap.head; avoid blaming main-checkout dirty files
                if (
                  beforeSnap &&
                  afterSnap &&
                  canonicalPath(beforeSnap.root) !== canonicalPath(afterSnap.root)
                ) {
                  baselineSnap = {
                    root: afterSnap.root,
                    canonicalRoot: afterSnap.canonicalRoot,
                    head: beforeSnap.head,
                    unborn: beforeSnap.unborn,
                    entries: Object.create(null),
                  };
                }
                current.gitDelta = await computeGitDelta(baselineSnap, afterSnap, this.execFileFn);
              } catch {
                // Non-fatal if git delta inspection fails
              }

              if (current.compactMode && current.lastMessage && current.lastMessage.length > 4000) {
                current.savedHandoffChars = current.lastMessage.length - 4000;
              }

              if (this.sharedSessions && cfg.recordSession && current.status === "completed") {
                try {
                  this.sharedSessions.recordTurn(cfg.sessionKey || current.cwd, {
                    taskId: current.taskId,
                    cwd: current.cwd,
                    role: current.role,
                    threadId: current.codexThreadId,
                    sandbox: current.sandbox,
                    autoApprove: current.autoApprove,
                    profile: cfg.profile || null,
                    provider: current.provider,
                    bindThread: cfg.bindThread === true,
                    briefRevision: cfg.briefRevision,
                    summary: current.lastMessage,
                  });
                } catch {
                  // Non-fatal session persistence failure
                }
              }

              if (this.telemetry) {
                try {
                  this.telemetry.record(current, this.store.getSettings());
                } catch {
                  // Non-fatal telemetry write error
                }
              }

              this.store.putTask(current);
              this.emit("task_updated", current);
              this.emit("task_finished", current);
              resolveFinish();
            };

            child.once("error", (err) => {
              void finalize(1, null, err);
            });
            child.once("close", (code, signal) => {
              void finalize(code, signal, null);
            });
          });
        };

        if (!lockKey) {
          void execute();
          return;
        }

        const prev = this.writeLocks.get(lockKey) || Promise.resolve();
        const runChain = prev
          .catch(() => {})
          .then(() => execute())
          .finally(() => {
            if (this.writeLocks.get(lockKey) === runChain) {
              this.writeLocks.delete(lockKey);
            }
          });
        this.writeLocks.set(lockKey, runChain);
      });

    // If write-lock is already held by another unisolated writer, return queued task immediately
    if (lockKey && this.writeLocks.has(lockKey)) {
      void launchInsideLock().catch(() => {});
      return this.store.getTask(task.taskId);
    }

    return await launchInsideLock();
  }

  /**
   * Wait via EventEmitter (no busy polling) until `taskIds` settle or `timeoutMs` elapses.
   * @param {{ taskIds: string[], mode?: "all" | "any", timeoutMs?: number }} args
   */
  async waitForTasks(args) {
    const taskIds = Array.isArray(args?.taskIds) ? args.taskIds.filter(Boolean) : [];
    if (taskIds.length === 0) {
      throw new Error("taskIds must be a non-empty array.");
    }
    const mode = args.mode === "any" ? "any" : "all";
    const rawTimeout = typeof args.timeoutMs === "number" ? args.timeoutMs : DEFAULT_WAIT_MS;
    const timeoutMs = Math.max(MIN_WAIT_MS, Math.min(MAX_WAIT_MS, rawTimeout));
    return this._waitInternal(taskIds, mode, timeoutMs);
  }

  /**
   * @param {string[]} taskIds
   * @param {"all" | "any"} mode
   * @param {number} timeoutMs
   */
  _waitInternal(taskIds, mode, timeoutMs) {

    const getSnapshot = () => taskIds.map((id) => this.store.getTask(id)).filter(Boolean);
    const isSettled = (tasks) => {
      if (tasks.length < taskIds.length) {
        // Missing task IDs don't block forever
        const existingTerminal = tasks.filter((t) => TERMINAL_STATES.has(t.status));
        if (mode === "any") return existingTerminal.length > 0;
        return existingTerminal.length === tasks.length;
      }
      if (mode === "any") {
        return tasks.some((t) => TERMINAL_STATES.has(t.status));
      }
      return tasks.every((t) => TERMINAL_STATES.has(t.status));
    };

    const initial = getSnapshot();
    if (isSettled(initial)) {
      return {
        settled: true,
        timedOut: false,
        mode,
        tasks: initial,
        missingTaskIds: taskIds.filter((id) => !this.store.getTask(id)),
      };
    }

    return new Promise((resolve) => {
      let done = false;
      const cleanup = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.removeListener("task_finished", onFinish);
      };

      const finishNow = (timedOut) => {
        cleanup();
        const tasks = getSnapshot();
        resolve({
          settled: isSettled(tasks),
          timedOut,
          mode,
          tasks,
          missingTaskIds: taskIds.filter((id) => !this.store.getTask(id)),
        });
      };

      const onFinish = (t) => {
        if (!t || !taskIds.includes(t.taskId)) return;
        const current = getSnapshot();
        if (isSettled(current)) {
          finishNow(false);
        }
      };

      const timer = setTimeout(() => finishNow(true), timeoutMs);
      this.on("task_finished", onFinish);
    });
  }

  /**
   * Terminate a running Codex task cleanly across Windows and POSIX.
   * @param {string} taskId
   * @param {string} [reason]
   */
  async cancelTask(taskId, reason = "Cancelled by user or conductor") {
    const task = this.store.getTask(taskId);
    if (!task) {
      throw new Error(`Task not found: ${taskId}`);
    }
    if (TERMINAL_STATES.has(task.status)) {
      return { cancelled: false, alreadyFinished: true, task };
    }

    const nowIso = new Date(this.now()).toISOString();
    task.status = "cancelled";
    task.phase = "cancelled";
    task.finishedAt = nowIso;
    task.updatedAt = nowIso;
    task.error = reason;
    this.store.putTask(task);

    const child = this.processes.get(taskId);
    const pid = child?.pid || task.pid;
    if (pid) {
      await this._killProcessTree(pid, child);
    }

    this.emit("task_updated", task);
    this.emit("task_finished", task);
    return { cancelled: true, alreadyFinished: false, task: this.store.getTask(taskId) };
  }

  async _killProcessTree(pid, child) {
    if (process.platform === "win32") {
      await new Promise((resolve) => {
        execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, timeout: 4000 }, () => {
          resolve();
        });
      });
      return;
    }
    try {
      if (child && typeof child.kill === "function") child.kill("SIGTERM");
      else process.kill(pid, "SIGTERM");
    } catch {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
    try {
      process.kill(pid, 0);
      process.kill(pid, "SIGKILL");
    } catch {
      // Already exited
    }
  }

  /**
   * Inspect git status & diff for a task's working directory or worktree.
   * @param {string} taskId
   * @param {number} [maxBytes]
   */
  async getTaskDiff(taskId, maxBytes = 32 * 1024) {
    const task = this.store.getTask(taskId);
    if (!task) throw new Error(`Task not found: ${taskId}`);
    const targetDir = task.worktreePath && fs.existsSync(task.worktreePath) ? task.worktreePath : task.cwd;
    if (!targetDir || !fs.existsSync(targetDir)) {
      return { available: false, reason: "Working directory not found", stat: "", status: "", patch: "" };
    }

    const checkRepo = await runGit(targetDir, ["rev-parse", "--is-inside-work-tree"], this.execFileFn);
    if (!checkRepo.ok || checkRepo.stdout.trim() !== "true") {
      return { available: false, reason: "Not a Git repository", stat: "", status: "", patch: "" };
    }

    if (task.gitDelta && task.gitDelta.available) {
      return buildScopedDiff(
        targetDir,
        task.gitDelta.allTouchedFiles || [],
        maxBytes,
        this.execFileFn,
        { headBefore: task.gitDelta.headBefore ?? null }
      );
    }

    const [statusRes, statRes, patchRes] = await Promise.all([
      runGit(targetDir, ["status", "--short"], this.execFileFn),
      runGit(targetDir, ["diff", "--stat"], this.execFileFn),
      runGit(targetDir, ["diff", "--no-color"], this.execFileFn),
    ]);

    const capped = capUtf8Bytes(patchRes.stdout, maxBytes);
    return {
      available: true,
      directory: targetDir,
      status: statusRes.stdout.trim(),
      stat: statRes.stdout.trim(),
      patch: capped.text,
      truncated: capped.truncated,
    };
  }
}

module.exports = {
  TaskManager,
  runGit,
  capUtf8Bytes,
  mergeLocalNoProxy,
};
