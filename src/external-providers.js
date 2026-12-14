// @ts-check
"use strict";

const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");
const { atomicWriteFileSync, withFileLockSync } = require("./file-lock");

const PROVIDER_PRESETS = Object.freeze({
  deepseek: {
    id: "deepseek",
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-reasoner",
    models: ["deepseek-reasoner", "deepseek-chat"],
  },
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openai/o3-mini",
    models: ["openai/o3-mini", "deepseek/deepseek-r1"],
  },
  ollama: {
    id: "ollama",
    name: "Ollama (Local)",
    baseUrl: "http://127.0.0.1:11434/v1",
    defaultModel: "qwen2.5-coder:32b",
    models: ["qwen2.5-coder:32b", "deepseek-r1:32b"],
  },
  "openai-compat": {
    id: "openai-compat",
    name: "OpenAI-Compatible Relay",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4.1",
    models: ["gpt-4.1", "o3-mini"],
  },
});

const VALID_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/**
 * Mask an API key for UI/model-visible output without leaking secrets.
 * @param {string} key
 * @returns {string}
 */
function maskApiKey(key) {
  const raw = String(key || "").trim();
  if (!raw) return "";
  if (raw.length <= 6) return `***${raw.slice(-2)}`;
  return `${raw.slice(0, 3)}***${raw.slice(-4)}`;
}

/**
 * Measure raw TCP loopback connect latency in ms (zero HTTP/credential overhead).
 * @param {string} host
 * @param {number} port
 * @param {number} [timeoutMs]
 * @returns {Promise<{ listening: boolean, latencyMs: number | null }>}
 */
function probeTcpLatency(host, port, timeoutMs = 1200) {
  return new Promise((resolve) => {
    if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) {
      resolve({ listening: false, latencyMs: null });
      return;
    }
    const start = Date.now();
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      resolve({ listening: ok, latencyMs: ok ? Math.max(1, Date.now() - start) : null });
    };
    const socket = net.createConnection({ host, port });
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => {
      socket.destroy();
      finish(true);
    });
    socket.once("timeout", () => {
      socket.destroy();
      finish(false);
    });
    socket.once("error", () => {
      socket.destroy();
      finish(false);
    });
  });
}

function normalizeBaseUrl(rawUrl) {
  const s = String(rawUrl || "").trim().replace(/\/+$/, "");
  let parsed;
  try {
    parsed = new URL(s);
  } catch {
    throw new Error(`Invalid provider baseUrl (must start with http:// or https://): ${rawUrl}`);
  }
  if (
    !["http:", "https:"].includes(parsed.protocol) ||
    !parsed.hostname ||
    parsed.username ||
    parsed.password
  ) {
    throw new Error(`Invalid provider baseUrl (must start with http:// or https://): ${rawUrl}`);
  }
  return s;
}

/**
 * Atomic, secret-hygienic store + HTTP client for external OpenAI-compatible providers
 * (DeepSeek, OpenRouter, Ollama, or third-party relays).
 */
class ExternalProviderStore {
  /**
   * @param {{ dataDir?: string, fetchFn?: typeof fetch, now?: () => number, lockTimeoutMs?: number, isPidAliveFn?: (pid: number) => boolean }} [opts]
   */
  constructor(opts = {}) {
    this.dataDir = path.resolve(
      opts.dataDir || path.join(os.homedir(), ".gemini", "codex-conductor-data")
    );
    this.providersPath = path.join(this.dataDir, "providers.json");
    this.providersLockPath = path.join(this.dataDir, "providers.json.lock");
    this.fetchFn = opts.fetchFn || globalThis.fetch;
    this.now = opts.now || Date.now;
    this.lockTimeoutMs = typeof opts.lockTimeoutMs === "number" ? opts.lockTimeoutMs : 5000;
    this.isPidAliveFn = opts.isPidAliveFn;
    /** @type {any[]} */
    this.providers = [];
    this.load();
  }

  load() {
    this.providers = this._readDiskProviders();
  }

  _readDiskProviders() {
    if (!fs.existsSync(this.providersPath)) return [];
    try {
      const raw = JSON.parse(fs.readFileSync(this.providersPath, "utf8"));
      return Array.isArray(raw) ? raw : Array.isArray(raw?.providers) ? raw.providers : [];
    } catch {
      return [];
    }
  }

  _persist(providers = this.providers) {
    atomicWriteFileSync(this.providersPath, JSON.stringify({ providers }, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
  }

  _sanitize(entry) {
    const rawKey = String(entry.apiKey || "").trim();
    return {
      id: entry.id,
      name: entry.name,
      baseUrl: entry.baseUrl,
      enabled: Boolean(entry.enabled),
      defaultModel: entry.defaultModel || "",
      models: Array.isArray(entry.models) ? entry.models.slice() : [],
      hasApiKey: Boolean(rawKey),
      apiKeyPreview: maskApiKey(rawKey),
      lastLatencyMs: typeof entry.lastLatencyMs === "number" ? entry.lastLatencyMs : null,
      lastCheckedAt: entry.lastCheckedAt || null,
      lastError: entry.lastError || null,
    };
  }

  /** Return all configured external providers with raw secrets stripped. */
  listSanitized() {
    return this.providers.map((p) => this._sanitize(p));
  }

  getRaw(id) {
    return this.providers.find((p) => p.id === String(id || "").trim()) || null;
  }

  /**
   * Add or update an external provider. Omitting `apiKey` preserves any previously saved key only when
   * the normalized `baseUrl` origin is unchanged (changing origin clears the saved key).
   * @param {Record<string, any>} input
   */
  upsert(input) {
    if (!input || typeof input !== "object") {
      throw new Error("Provider configuration object is required.");
    }
    const id = String(input.id || "").trim().toLowerCase();
    if (!VALID_ID_RE.test(id)) {
      throw new Error("Provider id must match ^[a-z0-9][a-z0-9_-]{0,31}$");
    }
    const name = String(input.name || id).trim();
    const baseUrl = normalizeBaseUrl(input.baseUrl);
    return withFileLockSync(this.providersLockPath, () => {
      const latest = this._readDiskProviders();
      const existingIdx = latest.findIndex((p) => p.id === id);
      const existing = existingIdx >= 0 ? latest[existingIdx] : null;

      const apiKeyInput = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
      const sameOrigin = (() => {
        if (!existing || !existing.baseUrl) return false;
        try {
          return new URL(baseUrl).origin === new URL(existing.baseUrl).origin;
        } catch {
          return false;
        }
      })();
      const apiKey = apiKeyInput ? apiKeyInput : (sameOrigin ? (existing?.apiKey || "") : "");
      const defaultModel = String(
        input.defaultModel !== undefined ? input.defaultModel : (existing?.defaultModel || "")
      ).trim();
      const models = Array.isArray(input.models)
        ? input.models.map((m) => String(m).trim()).filter(Boolean)
        : (existing?.models || (defaultModel ? [defaultModel] : []));
      const enabled =
        typeof input.enabled === "boolean" ? input.enabled : (existing ? Boolean(existing.enabled) : true);

      const record = {
        id,
        name,
        baseUrl,
        apiKey,
        enabled,
        defaultModel,
        models: Array.from(new Set(models)).slice(0, 100),
        configRevision: Number(existing?.configRevision || 0) + 1,
        lastLatencyMs: existing?.lastLatencyMs ?? null,
        lastCheckedAt: existing?.lastCheckedAt ?? null,
        lastError: existing?.lastError ?? null,
      };

      if (existingIdx >= 0) latest[existingIdx] = record;
      else latest.push(record);
      this._persist(latest);
      this.providers = latest;
      return this._sanitize(record);
    }, { timeoutMs: this.lockTimeoutMs, isPidAliveFn: this.isPidAliveFn, purpose: "external providers" });
  }

  setEnabled(id, enabled) {
    return withFileLockSync(this.providersLockPath, () => {
      const latest = this._readDiskProviders();
      const entry = latest.find((p) => p.id === String(id || "").trim());
      if (!entry) {
        this.providers = latest;
        throw new Error(`Unknown external provider: ${id}`);
      }
      entry.enabled = Boolean(enabled);
      this._persist(latest);
      this.providers = latest;
      return this._sanitize(entry);
    }, { timeoutMs: this.lockTimeoutMs, isPidAliveFn: this.isPidAliveFn, purpose: "external providers" });
  }

  remove(id) {
    return withFileLockSync(this.providersLockPath, () => {
      const latest = this._readDiskProviders();
      const next = latest.filter((p) => p.id !== String(id || "").trim());
      const removed = next.length !== latest.length;
      if (removed) this._persist(next);
      this.providers = next;
      return removed;
    }, { timeoutMs: this.lockTimeoutMs, isPidAliveFn: this.isPidAliveFn, purpose: "external providers" });
  }

  /**
   * Perform an HTTP request with `redirect: "manual"`, blocking any cross-origin redirect so neither
   * `Authorization` headers nor `POST` prompt bodies can ever be sent to an unsaved origin.
   * Allows up to `maxRedirects` same-origin hops.
   * @param {string} url
   * @param {Record<string, any>} init
   * @param {number} [maxRedirects]
   */
  async _fetchSameOriginOnly(url, init, maxRedirects = 3) {
    const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
    let currentUrl = url;
    let currentInit = { ...init, redirect: "manual" };
    const origin = new URL(url).origin;

    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const res = await this.fetchFn(currentUrl, currentInit);
      if (!res || typeof res.status !== "number" || !REDIRECT_STATUSES.has(res.status)) {
        return res;
      }
      const location =
        res.headers && typeof res.headers.get === "function"
          ? res.headers.get("location")
          : res.headers && typeof res.headers === "object"
            ? res.headers.location || res.headers.Location
            : null;
      if (res.body && typeof res.body.cancel === "function") {
        await res.body.cancel().catch(() => {});
      }
      if (!location) {
        throw new Error(`External provider returned HTTP ${res.status} redirect without Location header.`);
      }
      let nextUrl;
      try {
        nextUrl = new URL(String(location), currentUrl);
      } catch {
        throw new Error(`External provider returned invalid redirect Location: ${String(location)}`);
      }
      if (nextUrl.origin !== origin) {
        throw new Error(
          `External provider cross-origin redirect blocked (${origin} -> ${nextUrl.origin}). Save the target origin explicitly to allow requests.`
        );
      }
      if (hop >= maxRedirects) {
        throw new Error(`External provider exceeded maximum same-origin redirects (${maxRedirects}).`);
      }
      currentUrl = nextUrl.toString();
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && String(currentInit.method || "GET").toUpperCase() === "POST")) {
        const nextHeaders = { ...(currentInit.headers || {}) };
        delete nextHeaders["Content-Type"];
        delete nextHeaders["content-type"];
        currentInit = { ...currentInit, method: "GET", headers: nextHeaders, body: undefined, redirect: "manual" };
      }
    }
    throw new Error(`External provider exceeded maximum same-origin redirects (${maxRedirects}).`);
  }

  /**
   * Probe `GET <baseUrl>/models`, measure latency in ms, and cache discovered model IDs.
   * @param {string} id
   * @param {{ timeoutMs?: number }} [opts]
   */
  async pingProvider(id, opts = {}) {
    if (fs.existsSync(this.providersPath)) {
      this.providers = this._readDiskProviders();
    }
    const entry = this.getRaw(id);
    if (!entry) throw new Error(`Unknown external provider: ${id}`);
    const providerSnapshot = { ...entry, models: Array.isArray(entry.models) ? entry.models.slice() : [] };
    if (typeof this.fetchFn !== "function") {
      throw new Error("Global fetch() is unavailable in this Node runtime.");
    }

    const timeoutMs = Math.max(500, Number(opts.timeoutMs || 6000));
    const started = this.now();
    const url = `${providerSnapshot.baseUrl.replace(/\/+$/, "")}/models`;
    /** @type {Record<string, string>} */
    const headers = { Accept: "application/json" };
    if (providerSnapshot.apiKey) headers.Authorization = `Bearer ${providerSnapshot.apiKey}`;

    let outcome;
    try {
      const res = await this._fetchSameOriginOnly(url, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });
      const latencyMs = Math.max(1, this.now() - started);
      if (!res.ok) {
        const bodyText = await res.text().catch(() => "");
        const errMsg = `HTTP ${res.status} ${res.statusText}${bodyText ? `: ${bodyText.slice(0, 180)}` : ""}`;
        outcome = { ok: false, latencyMs, lastLatencyMs: latencyMs, checkedAt: new Date(this.now()).toISOString(), error: errMsg, discovered: null };
      } else {
        const json = await res.json();
        const rows = Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [];
        const discovered = rows
          .map((m) => String(m?.id || m?.name || "").trim())
          .filter(Boolean)
          .slice(0, 100);
        outcome = { ok: true, latencyMs, lastLatencyMs: latencyMs, checkedAt: new Date(this.now()).toISOString(), error: null, discovered };
      }
    } catch (err) {
      const latencyMs = Math.max(1, this.now() - started);
      const errMsg = err && err.message ? err.message : String(err);
      outcome = { ok: false, latencyMs, lastLatencyMs: null, checkedAt: new Date(this.now()).toISOString(), error: errMsg, discovered: null };
    }

    const provider = withFileLockSync(this.providersLockPath, () => {
      const latest = this._readDiskProviders();
      const index = latest.findIndex((p) => p.id === providerSnapshot.id);
      const probeModels =
        outcome.ok && Array.isArray(outcome.discovered) && outcome.discovered.length > 0
          ? Array.from(new Set(outcome.discovered))
          : providerSnapshot.models.slice();
      let resultProvider = {
        ...providerSnapshot,
        models: probeModels,
        defaultModel: providerSnapshot.defaultModel || probeModels[0] || "",
        lastLatencyMs: outcome.lastLatencyMs,
        lastCheckedAt: outcome.checkedAt,
        lastError: outcome.error,
      };
      if (index >= 0) {
        const current = latest[index];
        const unchangedConfig =
          current.baseUrl === providerSnapshot.baseUrl &&
          Number(current.configRevision || 0) === Number(providerSnapshot.configRevision || 0);
        if (unchangedConfig) {
          resultProvider = { ...current };
          if (outcome.ok && outcome.discovered.length > 0) {
            resultProvider.models = Array.from(new Set(outcome.discovered));
            if (!resultProvider.defaultModel) resultProvider.defaultModel = resultProvider.models[0];
          }
          resultProvider.lastLatencyMs = outcome.lastLatencyMs;
          resultProvider.lastCheckedAt = outcome.checkedAt;
          resultProvider.lastError = outcome.error;
          latest[index] = resultProvider;
          this._persist(latest);
        }
      }
      this.providers = latest;
      return this._sanitize(resultProvider);
    }, { timeoutMs: this.lockTimeoutMs, isPidAliveFn: this.isPidAliveFn, purpose: "external providers" });
    const result = {
      ok: outcome.ok,
      latencyMs: outcome.latencyMs,
      modelsCount: provider.models?.length || 0,
      models: Array.isArray(provider.models) ? provider.models.slice() : [],
      provider,
    };
    if (!outcome.ok) result.error = outcome.error;
    return result;
  }

  /** List `<providerId>/<modelId>` choices across enabled external providers. */
  listAllExternalModels() {
    const out = [];
    for (const p of this.providers) {
      if (!p.enabled) continue;
      const modelIds = Array.from(new Set([p.defaultModel, ...(p.models || [])].filter(Boolean)));
      for (const modelId of modelIds) {
        out.push({
          id: `${p.id}/${modelId}`,
          modelId,
          providerId: p.id,
          providerName: p.name,
          displayName: `${p.name}: ${modelId}`,
          source: "external",
        });
      }
    }
    return out;
  }

  /**
   * Return true if `<providerId>/<modelId>` belongs to any configured external provider
   * (whether currently enabled or disabled), preventing external IDs from being sent to Codex CLI.
   * @param {string | undefined | null} modelString
   */
  isExternalModelId(modelString) {
    const raw = String(modelString || "").trim();
    const slash = raw.indexOf("/");
    if (slash <= 0 || slash >= raw.length - 1) return false;
    const providerId = raw.slice(0, slash).toLowerCase();
    return this.providers.some((p) => p.id === providerId);
  }

  /**
   * Resolve `<providerId>/<modelId>` to an enabled external provider, or `null` if handled by Codex.
   * @param {string | undefined | null} modelString
   */
  resolveModelRoute(modelString) {
    const raw = String(modelString || "").trim();
    const slash = raw.indexOf("/");
    if (slash <= 0 || slash >= raw.length - 1) return null;
    const providerId = raw.slice(0, slash).toLowerCase();
    const modelId = raw.slice(slash + 1).trim();
    const provider = this.providers.find((p) => p.id === providerId && p.enabled);
    if (!provider) return null;
    return { provider, modelId };
  }

  /**
   * Execute a read-only chat completion against an OpenAI-compatible external endpoint.
   * @param {{
   *   provider: any,
   *   modelId: string,
   *   systemPrompt?: string,
   *   userPrompt: string,
   *   timeoutMs?: number,
   *   signal?: AbortSignal,
   * }} opts
   */
  async chatCompletion(opts) {
    if (typeof this.fetchFn !== "function") {
      throw new Error("Global fetch() is unavailable in this Node runtime.");
    }
    const { provider, modelId, systemPrompt, userPrompt } = opts;
    const timeoutMs = Math.max(1000, Number(opts.timeoutMs || 120000));
    const url = `${provider.baseUrl.replace(/\/+$/, "")}/chat/completions`;
    /** @type {Record<string, string>} */
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json",
    };
    if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;

    const messages = [];
    if (systemPrompt && systemPrompt.trim()) {
      messages.push({ role: "system", content: systemPrompt.trim() });
    }
    messages.push({ role: "user", content: userPrompt });

    const started = this.now();
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const callerSignal = opts.signal;
    let signal = timeoutSignal;
    let cleanupSignals = () => {};
    if (callerSignal) {
      if (typeof AbortSignal.any === "function") {
        signal = AbortSignal.any([timeoutSignal, callerSignal]);
      } else {
        const controller = new AbortController();
        const relayAbort = (source) => {
          if (!controller.signal.aborted) controller.abort(source.reason);
        };
        const onTimeout = () => relayAbort(timeoutSignal);
        const onCallerAbort = () => relayAbort(callerSignal);
        if (timeoutSignal.aborted) onTimeout();
        else timeoutSignal.addEventListener("abort", onTimeout, { once: true });
        if (callerSignal.aborted) onCallerAbort();
        else callerSignal.addEventListener("abort", onCallerAbort, { once: true });
        signal = controller.signal;
        cleanupSignals = () => {
          timeoutSignal.removeEventListener("abort", onTimeout);
          callerSignal.removeEventListener("abort", onCallerAbort);
        };
      }
    }
    try {
      const res = await this._fetchSameOriginOnly(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ model: modelId, messages }),
        signal,
      });
      const latencyMs = Math.max(1, this.now() - started);

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        throw new Error(
          `External provider ${provider.id} returned HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 300)}` : ""}`
        );
      }

      const data = await res.json();
      const choiceMsg = data?.choices?.[0]?.message || {};
      const content = String(choiceMsg.content || choiceMsg.reasoning_content || "");
      const rawUsage = data?.usage || {};
      const inputTokens = Number(rawUsage.prompt_tokens || 0);
      const cachedInputTokens = Number(rawUsage.prompt_tokens_details?.cached_tokens || 0);
      const outputTokens = Number(rawUsage.completion_tokens || 0);

      return {
        content,
        model: String(data?.model || modelId),
        usage: { inputTokens, cachedInputTokens, outputTokens },
        latencyMs,
      };
    } finally {
      cleanupSignals();
    }
  }
}

module.exports = {
  ExternalProviderStore,
  PROVIDER_PRESETS,
  maskApiKey,
  probeTcpLatency,
};
