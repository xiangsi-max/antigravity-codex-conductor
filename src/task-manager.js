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

const MAX_TIMELINE_EVENTS = 60;
const MAX_STRUCTURED_DIFF_BYTES = 120 * 1024;
const DEFAULT_WAIT_MS = 25000;
const MIN_WAIT_MS = 500;
const MAX_WAIT_MS = 120000;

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
   *   resolver?: (opts?: any) => any,
   *   spawnFn?: typeof spawn,
   *   execFileFn?: typeof execFile,
   *   now?: () => number,
   *   maxConcurrent?: number,
   * }} opts
   */
  constructor(opts) {
    super();
    this.store = opts.store;
    this.resolver = opts.resolver || resolveCodexBinary;
    this.spawnFn = opts.spawnFn || spawn;
    this.execFileFn = opts.execFileFn || execFile;
    this.now = opts.now || Date.now;
    this.maxConcurrent = opts.maxConcurrent || 4;
    /** @type {Map<string, import("child_process").ChildProcess>} */
    this.processes = new Map();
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
    const fullPrompt = buildRolePrompt(roleCfg.role, args.prompt, {
      files: args.files,
      acceptanceCriteria: args.acceptanceCriteria,
      extraContext: args.extraContext,
    });

    const taskId = this._newTaskId();
    const taskDir = this.store.ensureTaskDir(taskId);
    const lastMessagePath = path.join(taskDir, "last-message.txt");

    const cliArgs = [
      "exec",
      "--json",
      "-o",
      lastMessagePath,
      "-C",
      cwd,
      "-s",
      roleCfg.sandbox,
    ];
    if (roleCfg.sandbox === "workspace-write" && roleCfg.autoApprove) {
      cliArgs.push("--approve-for-me");
    }
    if (roleCfg.worktree) cliArgs.push("--worktree");
    if (args.skipGitRepoCheck) cliArgs.push("--skip-git-repo-check");
    const effectiveProvider = this._resolveEffectiveProvider(args.provider);
    if (args.model) cliArgs.push("-m", String(args.model));
    if (args.profile) cliArgs.push("-p", String(args.profile));
    appendProviderOverride(cliArgs, effectiveProvider);
    if (args.reasoningEffort) {
      cliArgs.push("-c", `model_reasoning_effort="${String(args.reasoningEffort)}"`);
    }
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
    cliArgs.push("-");

    return this._spawnTask({
      taskId,
      kind: "exec",
      role: roleCfg.role,
      roleLabel: roleCfg.roleLabel,
      title: args.title || truncateText(args.prompt, 72),
      promptSummary: truncateText(args.prompt, 300),
      cwd,
      sandbox: roleCfg.sandbox,
      autoApprove: roleCfg.autoApprove,
      worktree: roleCfg.worktree,
      model: args.model || null,
      provider: effectiveProvider || null,
      parentTaskId: null,
      parentThreadId: null,
      lastMessagePath,
      outputSchemaPath,
      cliArgs,
      stdinText: fullPrompt,
      structuredReview: false,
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
    const cliArgs = ["exec", "resume", "--json", "-o", lastMessagePath];
    if (args.model) cliArgs.push("-m", String(args.model));
    appendProviderOverride(cliArgs, effectiveProvider);
    if (args.reasoningEffort) {
      cliArgs.push("-c", `model_reasoning_effort="${String(args.reasoningEffort)}"`);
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
      model: args.model || parentTask?.model || null,
      provider: effectiveProvider || null,
      parentTaskId: parentTask?.taskId || null,
      parentThreadId: threadId,
      lastMessagePath,
      outputSchemaPath,
      cliArgs,
      stdinText: String(args.prompt).trim(),
      structuredReview: false,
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
    const cliArgs = ["exec", "fork", "--json", "-o", lastMessagePath];
    if (args.model) cliArgs.push("-m", String(args.model));
    appendProviderOverride(cliArgs, effectiveProvider);
    if (args.reasoningEffort) {
      cliArgs.push("-c", `model_reasoning_effort="${String(args.reasoningEffort)}"`);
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
      model: args.model || parentTask?.model || null,
      provider: effectiveProvider || null,
      parentTaskId: parentTask?.taskId || null,
      parentThreadId: threadId,
      lastMessagePath,
      outputSchemaPath,
      cliArgs,
      stdinText: String(args.prompt).trim(),
      structuredReview: false,
    });
  }

  /**
   * Launch an independent cross-model code review (either native `codex exec review` or `structured` JSON Schema mode).
   * @param {Record<string, any>} args
   */
  async review(args = {}) {
    const mode = args.mode || "structured";
    const cwd = this._validateCwd(args.cwd);
    const taskId = this._newTaskId();
    const taskDir = this.store.ensureTaskDir(taskId);
    const lastMessagePath = path.join(taskDir, "last-message.txt");

    const effectiveProvider = this._resolveEffectiveProvider(args.provider);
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
      if (args.prompt && String(args.prompt).trim()) {
        promptParts.push(`[Focus Instructions]\n${String(args.prompt).trim()}`);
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
      if (args.model) cliArgs.push("-m", String(args.model));
      appendProviderOverride(cliArgs, effectiveProvider);
      if (args.reasoningEffort) {
        cliArgs.push("-c", `model_reasoning_effort="${String(args.reasoningEffort)}"`);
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
        model: args.model || null,
        provider: effectiveProvider || null,
        parentTaskId: null,
        parentThreadId: null,
        lastMessagePath,
        outputSchemaPath: schemaPath,
        cliArgs,
        stdinText: promptParts.join("\n\n"),
        structuredReview: true,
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

    if (args.model) cliArgs.push("-m", String(args.model));
    appendProviderOverride(cliArgs, effectiveProvider);
    if (args.title) cliArgs.push("--title", String(args.title));
    if (args.skipGitRepoCheck) cliArgs.push("--skip-git-repo-check");

    const customPrompt = args.prompt && String(args.prompt).trim() ? String(args.prompt).trim() : "";
    if (customPrompt) cliArgs.push("-");

    return this._spawnTask({
      taskId,
      kind: "review",
      role: "reviewer",
      roleLabel: `Review (${mode})`,
      title: args.title || `Code Review (${mode})`,
      promptSummary: truncateText(customPrompt || `codex exec review --${mode}`, 300),
      cwd,
      sandbox: "read-only",
      autoApprove: false,
      worktree: false,
      model: args.model || null,
      provider: effectiveProvider || null,
      parentTaskId: null,
      parentThreadId: null,
      lastMessagePath,
      outputSchemaPath: "",
      cliArgs,
      stdinText: customPrompt,
      structuredReview: false,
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
   * @param {Record<string, any>} cfg
   */
  _spawnTask(cfg) {
    if (this._runningCount() >= this.maxConcurrent) {
      throw new Error(
        `Max concurrent Codex workers (${this.maxConcurrent}) reached. Wait for or cancel an active task first.`
      );
    }

    const binary = this.resolver();
    if (!binary || !binary.ok) {
      throw new Error(binary?.error || "Codex CLI binary could not be resolved.");
    }

    const nowIso = new Date(this.now()).toISOString();
    const task = {
      taskId: cfg.taskId,
      kind: cfg.kind,
      role: cfg.role,
      roleLabel: cfg.roleLabel,
      title: cfg.title,
      promptSummary: cfg.promptSummary,
      status: "running",
      cwd: cfg.cwd,
      worktreePath: null,
      sandbox: cfg.sandbox,
      autoApprove: cfg.autoApprove,
      worktree: cfg.worktree,
      model: cfg.model,
      provider: cfg.provider || null,
      codexThreadId: null,
      parentTaskId: cfg.parentTaskId,
      parentThreadId: cfg.parentThreadId,
      pid: null,
      serverPid: process.pid,
      exitCode: null,
      createdAt: nowIso,
      startedAt: nowIso,
      updatedAt: nowIso,
      finishedAt: null,
      lastMessagePath: cfg.lastMessagePath,
      outputSchemaPath: cfg.outputSchemaPath || null,
      structuredReview: Boolean(cfg.structuredReview),
      reviewResult: null,
      lastMessage: "",
      usage: null,
      filesChanged: [],
      commandsRunCount: 0,
      eventsCount: 0,
      recentEvents: [],
      error: null,
    };

    const fullArgs = [...(binary.spawnPrefixArgs || []), ...cfg.cliArgs];
    const child = this.spawnFn(binary.spawnCommand, fullArgs, {
      cwd: cfg.cwd,
      env: mergeLocalNoProxy(process.env),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    task.pid = child.pid || null;
    this.store.putTask(task);
    this.processes.set(task.taskId, child);
    this.emit("task_updated", task);

    // Pipe prompt via stdin in UTF-8 (avoids shell quoting / length issues)
    if (child.stdin) {
      if (cfg.stdinText) {
        child.stdin.write(cfg.stdinText, "utf8");
      }
      child.stdin.end();
    }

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
      if (evt.kind === "command_execution" && evt.status === "completed") {
        current.commandsRunCount += 1;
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
      child.stdout.on("data", (chunk) => parser.push(chunk));
    }
    if (child.stderr) {
      child.stderr.on("data", (chunk) => {
        const text = Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
        this.store.appendStderr(task.taskId, text);
      });
    }

    const finalize = (code, signal, spawnErr) => {
      parser.flush();
      this.processes.delete(task.taskId);
      const current = this.store.getTask(task.taskId);
      if (!current) return;

      const endIso = new Date(this.now()).toISOString();
      if (current.status !== "cancelled") {
        if (spawnErr) {
          current.status = "failed";
          current.error = spawnErr.message || String(spawnErr);
        } else if (code === 0) {
          current.status = "completed";
        } else {
          current.status = "failed";
          const stderrTail = this.store.readStderr(task.taskId, 800);
          current.error = stderrTail || `Codex exited with code ${code}${signal ? ` (signal ${signal})` : ""}`;
        }
      }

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

      this.store.putTask(current);
      this.emit("task_updated", current);
      this.emit("task_finished", current);
    };

    child.once("error", (err) => finalize(1, null, err));
    child.once("close", (code, signal) => finalize(code, signal, null));

    return this.store.getTask(task.taskId);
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
