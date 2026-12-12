// @ts-check
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const DEFAULT_RELEASE_API_URL = "https://api.github.com/repos/xiangsi-max/antigravity-codex-conductor/releases/latest";
const DEFAULT_RELEASES_PAGE_URL = "https://github.com/xiangsi-max/antigravity-codex-conductor/releases";
const DEFAULT_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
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
  /** @param {{ dataDir: string, currentVersion: string, env?: Record<string, string | undefined>, fetchFn?: typeof globalThis.fetch, now?: () => number, cacheTtlMs?: number, timeoutMs?: number, releaseApiUrl?: string }} opts */
  constructor(opts) {
    this.dataDir = opts.dataDir;
    this.cachePath = path.join(opts.dataDir, "update-check.json");
    this.currentVersion = opts.currentVersion;
    this.env = opts.env || process.env;
    this.fetchFn = opts.fetchFn === undefined ? globalThis.fetch : opts.fetchFn;
    this.now = opts.now || Date.now;
    this.cacheTtlMs = opts.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.releaseApiUrl = opts.releaseApiUrl || DEFAULT_RELEASE_API_URL;
    /** @type {{ latestVersion: string | null, releaseUrl: string | null, releaseName: string | null, publishedAt: string | null, checkedAt: string | null, checkedAtMs: number | null } | null} */
    this.cache = null;
    this.lastError = false;
    this.backoffAt = null;
    this.inFlight = null;
    this.controller = null;
    this.timer = null;
    this.rejectAbort = null;
  }

  isDisabled() {
    return isUpdateCheckDisabled(this.env);
  }

  _readCache() {
    if (this.cache) return this.cache;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.cachePath, "utf8"));
      if (!parsed || typeof parsed !== "object" || typeof parsed.checkedAtMs !== "number") return null;
      this.cache = {
        latestVersion: normalizeVersion(parsed.latestVersion),
        releaseUrl: safeHttpsUrl(parsed.releaseUrl),
        releaseName: typeof parsed.releaseName === "string" ? parsed.releaseName : null,
        publishedAt: typeof parsed.publishedAt === "string" ? parsed.publishedAt : null,
        checkedAt: typeof parsed.checkedAt === "string" ? parsed.checkedAt : null,
        checkedAtMs: parsed.checkedAtMs,
      };
      return this.cache;
    } catch {
      return null;
    }
  }

  _state(fromCache = false) {
    if (this.isDisabled()) {
      return { currentVersion: this.currentVersion, latestVersion: null, updateAvailable: false, releaseUrl: null, releaseName: null, publishedAt: null, checkedAt: null, fromCache: false, disabled: true, status: "disabled" };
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
    };
  }

  getCachedState() {
    return this._state(false);
  }

  isCacheFresh() {
    const checkedAtMs = this._readCache()?.checkedAtMs;
    if (typeof checkedAtMs !== "number") return false;
    const currentTime = this.now();
    return currentTime >= checkedAtMs && currentTime - checkedAtMs < this.cacheTtlMs;
  }

  _persist() {
    if (!this.cache) return;
    let tmpPath;
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      tmpPath = path.join(this.dataDir, `update-check.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`);
      fs.writeFileSync(tmpPath, JSON.stringify(this.cache, null, 2), "utf8");
      try {
        fs.renameSync(tmpPath, this.cachePath);
      } catch (error) {
        const code = error && /** @type {NodeJS.ErrnoException} */ (error).code;
        if (["EPERM", "EBUSY", "EACCES"].includes(code || "")) {
          fs.copyFileSync(tmpPath, this.cachePath);
          try { fs.unlinkSync(tmpPath); } catch { /* Ignore temp cleanup failure. */ }
        } else {
          try { fs.unlinkSync(tmpPath); } catch { /* Ignore temp cleanup failure. */ }
        }
      }
    } catch {
      if (tmpPath) {
        try { fs.unlinkSync(tmpPath); } catch { /* Ignore temp cleanup failure. */ }
      }
    }
  }

  /** @param {{ force?: boolean, timeoutMs?: number }} [options] */
  check(options = {}) {
    if (this.isDisabled()) return Promise.resolve(this._state(false));
    if (!options.force && this.isCacheFresh()) return Promise.resolve(this._state(true));
    if (!options.force && this.backoffAt !== null && this.now() >= this.backoffAt && this.now() - this.backoffAt < this.cacheTtlMs) {
      this.lastError = true;
      return Promise.resolve(this._state(true));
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
      if (!response.ok) return this._fail();
      const data = await Promise.race([response.json(), abortPromise]);
      const latestVersion = data && data.draft !== true ? normalizeVersion(data.tag_name) : null;
      if (!latestVersion) return this._fail();
      const checkedAtMs = this.now();
      this.cache = {
        latestVersion,
        releaseUrl: safeHttpsUrl(data.html_url) || DEFAULT_RELEASES_PAGE_URL,
        releaseName: typeof data.name === "string" && data.name ? data.name : data.tag_name,
        publishedAt: typeof data.published_at === "string" ? data.published_at : null,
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
    if (this.isDisabled() || this.isCacheFresh()) return null;
    return this.check({ force: false }).catch(() => this.getCachedState());
  }

  abort() {
    if (!this.controller) return;
    this.controller.abort();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.rejectAbort) this.rejectAbort(new Error("Update check aborted"));
  }
}

module.exports = {
  DEFAULT_RELEASE_API_URL,
  DEFAULT_RELEASES_PAGE_URL,
  DEFAULT_CACHE_TTL_MS,
  DEFAULT_TIMEOUT_MS,
  DISABLE_ENV_VAR,
  isUpdateCheckDisabled,
  normalizeVersion,
  compareVersions,
  UpdateChecker,
};
