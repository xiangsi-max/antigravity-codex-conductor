// @ts-check
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { atomicWriteFileSync } = require("./file-lock");

const DEFAULT_RELEASE_API_URL = "https://api.github.com/repos/xiangsi-max/antigravity-codex-conductor/releases/latest";
const DEFAULT_RELEASE_REDIRECT_URL = "https://github.com/xiangsi-max/antigravity-codex-conductor/releases/latest";
const DEFAULT_RELEASES_PAGE_URL = "https://github.com/xiangsi-max/antigravity-codex-conductor/releases";
const DEFAULT_INTERVAL_HOURS = 6;
const MIN_INTERVAL_HOURS = 0;
const MAX_INTERVAL_HOURS = 168;
const DEFAULT_CACHE_TTL_MS = DEFAULT_INTERVAL_HOURS * 60 * 60 * 1000;
const DEFAULT_MIN_AUTO_REFRESH_DELAY_MS = 1000;
const MAX_TIMER_DELAY_MS = 2_147_483_000;
const DEFAULT_TIMEOUT_MS = 4000;
const DISABLE_ENV_VAR = "CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK";
const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

/** @param {Record<string, string | undefined>} [env] @returns {boolean} */
function isUpdateCheckDisabled(env = process.env) {
  return ["1", "true", "yes", "on"].includes(String(env[DISABLE_ENV_VAR] || "").trim().toLowerCase());
}

/** @param {unknown} value @returns {string | null} */
function normalizeVersion(value) {
  if (typeof value !== "string") return null;
  let version = value.trim().replace(/^[vV]/, "").split("+", 1)[0];
  if (!VERSION_PATTERN.test(version)) return null;
  const prerelease = version.indexOf("-");
  if (prerelease >= 0) {
    const identifiers = version.slice(prerelease + 1).split(".");
    if (identifiers.some((part) => /^\d+$/.test(part) && part.length > 1 && part[0] === "0")) return null;
  }
  return version;
}

/** @param {string} version @returns {number[]} */
function versionParts(version) {
  const match = VERSION_PATTERN.exec(version);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : [];
}

/** @param {string} version @returns {string | null} */
function prereleaseOf(version) {
  const index = version.indexOf("-");
  return index < 0 ? null : version.slice(index + 1);
}

/** @param {string} left @param {string} right @returns {number} */
function comparePrerelease(left, right) {
  const leftParts = left.split(".");
  const rightParts = right.split(".");
  for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index += 1) {
    if (leftParts[index] === undefined) return -1;
    if (rightParts[index] === undefined) return 1;
    const leftNumeric = /^\d+$/.test(leftParts[index]);
    const rightNumeric = /^\d+$/.test(rightParts[index]);
    if (leftNumeric && rightNumeric) {
      const difference = Number(leftParts[index]) - Number(rightParts[index]);
      if (difference !== 0) return Math.sign(difference);
    } else if (leftNumeric !== rightNumeric) {
      return leftNumeric ? -1 : 1;
    } else if (leftParts[index] !== rightParts[index]) {
      return leftParts[index] < rightParts[index] ? -1 : 1;
    }
  }
  return 0;
}

/** @param {unknown} a @param {unknown} b @returns {number | null} */
function compareVersions(a, b) {
  const normalizedA = normalizeVersion(a);
  const normalizedB = normalizeVersion(b);
  if (!normalizedA || !normalizedB) return null;
  const partsA = versionParts(normalizedA);
  const partsB = versionParts(normalizedB);
  for (let index = 0; index < 3; index += 1) {
    if (partsA[index] !== partsB[index]) return partsA[index] > partsB[index] ? 1 : -1;
  }
  const prereleaseA = prereleaseOf(normalizedA);
  const prereleaseB = prereleaseOf(normalizedB);
  if (prereleaseA === null || prereleaseB === null) {
    return prereleaseA === prereleaseB ? 0 : prereleaseA === null ? 1 : -1;
  }
  return comparePrerelease(prereleaseA, prereleaseB);
}

function safeHttpsUrl(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return /^https:\/\//i.test(trimmed) ? trimmed : null;
}

class UpdateChecker {
  /** @param {{ dataDir: string, currentVersion: string, env?: Record<string, string | undefined>, fetchFn?: typeof globalThis.fetch, now?: () => number, cacheTtlMs?: number, intervalHours?: number, getIntervalHours?: () => number, minAutoRefreshDelayMs?: number, timeoutMs?: number, releaseApiUrl?: string, releaseFallbackUrl?: string | null }} opts */
  constructor(opts) {
    this.dataDir = opts.dataDir;
    this.cachePath = path.join(opts.dataDir, "update-check.json");
    this.currentVersion = opts.currentVersion;
    this.env = opts.env || process.env;
    this.fetchFn = opts.fetchFn === undefined ? globalThis.fetch : opts.fetchFn;
    this.now = opts.now || Date.now;
    this._explicitCacheTtlMs = opts.cacheTtlMs;
    this.intervalHours = opts.intervalHours;
    this.getIntervalHoursFn = typeof opts.getIntervalHours === "function" ? opts.getIntervalHours : null;
    this.minAutoRefreshDelayMs =
      typeof opts.minAutoRefreshDelayMs === "number" &&
      Number.isFinite(opts.minAutoRefreshDelayMs) &&
      opts.minAutoRefreshDelayMs >= 0
        ? opts.minAutoRefreshDelayMs
        : DEFAULT_MIN_AUTO_REFRESH_DELAY_MS;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.releaseApiUrl = opts.releaseApiUrl || DEFAULT_RELEASE_API_URL;
    this.releaseFallbackUrl =
      opts.releaseFallbackUrl !== undefined
        ? opts.releaseFallbackUrl
        : (this.releaseApiUrl === DEFAULT_RELEASE_API_URL ? DEFAULT_RELEASE_REDIRECT_URL : null);
    /** @type {{ latestVersion: string | null, releaseUrl: string | null, releaseName: string | null, publishedAt: string | null, checkedAt: string | null, checkedAtMs: number | null } | null} */
    this.cache = null;
    /** @type {number | null} */
    this._cacheMtimeMs = null;
    /** @type {number | null} */
    this._cacheSize = null;
    this.lastError = false;
    this.backoffAt = null;
    this.inFlight = null;
    this.controller = null;
    this.timer = null;
    this.rejectAbort = null;
    this._autoRefreshActive = false;
    /** @type {NodeJS.Timeout | null} */
    this.autoRefreshTimer = null;
  }

  isDisabled() {
    return isUpdateCheckDisabled(this.env);
  }

  getIntervalHours() {
    let raw;
    try {
      raw = this.getIntervalHoursFn ? this.getIntervalHoursFn() : this.intervalHours;
    } catch {
      return DEFAULT_INTERVAL_HOURS;
    }
    return typeof raw === "number" &&
      Number.isInteger(raw) &&
      raw >= MIN_INTERVAL_HOURS &&
      raw <= MAX_INTERVAL_HOURS
      ? raw
      : DEFAULT_INTERVAL_HOURS;
  }

  getCacheTtlMs() {
    if (this._explicitCacheTtlMs !== undefined) return this._explicitCacheTtlMs;
    const intervalHours = this.getIntervalHours();
    return intervalHours === MIN_INTERVAL_HOURS
      ? Infinity
      : intervalHours * 60 * 60 * 1000;
  }

  _readCache() {
    let stat;
    try {
      stat = fs.statSync(this.cachePath);
    } catch {
      return this.cache;
    }
    if (this.cache && this._cacheMtimeMs === stat.mtimeMs && this._cacheSize === stat.size) {
      return this.cache;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.cachePath, "utf8"));
      if (!parsed || typeof parsed !== "object" || typeof parsed.checkedAtMs !== "number") {
        return this.cache;
      }
      const hadPriorDiskRead = this._cacheMtimeMs !== null;
      this.cache = {
        latestVersion: normalizeVersion(parsed.latestVersion),
        releaseUrl: safeHttpsUrl(parsed.releaseUrl),
        releaseName: typeof parsed.releaseName === "string" ? parsed.releaseName : null,
        publishedAt: typeof parsed.publishedAt === "string" ? parsed.publishedAt : null,
        checkedAt: typeof parsed.checkedAt === "string" ? parsed.checkedAt : null,
        checkedAtMs: parsed.checkedAtMs,
      };
      this._cacheMtimeMs = stat.mtimeMs;
      this._cacheSize = stat.size;
      if (
        (this.backoffAt !== null && parsed.checkedAtMs > this.backoffAt) ||
        (hadPriorDiskRead && this.backoffAt === null)
      ) {
        this.lastError = false;
        this.backoffAt = null;
      }
      return this.cache;
    } catch {
      return this.cache;
    }
  }

  _state(fromCache = false) {
    const disabled = this.isDisabled();
    const intervalHours = this.getIntervalHours();
    const autoCheckEnabled = !disabled && intervalHours > MIN_INTERVAL_HOURS;
    if (disabled) {
      return { currentVersion: this.currentVersion, latestVersion: null, updateAvailable: false, releaseUrl: null, releaseName: null, publishedAt: null, checkedAt: null, fromCache: false, disabled: true, status: "disabled", intervalHours, autoCheckEnabled: false };
    }
    const cache = this._readCache();
    const comparison = cache?.latestVersion ? compareVersions(cache.latestVersion, this.currentVersion) : null;
    const updateAvailable = comparison === 1;
    return {
      currentVersion: this.currentVersion,
      latestVersion: cache?.latestVersion || null,
      updateAvailable,
      releaseUrl: cache?.releaseUrl || null,
      releaseName: cache?.releaseName || null,
      publishedAt: cache?.publishedAt || null,
      checkedAt: cache?.checkedAt || null,
      fromCache,
      disabled: false,
      status: this.lastError ? "error" : !cache ? "idle" : updateAvailable ? "update-available" : "up-to-date",
      intervalHours,
      autoCheckEnabled,
    };
  }

  getCachedState() {
    return this._state(false);
  }

  isCacheFresh() {
    const checkedAtMs = this._readCache()?.checkedAtMs;
    if (typeof checkedAtMs !== "number") return false;
    const ttlMs = this.getCacheTtlMs();
    if (typeof ttlMs !== "number" || Number.isNaN(ttlMs)) return false;
    const currentTime = this.now();
    return currentTime >= checkedAtMs && currentTime - checkedAtMs < ttlMs;
  }

  _persist() {
    if (!this.cache) return;
    try {
      atomicWriteFileSync(this.cachePath, JSON.stringify(this.cache, null, 2), { encoding: "utf8" });
      try {
        const stat = fs.statSync(this.cachePath);
        this._cacheMtimeMs = stat.mtimeMs;
        this._cacheSize = stat.size;
      } catch {
        // Keep the previous tracking metadata; the next read will reload if needed.
      }
    } catch {
      // Cache writes are best-effort and must never fail an update check.
    }
  }

  /** @param {{ force?: boolean, timeoutMs?: number }} [options] */
  check(options = {}) {
    if (this.isDisabled()) return Promise.resolve(this._state(false));
    const force = options.force === true;
    if (!force) {
      if (this._explicitCacheTtlMs === undefined && this.getIntervalHours() === MIN_INTERVAL_HOURS) {
        return Promise.resolve(this._state(true));
      }
      if (this.isCacheFresh()) return Promise.resolve(this._state(true));
      const now = this.now();
      const ttlMs = this.getCacheTtlMs();
      if (this.backoffAt !== null && now >= this.backoffAt && now - this.backoffAt < ttlMs) {
        this.lastError = true;
        return Promise.resolve(this._state(true));
      }
    }
    if (this.inFlight) return this.inFlight;
    this.inFlight = this._performCheck(options.timeoutMs).finally(() => {
      this.inFlight = null;
      this.controller = null;
      this.rejectAbort = null;
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
    });
    return this.inFlight;
  }

  _isRateLimitedResponse(response) {
    if (!response) return false;
    if (response.status === 429) return true;
    if (response.status !== 403) return false;
    const headers = response.headers;
    if (!headers || typeof headers.get !== "function") return false;
    return headers.get("x-ratelimit-remaining") === "0" || Boolean(headers.get("retry-after"));
  }

  async _fetchReleaseViaRedirect(controller, abortPromise) {
    if (!this.releaseFallbackUrl) return null;
    const fallbackRes = await Promise.race([
      this.fetchFn(this.releaseFallbackUrl, {
        method: "HEAD",
        redirect: "manual",
        headers: { "User-Agent": `antigravity-codex-conductor/${this.currentVersion}` },
        signal: controller.signal,
      }),
      abortPromise,
    ]);
    if (!fallbackRes || fallbackRes.status < 300 || fallbackRes.status >= 400) return null;
    const rawLocation = fallbackRes.headers && typeof fallbackRes.headers.get === "function"
      ? fallbackRes.headers.get("location")
      : null;
    if (!rawLocation) return null;
    let baseUrl;
    let resolvedUrl;
    try {
      baseUrl = new URL(this.releaseFallbackUrl);
      resolvedUrl = new URL(rawLocation, baseUrl);
    } catch {
      return null;
    }
    if (resolvedUrl.protocol !== "https:" || resolvedUrl.origin !== baseUrl.origin) return null;
    const tagMatch = resolvedUrl.pathname.match(/\/releases\/tag\/([^/?#]+)$/);
    if (!tagMatch) return null;
    let rawTag;
    try {
      rawTag = decodeURIComponent(tagMatch[1]);
    } catch {
      return null;
    }
    const latestVersion = normalizeVersion(rawTag);
    if (!latestVersion) return null;
    return {
      latestVersion,
      releaseUrl: resolvedUrl.href,
      releaseName: rawTag,
      publishedAt: null,
    };
  }

  async _performCheck(timeoutMs) {
    if (typeof this.fetchFn !== "function") return this._fail();
    const controller = new AbortController();
    this.controller = controller;
    const requestTimeout = timeoutMs ?? this.timeoutMs;
    const abortPromise = new Promise((_, reject) => { this.rejectAbort = reject; });
    this.timer = setTimeout(() => {
      controller.abort();
      if (this.rejectAbort) this.rejectAbort(new Error("Update check timed out"));
    }, requestTimeout);
    this.timer.unref?.();
    try {
      const response = await Promise.race([
        this.fetchFn(this.releaseApiUrl, {
          method: "GET",
          headers: { Accept: "application/vnd.github+json", "User-Agent": `antigravity-codex-conductor/${this.currentVersion}` },
          signal: controller.signal,
        }),
        abortPromise,
      ]);
      let releaseInfo = null;
      if (response && response.ok) {
        const data = await Promise.race([response.json(), abortPromise]);
        const latestVersion = data && data.draft !== true ? normalizeVersion(data.tag_name) : null;
        if (latestVersion) {
          releaseInfo = {
            latestVersion,
            releaseUrl: safeHttpsUrl(data.html_url) || DEFAULT_RELEASES_PAGE_URL,
            releaseName: typeof data.name === "string" && data.name ? data.name : data.tag_name,
            publishedAt: typeof data.published_at === "string" ? data.published_at : null,
          };
        }
      } else if (this._isRateLimitedResponse(response)) {
        releaseInfo = await this._fetchReleaseViaRedirect(controller, abortPromise);
      }
      if (!releaseInfo) return this._fail();
      const checkedAtMs = this.now();
      this.cache = {
        ...releaseInfo,
        checkedAt: new Date(checkedAtMs).toISOString(),
        checkedAtMs,
      };
      this.lastError = false;
      this.backoffAt = null;
      this._persist();
      return this._state(false);
    } catch {
      return this._fail();
    }
  }

  _fail() {
    this.lastError = true;
    this.backoffAt = this.now();
    return this._state(false);
  }

  triggerBackgroundCheck() {
    if (
      this.isDisabled() ||
      (this._explicitCacheTtlMs === undefined && this.getIntervalHours() === MIN_INTERVAL_HOURS) ||
      this.isCacheFresh()
    ) {
      return null;
    }
    return this.check({ force: false }).catch(() => this.getCachedState());
  }

  startAutoRefresh() {
    this._autoRefreshActive = true;
    return this._scheduleNextAutoRefresh(true);
  }

  rescheduleAutoRefresh() {
    if (this.autoRefreshTimer) {
      clearTimeout(this.autoRefreshTimer);
      this.autoRefreshTimer = null;
    }
    if (this._autoRefreshActive) return this._scheduleNextAutoRefresh(true);
    return null;
  }

  stopAutoRefresh() {
    this._autoRefreshActive = false;
    if (this.autoRefreshTimer) {
      clearTimeout(this.autoRefreshTimer);
      this.autoRefreshTimer = null;
    }
  }

  _scheduleNextAutoRefresh(allowImmediate) {
    if (this.autoRefreshTimer) {
      clearTimeout(this.autoRefreshTimer);
      this.autoRefreshTimer = null;
    }
    if (!this._autoRefreshActive || this.isDisabled()) return null;
    const ttlMs = this.getCacheTtlMs();
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) return null;

    const now = this.now();
    const cache = this._readCache();
    const checkedAtMs = typeof cache?.checkedAtMs === "number" ? cache.checkedAtMs : null;
    const cacheFresh =
      checkedAtMs !== null && now >= checkedAtMs && now - checkedAtMs < ttlMs;
    const backoffAt = typeof this.backoffAt === "number" ? this.backoffAt : null;
    const inBackoff =
      backoffAt !== null && now >= backoffAt && now - backoffAt < ttlMs;

    if (!cacheFresh && !inBackoff && allowImmediate) {
      const pending = this.check({ force: false }).catch(() => this.getCachedState());
      return pending.finally(() => {
        if (this._autoRefreshActive) this._scheduleNextAutoRefresh(false);
      });
    }

    let remainingMs = ttlMs;
    if (cacheFresh && checkedAtMs !== null) {
      remainingMs = checkedAtMs + ttlMs - now;
    } else if (inBackoff && backoffAt !== null) {
      remainingMs = backoffAt + ttlMs - now;
    }
    const delayMs = Math.min(
      MAX_TIMER_DELAY_MS,
      Math.max(this.minAutoRefreshDelayMs, Math.max(0, remainingMs))
    );
    this.autoRefreshTimer = setTimeout(() => {
      this.autoRefreshTimer = null;
      if (this._autoRefreshActive) this._scheduleNextAutoRefresh(true);
    }, delayMs);
    this.autoRefreshTimer.unref?.();
    return this.autoRefreshTimer;
  }

  abort() {
    this.stopAutoRefresh();
    if (!this.controller) return;
    this.controller.abort();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.rejectAbort) this.rejectAbort(new Error("Update check aborted"));
  }
}

module.exports = {
  DEFAULT_RELEASE_API_URL,
  DEFAULT_RELEASE_REDIRECT_URL,
  DEFAULT_RELEASES_PAGE_URL,
  DEFAULT_CACHE_TTL_MS,
  DEFAULT_INTERVAL_HOURS,
  MIN_INTERVAL_HOURS,
  MAX_INTERVAL_HOURS,
  DEFAULT_TIMEOUT_MS,
  DISABLE_ENV_VAR,
  isUpdateCheckDisabled,
  normalizeVersion,
  compareVersions,
  UpdateChecker,
};
