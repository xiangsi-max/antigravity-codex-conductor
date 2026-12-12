// @ts-check
"use strict";

const { spawn, execFile } = require("child_process");
const { resolveCodexBinary } = require("./codex-resolver");
const { normalizeModelServiceTiers } = require("./service-tier");

const CACHE_TTL_MS = 60 * 1000;
const DEFAULT_RPC_TIMEOUT_MS = 8000;

function mergeLocalNoProxy(baseEnv = process.env) {
  const env = { ...baseEnv };
  const required = ["127.0.0.1", "localhost", "::1"];
  const raw = env.NO_PROXY || env.no_proxy || "";
  const parts = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const host of required) {
    if (!parts.includes(host)) parts.push(host);
  }
  const joined = parts.join(",");
  env.NO_PROXY = joined;
  env.no_proxy = joined;
  return env;
}

function normalizeWindow(win) {
  if (!win || typeof win !== "object") return null;
  const used = Math.max(0, Math.min(100, Number(win.usedPercent ?? win.used_percent ?? 0)));
  const remaining = Math.max(0, Math.min(100, 100 - used));
  const rawDur = win.windowDurationMins ?? win.window_duration_mins ?? null;
  const rawReset = win.resetsAt ?? win.resets_at ?? null;
  return {
    usedPercent: used,
    remainingPercent: remaining,
    windowDurationMins: rawDur !== null && rawDur !== undefined ? Number(rawDur) : null,
    resetsAt: rawReset !== null && rawReset !== undefined ? Number(rawReset) : null,
  };
}

/**
 * Normalize official `account/rateLimits/read` JSON-RPC response payload.
 * @param {any} res
 */
function normalizeRateLimitsResponse(res) {
  const rl = (res && res.rateLimits) || (res && res.rate_limits) || {};
  const resetCredits =
    (res && res.rateLimitResetCredits) || (res && res.rate_limit_reset_credits) || null;
  const creditsRaw = rl.credits || null;
  return {
    accountId: res?.accountId || res?.account_id || null,
    planType: rl.planType || rl.plan_type || null,
    ordinaryUsageAllowed:
      typeof res?.ordinaryUsageAllowed === "boolean" ? res.ordinaryUsageAllowed : null,
    primary: normalizeWindow(rl.primary),
    secondary: normalizeWindow(rl.secondary),
    credits: creditsRaw
      ? {
          hasCredits: Boolean(creditsRaw.hasCredits ?? creditsRaw.has_credits),
          unlimited: Boolean(creditsRaw.unlimited),
          balance: creditsRaw.balance !== undefined ? creditsRaw.balance : null,
        }
      : null,
    resetCreditsAvailable: resetCredits
      ? Number(resetCredits.availableCount ?? resetCredits.available_count ?? 0)
      : 0,
  };
}

/**
 * Persistent lazy JSON-RPC 2.0 client for `codex app-server --stdio`.
 * Used for zero-overhead model discovery, official 5h/7d rate limits, and thread lifecycle control.
 */
class AppServerClient {
  /**
   * @param {{
   *   resolver?: () => ReturnType<typeof resolveCodexBinary>,
   *   spawnFn?: typeof spawn,
   *   execFileFn?: typeof execFile,
   *   now?: () => number,
   *   getProvider?: () => string | null,
   *   requestTimeoutMs?: number,
   *   cacheTtlMs?: number,
   * }} [opts]
   */
  constructor(opts = {}) {
    this.resolver = opts.resolver || resolveCodexBinary;
    this.spawnFn = opts.spawnFn || spawn;
    this.execFileFn = opts.execFileFn || execFile;
    this.now = opts.now || Date.now;
    this.getProvider = opts.getProvider || (() => null);
    this.requestTimeoutMs = opts.requestTimeoutMs || DEFAULT_RPC_TIMEOUT_MS;
    this.cacheTtlMs = opts.cacheTtlMs || CACHE_TTL_MS;

    /** @type {import("child_process").ChildProcess | null} */
    this.proc = null;
    this.activeProvider = null;
    this.nextId = 1;
    this.stdoutBuf = "";
    /** @type {Map<number, { resolve: (v: any) => void, reject: (e: any) => void, timer: NodeJS.Timeout }>} */
    this.pending = new Map();
    /** @type {Promise<void> | null} */
    this._initPromise = null;

    /** @type {{ data: any, fetchedAt: number } | null} */
    this._modelsCache = null;
    /** @type {{ data: any, fetchedAt: number, provider: string | null } | null} */
    this._quotaCache = null;
  }

  isRunning() {
    return Boolean(this.proc && !this.proc.killed && this.proc.exitCode === null);
  }

  getCachedModels() {
    return this._modelsCache ? this._modelsCache.data : null;
  }

  /** @param {string} modelId */
  getCachedModelInfo(modelId) {
    return this._modelsCache?.data?.models?.find((model) => model.id === modelId) || null;
  }

  getCachedQuota() {
    return this._quotaCache ? this._quotaCache.data : null;
  }

  _sendLine(obj) {
    if (!this.proc || !this.proc.stdin || !this.proc.stdin.writable) {
      throw new Error("codex app-server process stdin is not writable");
    }
    this.proc.stdin.write(`${JSON.stringify(obj)}\n`, "utf8");
  }

  _rpc(method, params = {}, timeoutMs = this.requestTimeoutMs) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        reject(new Error(`codex app-server RPC timeout for ${method} (${timeoutMs}ms)`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this._sendLine({ jsonrpc: "2.0", id, method, params });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  _handleStdoutChunk(chunk) {
    this.stdoutBuf += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
    let nl;
    while ((nl = this.stdoutBuf.indexOf("\n")) >= 0) {
      const line = this.stdoutBuf.slice(0, nl).trim();
      this.stdoutBuf = this.stdoutBuf.slice(nl + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg && msg.id !== undefined && this.pending.has(msg.id)) {
        const entry = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) {
          const err = new Error(msg.error.message || `App-server error ${msg.error.code}`);
          /** @type {any} */ (err).code = msg.error.code;
          entry.reject(err);
        } else {
          entry.resolve(msg.result);
        }
      }
      // Server-initiated notifications (`method` without pending `id`) are ignored safely.
    }
  }

  _rejectAllPending(reason) {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
      this.pending.delete(id);
    }
  }

  /**
   * Ensure `codex app-server --stdio` is spawned and initialized for the active provider.
   * @param {string | null} [providerOverride]
   */
  async _ensureStarted(providerOverride) {
    const desiredProvider =
      providerOverride !== undefined ? providerOverride || null : this.getProvider() || null;

    if (this.proc && this.activeProvider !== desiredProvider) {
      await this.reset();
    }

    if (this._initPromise && this.isRunning()) {
      return this._initPromise;
    }

    this._initPromise = (async () => {
      const binary = this.resolver();
      if (!binary || !binary.ok) {
        throw new Error(binary?.error || "Codex CLI binary could not be resolved.");
      }

      const args = [...binary.spawnPrefixArgs, "app-server", "--stdio"];
      if (desiredProvider) {
        args.push("-c", `model_provider="${String(desiredProvider)}"`);
      }

      const useShell = Boolean(binary.needsShellFallback);
      const spawnArgs = useShell ? args.slice(0) : args;
      const child = this.spawnFn(binary.spawnCommand, spawnArgs, {
        stdio: ["pipe", "pipe", "pipe"],
        env: mergeLocalNoProxy(process.env),
        shell: useShell,
        windowsHide: true,
      });

      this.proc = child;
      this.activeProvider = desiredProvider;
      this.stdoutBuf = "";

      if (child.stdout) {
        child.stdout.on("data", (c) => this._handleStdoutChunk(c));
      }
      if (child.stderr) {
        child.stderr.on("data", () => {
          // Swallow diagnostic logs cleanly; avoid polluting parent stderr
        });
      }
      child.once("exit", (code) => {
        if (this.proc === child) {
          this.proc = null;
          this._initPromise = null;
          this._rejectAllPending(`codex app-server exited (code ${code})`);
        }
      });
      child.once("error", (err) => {
        if (this.proc === child) {
          this.proc = null;
          this._initPromise = null;
          this._rejectAllPending(`codex app-server error: ${err.message}`);
        }
      });

      await this._rpc("initialize", {
        clientInfo: { name: "codex-conductor", version: "0.8.0" },
        capabilities: {},
      });
      this._sendLine({ jsonrpc: "2.0", method: "initialized", params: {} });
    })();

    try {
      await this._initPromise;
    } catch (err) {
      await this.close();
      throw err;
    }
  }

  /**
   * Fetch available Codex models via `model/list` (60s cache).
   * @param {{ forceRefresh?: boolean, provider?: string | null }} [opts]
   */
  async listModels(opts = {}) {
    const provider = opts.provider !== undefined ? opts.provider : this.getProvider();
    const nowMs = this.now();
    if (
      !opts.forceRefresh &&
      this._modelsCache &&
      this.activeProvider === (provider || null) &&
      nowMs - this._modelsCache.fetchedAt < this.cacheTtlMs
    ) {
      return this._modelsCache.data;
    }

    try {
      await this._ensureStarted(provider);
      const res = await this._rpc("model/list", {});
      const rows = Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : [];
      const models = rows.map((m) => ({
        id: String(m.id || m.model || ""),
        displayName: String(m.displayName || m.display_name || m.id || m.model || ""),
        description: String(m.description || ""),
        hidden: Boolean(m.hidden),
        reasoningEfforts: Array.isArray(m.supportedReasoningEfforts || m.supported_reasoning_efforts)
          ? (m.supportedReasoningEfforts || m.supported_reasoning_efforts)
              .map((r) => String(r.reasoningEffort || r.reasoning_effort || r))
              .filter(Boolean)
          : [],
        defaultReasoningEffort: m.defaultReasoningEffort || m.default_reasoning_effort || null,
        isDefault: Boolean(m.isDefault || m.is_default),
        ...normalizeModelServiceTiers(m),
        source: "codex",
      }));
      const out = {
        ok: true,
        provider: this.activeProvider,
        models: models.filter((m) => m.id),
        cachedAt: new Date(nowMs).toISOString(),
      };
      this._modelsCache = { data: out, fetchedAt: nowMs };
      return out;
    } catch (err) {
      return {
        ok: false,
        provider: provider || null,
        models: [],
        error: err.message || String(err),
        cachedAt: new Date(nowMs).toISOString(),
      };
    }
  }

  /**
   * Read official Codex 5h & weekly rate limits via `account/rateLimits/read` (60s cache).
   * Returns `{ ok: true, available: false, reason }` gracefully when using custom relays/API keys.
   * @param {{ forceRefresh?: boolean, provider?: string | null }} [opts]
   */
  async readRateLimits(opts = {}) {
    const nowMs = this.now();
    const provider = opts.provider !== undefined ? opts.provider : this.getProvider();
    if (
      !opts.forceRefresh &&
      this._quotaCache &&
      this._quotaCache.provider === (provider || null) &&
      nowMs - this._quotaCache.fetchedAt < this.cacheTtlMs
    ) {
      return this._quotaCache.data;
    }

    try {
      await this._ensureStarted(provider);
      const res = await this._rpc("account/rateLimits/read", {});
      const normalized = normalizeRateLimitsResponse(res);
      const out = {
        ok: true,
        available: true,
        ...normalized,
        cachedAt: new Date(nowMs).toISOString(),
      };
      this._quotaCache = { data: out, fetchedAt: nowMs, provider: provider || null };
      return out;
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      const isAuthMissing = /auth|login|not logged|required|unsupported/i.test(msg);
      const out = {
        ok: isAuthMissing,
        available: false,
        reason: msg,
        cachedAt: new Date(nowMs).toISOString(),
      };
      if (isAuthMissing) {
        this._quotaCache = { data: out, fetchedAt: nowMs, provider: provider || null };
      }
      return out;
    }
  }

  /**
   * List persistent Codex threads via `thread/list`.
   * @param {{ limit?: number, archived?: boolean, provider?: string | null }} [opts]
   */
  async listThreads(opts = {}) {
    try {
      const provider = opts.provider !== undefined ? opts.provider : this.getProvider();
      await this._ensureStarted(provider);
      const limit = Math.max(1, Math.min(100, Number(opts.limit || 30)));
      const archived = typeof opts.archived === "boolean" ? opts.archived : false;
      const res = await this._rpc("thread/list", { limit, archived });
      const rows = Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : [];
      const threads = rows.map((th) => ({
        threadId: String(th.id || th.threadId || th.sessionId || ""),
        preview: String(th.preview || ""),
        modelProvider: th.modelProvider || th.model_provider || null,
        model: th.model || null,
        reasoningEffort: th.reasoningEffort || th.reasoning_effort || null,
        createdAt: th.createdAt || th.created_at || null,
        updatedAt: th.updatedAt || th.updated_at || null,
        status: th.status && typeof th.status === "object" ? th.status.type || "unknown" : String(th.status || "unknown"),
        ephemeral: Boolean(th.ephemeral),
        cwd: th.cwd || th.path || null,
      }));
      return { ok: true, threads: threads.filter((t) => t.threadId) };
    } catch (err) {
      return { ok: false, threads: [], error: err.message || String(err) };
    }
  }

  /**
   * Archive a Codex thread via `thread/archive`.
   * @param {string} threadId
   */
  async archiveThread(threadId) {
    const id = String(threadId || "").trim();
    if (!id) throw new Error("threadId is required to archive a thread.");
    await this._ensureStarted();
    await this._rpc("thread/archive", { threadId: id });
    return { ok: true, threadId: id };
  }

  async reset() {
    this._modelsCache = null;
    this._quotaCache = null;
    await this.close();
  }

  async close() {
    const child = this.proc;
    this.proc = null;
    this._initPromise = null;
    this.activeProvider = null;
    this._rejectAllPending("codex app-server closed");

    if (!child || child.exitCode !== null) return;
    if (process.platform === "win32" && child.pid) {
      await new Promise((resolve) => {
        this.execFileFn(
          "taskkill",
          ["/PID", String(child.pid), "/T", "/F"],
          { windowsHide: true, timeout: 4000 },
          () => resolve()
        );
      });
      return;
    }
    try {
      child.kill("SIGTERM");
    } catch {
      // Ignore already exited
    }
  }
}

module.exports = {
  AppServerClient,
  normalizeRateLimitsResponse,
};
