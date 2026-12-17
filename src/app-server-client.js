// @ts-check
"use strict";

const { spawn, execFile } = require("child_process");
const { StringDecoder } = require("string_decoder");
const { resolveCodexBinary } = require("./codex-resolver");
const { normalizeModelServiceTiers } = require("./service-tier");
const { assertProviderName, assertSafeShellFallbackArgs, sliceTailCharsSafe } = require("./validate");
const { stripEnvKey } = require("./process-control");
const { DYNAMIC_PROVIDER_ENV_KEY } = require("./external-providers");
const VERSION = require("./version");

const CACHE_TTL_MS = 60 * 1000;
const DEFAULT_RPC_TIMEOUT_MS = 8000;
const MAX_STDERR_RING_BYTES = 8 * 1024;
const STDERR_PENDING_OVERLAP_CHARS = 512;

/**
 * Redact bearer tokens and API key prefixes (e.g. `sk-...`, `Bearer ...`) before exposing diagnostic stderr.
 * @param {string} text
 * @returns {string}
 */
function redactSecrets(text) {
  return String(text || "")
    .replace(/\bBearer\s+(?!Bearer(?:\s|$))[^\s"'`]+/gi, "Bearer [REDACTED]")
    .replace(/\bsk-[A-Za-z0-9_-]{4,}/g, "sk-[REDACTED]");
}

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
    this.maxStderrBytes =
      typeof opts.maxStderrBytes === "number" && Number.isFinite(opts.maxStderrBytes) && Math.floor(opts.maxStderrBytes) >= 1
        ? Math.floor(opts.maxStderrBytes)
        : MAX_STDERR_RING_BYTES;

    /** @type {import("child_process").ChildProcess | null} */
    this.proc = null;
    this.activeProvider = null;
    this.nextId = 1;
    this.stdoutBuf = "";
    this._stdoutDecoder = new StringDecoder("utf8");
    /** @type {Buffer} */
    this._stderrBuf = Buffer.alloc(0);
    this._stderrPending = "";
    /** @type {null | "sk" | "bearer_tok"} */
    this._stderrDiscardSecretMode = null;
    this._stderrDecoder = new StringDecoder("utf8");
    this._stderrTruncated = false;
    /** @type {Map<number, { resolve: (v: any) => void, reject: (e: any) => void, timer: NodeJS.Timeout }>} */
    this.pending = new Map();
    /** @type {Promise<void> | null} */
    this._initPromise = null;
    /** @type {Promise<void>} */
    this._operationTail = Promise.resolve();
    this._operationEpoch = 0;
    this._procGen = 0;

    /** @type {{ data: any, fetchedAt: number, provider: string | null } | null} */
    this._modelsCache = null;
    /** @type {{ data: any, fetchedAt: number, provider: string | null } | null} */
    this._quotaCache = null;
  }

  isRunning() {
    return Boolean(this.proc && !this.proc.killed && this.proc.exitCode === null);
  }

  getCachedModels() {
    return this._modelsCache?.provider === (this.getProvider() || null) ? this._modelsCache.data : null;
  }

  /** @param {string} modelId */
  getCachedModelInfo(modelId) {
    return this.getCachedModels()?.models?.find((model) => model.id === modelId) || null;
  }

  getCachedQuota() {
    return this._quotaCache?.provider === (this.getProvider() || null) ? this._quotaCache.data : null;
  }

  /** @param {string} text */
  _pushRedactedStderrBytes(text) {
    if (!text) return;
    const buf = Buffer.from(redactSecrets(text), "utf8");
    if (buf.length === 0) return;
    const combined = this._stderrBuf.length === 0 ? buf : Buffer.concat([this._stderrBuf, buf]);
    if (combined.length > this.maxStderrBytes) {
      this._stderrBuf = Buffer.from(combined.subarray(combined.length - this.maxStderrBytes));
      this._stderrTruncated = true;
    } else {
      this._stderrBuf = combined;
    }
  }

  /** @param {Buffer | string} chunk */
  _appendStderr(chunk) {
    let str = Buffer.isBuffer(chunk) ? this._stderrDecoder.write(chunk) : String(chunk || "");
    if (!str) return;

    // If an oversized in-progress secret token was already flushed as [REDACTED], discard its remaining continuation bytes
    if (this._stderrDiscardSecretMode === "sk") {
      const m = /^[A-Za-z0-9_-]+/.exec(str);
      if (m) str = str.slice(m[0].length);
      if (!str) return;
      this._stderrDiscardSecretMode = null;
    } else if (this._stderrDiscardSecretMode === "bearer_tok") {
      const m = /^[^\s"'`]+/.exec(str);
      if (m) str = str.slice(m[0].length);
      if (!str) return;
      this._stderrDiscardSecretMode = null;
    }

    this._stderrPending += str;
    // Flush complete lines immediately after redacting so chunk-spanning secrets are never stored raw
    const lastNl = this._stderrPending.lastIndexOf("\n");
    if (lastNl >= 0) {
      let complete = this._stderrPending.slice(0, lastNl + 1);
      let remainder = this._stderrPending.slice(lastNl + 1);
      const trailingBearerAcrossNl = /\bBearer\s+$/i.exec(complete);
      if (trailingBearerAcrossNl) {
        // Preserve trailing `Bearer<ws/nl>` in pending so a credential on the next line/chunk is still redacted
        remainder = complete.slice(trailingBearerAcrossNl.index) + remainder;
        complete = complete.slice(0, trailingBearerAcrossNl.index);
      }
      this._stderrPending = remainder;
      if (complete) this._pushRedactedStderrBytes(complete);
    }

    // Bound unterminated long lines while keeping raw unredacted trailing token state
    if (this._stderrPending.length > STDERR_PENDING_OVERLAP_CHARS * 4) {
      const p = this._stderrPending;

      // Case 1: Ends with `Bearer<spaces>` (potentially >2KB whitespace before a token) -> collapse whitespace to "Bearer "
      const trailingBearerWs = /\bBearer\s+$/i.exec(p);
      if (trailingBearerWs) {
        if (trailingBearerWs.index > 0) {
          this._pushRedactedStderrBytes(p.slice(0, trailingBearerWs.index));
        }
        this._stderrPending = "Bearer ";
        return;
      }

      // Case 2: Ends with an active `Bearer <token>` -> measure candidate token length independently of separator
      // whitespace so partial second `Bearer` markers (<=6 chars) stay raw in pending while oversized (>512) tokens discard
      const trailingBearerTok = /\bBearer(\s+)((?!Bearer(?:\s|$))[^\s"'`]+)$/i.exec(p);
      if (trailingBearerTok) {
        if (trailingBearerTok.index > 0) {
          this._pushRedactedStderrBytes(p.slice(0, trailingBearerTok.index));
        }
        const tok = trailingBearerTok[2];
        if (tok.length <= STDERR_PENDING_OVERLAP_CHARS) {
          this._stderrPending = `Bearer ${tok}`;
        } else {
          this._pushRedactedStderrBytes("Bearer [REDACTED]");
          this._stderrPending = "";
          this._stderrDiscardSecretMode = "bearer_tok";
        }
        return;
      }

      // Case 3: Split at the last whitespace/quote delimiter if the trailing incomplete token is short (keeps raw token intact for next chunk)
      let lastDelim = -1;
      for (let i = p.length - 1; i >= 0; i -= 1) {
        if (/[\s"'`]/.test(p[i])) {
          lastDelim = i;
          break;
        }
      }
      if (lastDelim >= 0 && p.length - (lastDelim + 1) <= STDERR_PENDING_OVERLAP_CHARS) {
        this._pushRedactedStderrBytes(p.slice(0, lastDelim + 1));
        this._stderrPending = p.slice(lastDelim + 1);
        return;
      }

      // Case 4: Oversized delimiter-free trailing token; check for trailing `sk-...` secret before slicing raw tail
      const trailingSk = /\bsk-[A-Za-z0-9_-]{4,}$/.exec(p);
      if (trailingSk) {
        if (trailingSk.index > 0) {
          this._pushRedactedStderrBytes(p.slice(0, trailingSk.index));
        }
        this._pushRedactedStderrBytes("sk-[REDACTED]");
        this._stderrPending = "";
        this._stderrDiscardSecretMode = "sk";
        return;
      }

      // Long non-whitespace run: keep 16 raw trailing UTF-16 code units for partial "Bearer"/"sk-" prefixes,
      // adjusting `cut` so we never split inside a `sk-...` token (e.g. `sk-SECRET&v=1` or `sk-SECRET.`) or UTF-16 surrogate pair
      let cut = p.length - 16;
      const skScan = /\bsk-[A-Za-z0-9_-]*/g;
      let skMatch;
      while ((skMatch = skScan.exec(p)) !== null) {
        const start = skMatch.index;
        const end = start + skMatch[0].length;
        if (start < cut && end > cut) {
          cut = end < p.length ? end : start;
          break;
        }
      }
      if (cut > 0 && cut < p.length) {
        const code = p.charCodeAt(cut);
        if (code >= 0xdc00 && code <= 0xdfff) cut -= 1;
      }
      this._pushRedactedStderrBytes(p.slice(0, cut));
      this._stderrPending = p.slice(cut);
    }
  }

  /**
   * Return the redacted trailing stderr captured from the app-server ring buffer.
   * Discards any leading partial record after ring eviction so truncated credential prefixes cannot leak suffixes.
   * @param {number} [maxChars]
   * @returns {string}
   */
  getStderrTail(maxChars = 2000) {
    const limitChars =
      typeof maxChars === "number" && Number.isFinite(maxChars) && Math.floor(maxChars) >= 1
        ? Math.floor(maxChars)
        : 2000;
    const hasBuf = Boolean(this._stderrBuf && this._stderrBuf.length > 0);
    const hasPending = Boolean(this._stderrPending);
    if (!hasBuf && !hasPending) return "";

    let bufText = "";
    if (hasBuf) {
      let startIdx = 0;
      if (this._stderrTruncated) {
        while (startIdx < this._stderrBuf.length && (this._stderrBuf[startIdx] & 0xc0) === 0x80) {
          startIdx += 1;
        }
      }
      bufText = this._stderrBuf.subarray(startIdx).toString("utf8");
      if (this._stderrTruncated) {
        // Prefer starting on a clean line boundary when another line follows; for a single oversized (>8 KB)
        // record ending in `\n`, retain its redacted UTF-8-safe suffix instead of discarding the entire tail.
        const firstNl = bufText.indexOf("\n");
        if (firstNl >= 0 && firstNl < bufText.length - 1) {
          bufText = bufText.slice(firstNl + 1);
        } else {
          const firstSpace = bufText.search(/[ \t]/);
          if (firstSpace >= 0 && firstSpace < 256 && firstSpace < bufText.length - 1) {
            bufText = bufText.slice(firstSpace + 1);
          }
        }
      }
    }

    const decoded = redactSecrets(bufText + this._stderrPending);
    return sliceTailCharsSafe(decoded, limitChars);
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

  _handleStdoutChunk(chunk, decoder = this._stdoutDecoder) {
    this.stdoutBuf += Buffer.isBuffer(chunk) ? decoder.write(chunk) : String(chunk);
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
    return this._runSerialized((epoch) => this._ensureStartedUnlocked(providerOverride, epoch));
  }

  /**
   * Serialize provider transitions and provider-sensitive RPCs so one operation
   * cannot switch the shared app-server process while another operation uses it.
   * @template T
   * @param {(epoch: number) => Promise<T>} operation
   * @returns {Promise<T>}
   */
  _runSerialized(operation) {
    const epoch = this._operationEpoch;
    const run = () => {
      if (epoch !== this._operationEpoch) {
        throw new Error("codex app-server was closed before this queued operation started");
      }
      return operation(epoch);
    };
    const result = this._operationTail.then(run, run);
    this._operationTail = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }

  async _ensureStartedUnlocked(providerOverride, expectedEpoch) {
    const rawProvider =
      providerOverride !== undefined ? providerOverride : this.getProvider();
    const desiredProvider =
      rawProvider === null || rawProvider === undefined || rawProvider === ""
        ? null
        : assertProviderName(rawProvider);

    if (this.proc && this.activeProvider !== desiredProvider) {
      await this._resetUnlocked();
      if (expectedEpoch !== undefined && expectedEpoch !== this._operationEpoch) {
        throw new Error("codex app-server was closed before this operation started");
      }
    }

    if (this._initPromise && this.isRunning()) {
      const initChild = this.proc;
      await this._initPromise;
      if (expectedEpoch !== undefined && expectedEpoch !== this._operationEpoch) {
        await this._closeNow(initChild);
        throw new Error("codex app-server was closed before this operation started");
      }
      return;
    }

    this._initPromise = (async () => {
      const binary = this.resolver();
      if (!binary || !binary.ok) {
        throw new Error(binary?.error || "Codex CLI binary could not be resolved.");
      }

      const args = [...binary.spawnPrefixArgs, "app-server", "--stdio"];
      if (desiredProvider) {
        args.push("-c", `model_provider="${desiredProvider}"`);
      }

      const useShell = Boolean(binary.needsShellFallback);
      if (useShell) {
        assertSafeShellFallbackArgs(args.slice((binary.spawnPrefixArgs || []).length));
      }
      const isCmdWrapper =
        process.platform === "win32" &&
        /(?:^|[\\/])cmd(?:\.exe)?$/i.test(String(binary.spawnCommand || ""));
      const appEnv = mergeLocalNoProxy(process.env);
      stripEnvKey(appEnv, DYNAMIC_PROVIDER_ENV_KEY, process.platform);
      const child = this.spawnFn(binary.spawnCommand, args, {
        stdio: ["pipe", "pipe", "pipe"],
        env: appEnv,
        shell: useShell && !isCmdWrapper,
        windowsHide: true,
      });

      this.proc = child;
      this._procGen += 1;
      const procGen = this._procGen;
      this.activeProvider = desiredProvider;
      this.stdoutBuf = "";
      const stdoutDecoder = new StringDecoder("utf8");
      this._stdoutDecoder = stdoutDecoder;
      this._stderrBuf = Buffer.alloc(0);
      this._stderrPending = "";
      this._stderrDiscardSecretMode = null;
      this._stderrDecoder = new StringDecoder("utf8");
      this._stderrTruncated = false;

      child.stdin?.on("error", (err) => {
        if (this.proc !== child) return;
        this._rejectAllPending(`codex app-server stdin error: ${err.message}`);
        void this._closeNow(child).catch(() => {});
      });
      if (child.stdout) {
        child.stdout.on("data", (c) => {
          if (this._procGen === procGen) this._handleStdoutChunk(c, stdoutDecoder);
        });
        child.stdout.once("end", () => {
          if (this._procGen !== procGen) return;
          const trailing = stdoutDecoder.end();
          if (trailing) this._handleStdoutChunk(trailing, stdoutDecoder);
        });
      }
      if (child.stderr) {
        child.stderr.on("data", (c) => {
          if (this._procGen === procGen) this._appendStderr(c);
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
        clientInfo: { name: "codex-conductor", version: VERSION },
        capabilities: {},
      });
      this._sendLine({ jsonrpc: "2.0", method: "initialized", params: {} });
    })();

    const initChild = this.proc;
    try {
      await this._initPromise;
      if (expectedEpoch !== undefined && expectedEpoch !== this._operationEpoch) {
        if (initChild) await this._closeNow(initChild);
        throw new Error("codex app-server was closed before this operation started");
      }
    } catch (err) {
      if (initChild) await this._closeNow(initChild);
      throw err;
    }
  }

  /**
   * Fetch available Codex models via `model/list` (60s cache).
   * @param {{ forceRefresh?: boolean, provider?: string | null }} [opts]
   */
  async listModels(opts = {}) {
    const provider = opts.provider !== undefined ? opts.provider : this.getProvider();
    const initialNowMs = this.now();
    const desiredProvider = provider || null;
    if (
      !opts.forceRefresh &&
      this._modelsCache &&
      this._modelsCache.provider === desiredProvider &&
      initialNowMs - this._modelsCache.fetchedAt < this.cacheTtlMs
    ) {
      return this._modelsCache.data;
    }

    try {
      return await this._runSerialized(async (epoch) => {
        const nowMs = this.now();
        if (
          !opts.forceRefresh &&
          this._modelsCache &&
          this._modelsCache.provider === desiredProvider &&
          nowMs - this._modelsCache.fetchedAt < this.cacheTtlMs
        ) {
          return this._modelsCache.data;
        }
        await this._ensureStartedUnlocked(provider, epoch);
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
        const fetchedAt = this.now();
        const out = {
          ok: true,
          provider: this.activeProvider,
          models: models.filter((m) => m.id),
          cachedAt: new Date(fetchedAt).toISOString(),
        };
        this._modelsCache = { data: out, fetchedAt, provider: this.activeProvider };
        return out;
      });
    } catch (err) {
      return {
        ok: false,
        provider: provider || null,
        models: [],
        error: err.message || String(err),
        cachedAt: new Date(this.now()).toISOString(),
      };
    }
  }

  /**
   * Read official Codex 5h & weekly rate limits via `account/rateLimits/read` (60s cache).
   * Returns `{ ok: true, available: false, reason }` gracefully when using custom relays/API keys.
   * @param {{ forceRefresh?: boolean, provider?: string | null }} [opts]
   */
  async readRateLimits(opts = {}) {
    const initialNowMs = this.now();
    const provider = opts.provider !== undefined ? opts.provider : this.getProvider();
    let desiredProvider = null;
    try {
      desiredProvider =
        provider === null || provider === undefined || provider === ""
          ? null
          : assertProviderName(provider);
    } catch (validationErr) {
      return {
        ok: false,
        available: false,
        reason: validationErr && validationErr.message ? validationErr.message : String(validationErr),
        cachedAt: new Date(this.now()).toISOString(),
      };
    }
    if (
      !opts.forceRefresh &&
      this._quotaCache &&
      this._quotaCache.provider === desiredProvider &&
      initialNowMs - this._quotaCache.fetchedAt < this.cacheTtlMs
    ) {
      return this._quotaCache.data;
    }

    let started = false;
    try {
      return await this._runSerialized(async (epoch) => {
        const nowMs = this.now();
        if (
          !opts.forceRefresh &&
          this._quotaCache &&
          this._quotaCache.provider === desiredProvider &&
          nowMs - this._quotaCache.fetchedAt < this.cacheTtlMs
        ) {
          return this._quotaCache.data;
        }
        await this._ensureStartedUnlocked(desiredProvider, epoch);
        started = true;
        const res = await this._rpc("account/rateLimits/read", {});
        const normalized = normalizeRateLimitsResponse(res);
        const fetchedAt = this.now();
        const out = {
          ok: true,
          available: true,
          ...normalized,
          cachedAt: new Date(fetchedAt).toISOString(),
        };
        this._quotaCache = { data: out, fetchedAt, provider: desiredProvider };
        return out;
      });
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      const isAuthMissing = started && /auth|login|not logged|required|unsupported/i.test(msg);
      const out = {
        ok: isAuthMissing,
        available: false,
        reason: msg,
        cachedAt: new Date(this.now()).toISOString(),
      };
      if (isAuthMissing) {
        this._quotaCache = { data: out, fetchedAt: this.now(), provider: desiredProvider };
      }
      return out;
    }
  }

  /**
   * List persistent Codex threads via `thread/list`.
   * @param {{ limit?: number, archived?: boolean, provider?: string | null }} [opts]
   */
  async listThreads(opts = {}) {
    const provider = opts.provider !== undefined ? opts.provider : this.getProvider();
    try {
      return await this._runSerialized(async (epoch) => {
        await this._ensureStartedUnlocked(provider, epoch);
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
      });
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
    const provider = this.getProvider();
    return this._runSerialized(async (epoch) => {
      await this._ensureStartedUnlocked(provider, epoch);
      await this._rpc("thread/archive", { threadId: id });
      return { ok: true, threadId: id };
    });
  }

  async reset() {
    return this._runSerialized(() => this._resetUnlocked());
  }

  async _resetUnlocked() {
    this._modelsCache = null;
    this._quotaCache = null;
    this._stderrBuf = Buffer.alloc(0);
    this._stderrPending = "";
    /** @type {null | "sk" | "bearer_tok"} */
    this._stderrDiscardSecretMode = null;
    this._stderrDecoder = new StringDecoder("utf8");
    this._stderrTruncated = false;
    await this._closeNow();
  }

  async close() {
    this._operationEpoch += 1;
    const closePromise = this._closeNow();
    this._operationTail = Promise.allSettled([this._operationTail, closePromise]).then(() => undefined);
    await closePromise;
  }

  async _closeNow(expectedChild = null) {
    const child = this.proc;
    if (expectedChild && child !== expectedChild) return;
    this._procGen += 1;
    this.proc = null;
    this._initPromise = null;
    this.activeProvider = null;
    this._rejectAllPending("codex app-server closed");

    if (!child || child.exitCode !== null) return;
    if (process.platform === "win32" && child.pid) {
      /** @type {{ ok: boolean, code: any, detail: string }} */
      const tk = await new Promise((resolve) => {
        this.execFileFn(
          "taskkill",
          ["/PID", String(child.pid), "/T", "/F"],
          { windowsHide: true, timeout: 4000 },
          (err, stdout, stderr) => {
            if (!err) {
              resolve({ ok: true, code: 0, detail: "" });
              return;
            }
            resolve({
              ok: false,
              code: /** @type {any} */ (err).code ?? null,
              detail: String(stderr || stdout || err.message || "").trim(),
            });
          }
        );
      });
      if (!tk.ok && child.exitCode === null && child.signalCode == null) {
        let fallbackErr = null;
        try {
          child.kill("SIGKILL");
        } catch (killErr) {
          if (!(killErr && /** @type {any} */ (killErr).code === "ESRCH")) {
            fallbackErr =
              killErr && /** @type {any} */ (killErr).message
                ? /** @type {any} */ (killErr).message
                : String(killErr);
          }
        }
        if (tk.code !== 128 || fallbackErr) {
          const msg = `[codex-conductor] app-server Windows taskkill failed for pid ${child.pid} (code=${tk.code ?? "err"}): ${tk.detail || "unknown error"}${fallbackErr ? `; fallback kill failed: ${fallbackErr}` : "; attempted direct child.kill fallback"}\n`;
          this._appendStderr(msg);
          try {
            process.stderr.write(msg);
          } catch {
            // Ignore stderr write failure
          }
        }
      }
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
  redactSecrets,
  MAX_STDERR_RING_BYTES,
};
