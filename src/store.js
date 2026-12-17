// @ts-check
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { isRecord } = require("./json-data-file");
const { validateSavedServiceTier } = require("./service-tier");
const { assertProviderName, normalizeReasoningEffort, sliceTailCharsSafe } = require("./validate");
const { withFileLockSync, isPidAlive, atomicWriteFileSync } = require("./file-lock");

const MAX_STORED_TASKS = 200;
const MAX_DELETED_TOMBSTONES = 500;
const DEFAULT_LOG_MAX_BYTES = 2 * 1024 * 1024; // 2 MB
const DEFAULT_EVENTS_LIMIT = 500;
const DEFAULT_UPDATE_CHECK_INTERVAL_HOURS = 6;
const MIN_UPDATE_CHECK_INTERVAL_HOURS = 0;
const MAX_UPDATE_CHECK_INTERVAL_HOURS = 168;
const TERMINAL_STATES = new Set(["completed", "failed", "cancelled", "interrupted"]);

class ConflictError extends Error {
  /**
   * @param {string} message
   * @param {{ field?: string, expectedVersion?: number, currentVersion?: number }} [meta]
   */
  constructor(message, meta = {}) {
    super(message);
    this.name = "ConflictError";
    this.code = "ECONFLICT";
    this.field = meta.field || null;
    this.expectedVersion = typeof meta.expectedVersion === "number" ? meta.expectedVersion : null;
    this.currentVersion = typeof meta.currentVersion === "number" ? meta.currentVersion : null;
  }
}

function defaultSettingsObject() {
  return {
    preferredProvider: null,
    preferredModel: null,
    preferredModelExternal: false,
    fastModel: null,
    fastModelExternal: false,
    preferredReasoningEffort: null,
    preferredServiceTier: null,
    collaborationEnabled: false,
    defaultEphemeral: false,
    telemetryEnabled: true,
    hideTelemetryContent: false,
    showQuotaBanner: true,
    autoShareSession: true,
    quotaSaverMode: true,
    saveDiffSnapshots: false,
    updateCheckIntervalHours: DEFAULT_UPDATE_CHECK_INTERVAL_HOURS,
  };
}

/** @param {Record<string, any> | null | undefined} s */
function normalizeSettings(s) {
  const raw = s && typeof s === "object" ? s : {};
  const preferredModel =
    typeof raw.preferredModel === "string" && raw.preferredModel.trim()
      ? raw.preferredModel.trim()
      : null;
  const fastModel =
    typeof raw.fastModel === "string" && raw.fastModel.trim()
      ? raw.fastModel.trim()
      : null;
  return {
    preferredProvider:
      typeof raw.preferredProvider === "string" && raw.preferredProvider.trim()
        ? raw.preferredProvider.trim()
        : null,
    preferredModel,
    preferredModelExternal: Boolean(preferredModel && raw.preferredModelExternal),
    fastModel,
    fastModelExternal: Boolean(fastModel && raw.fastModelExternal),
    preferredReasoningEffort:
      typeof raw.preferredReasoningEffort === "string" && raw.preferredReasoningEffort.trim()
        ? raw.preferredReasoningEffort.trim()
        : null,
    preferredServiceTier: (() => {
      try {
        return validateSavedServiceTier(raw.preferredServiceTier);
      } catch {
        return null;
      }
    })(),
    collaborationEnabled: Boolean(raw.collaborationEnabled),
    defaultEphemeral: Boolean(raw.defaultEphemeral),
    telemetryEnabled: typeof raw.telemetryEnabled === "boolean" ? raw.telemetryEnabled : true,
    hideTelemetryContent: Boolean(raw.hideTelemetryContent),
    showQuotaBanner: typeof raw.showQuotaBanner === "boolean" ? raw.showQuotaBanner : true,
    autoShareSession: typeof raw.autoShareSession === "boolean" ? raw.autoShareSession : true,
    quotaSaverMode: typeof raw.quotaSaverMode === "boolean" ? raw.quotaSaverMode : true,
    saveDiffSnapshots: Boolean(raw.saveDiffSnapshots),
    updateCheckIntervalHours:
      typeof raw.updateCheckIntervalHours === "number" &&
      Number.isInteger(raw.updateCheckIntervalHours) &&
      raw.updateCheckIntervalHours >= MIN_UPDATE_CHECK_INTERVAL_HOURS &&
      raw.updateCheckIntervalHours <= MAX_UPDATE_CHECK_INTERVAL_HOURS
        ? raw.updateCheckIntervalHours
        : DEFAULT_UPDATE_CHECK_INTERVAL_HOURS,
  };
}

/**
 * Cap tombstone map to the newest `maxEntries` deletions so state.json stays bounded.
 * @param {Record<string, string>} map
 * @param {number} [maxEntries]
 */
function capTombstones(map, maxEntries = MAX_DELETED_TOMBSTONES) {
  const entries = Object.entries(map || {}).filter(([, ts]) => typeof ts === "string" && ts);
  if (entries.length <= maxEntries) {
    return Object.fromEntries(entries);
  }
  entries.sort((a, b) => Date.parse(a[1] || "0") - Date.parse(b[1] || "0"));
  return Object.fromEntries(entries.slice(-maxEntries));
}

/**
 * Merge a single task record across concurrent instances without regressing terminal states.
 * @param {Record<string, any> | null | undefined} diskTask
 * @param {Record<string, any>} localTask
 */
function mergeTaskRecord(diskTask, localTask) {
  if (!diskTask || typeof diskTask !== "object") return localTask;
  const diskTerminal = TERMINAL_STATES.has(diskTask.status);
  const localTerminal = TERMINAL_STATES.has(localTask.status);
  // Monotonic terminal state invariant: never regress a terminal task back to queued/running
  if (diskTerminal && !localTerminal) return diskTask;
  if (localTerminal && !diskTerminal) return localTask;

  const diskUpdated = Date.parse(diskTask.updatedAt || diskTask.finishedAt || diskTask.createdAt || "0") || 0;
  const localUpdated = Date.parse(localTask.updatedAt || localTask.finishedAt || localTask.createdAt || "0") || 0;
  if (diskUpdated > localUpdated) return diskTask;
  if (localUpdated > diskUpdated) return localTask;

  const diskEvents = Number(diskTask.eventsCount || 0);
  const localEvents = Number(localTask.eventsCount || 0);
  if (diskEvents > localEvents) return diskTask;
  return localTask;
}

/**
 * Return the trailing UTF-8 suffix of `str` that fits strictly within `maxBytes`,
 * skipping any leading UTF-8 continuation bytes (0b10xxxxxx).
 * @param {string} str
 * @param {number} maxBytes
 */
function tailUtf8WithinBytes(str, maxBytes) {
  const buf = Buffer.from(str, "utf8");
  if (buf.length <= maxBytes) return str;
  const slice = buf.subarray(buf.length - maxBytes);
  let startIdx = 0;
  while (startIdx < slice.length && (slice[startIdx] & 0xc0) === 0x80) {
    startIdx += 1;
  }
  return slice.subarray(startIdx).toString("utf8");
}

/**
 * Persistent task and artifact store backed by JSON + per-task directories.
 */
class TaskStore {
  /**
   * @param {{ dataDir?: string, maxTasks?: number, now?: () => number, saveDelayMs?: number, logMaxBytes?: number, lockTimeoutMs?: number, isPidAliveFn?: (pid: number) => boolean, env?: Record<string, string | undefined> }} [opts]
   */
  constructor(opts = {}) {
    this.dataDir = path.resolve(
      opts.dataDir || path.join(os.homedir(), ".gemini", "codex-conductor-data")
    );
    this.tasksDir = path.join(this.dataDir, "tasks");
    this.statePath = path.join(this.dataDir, "state.json");
    this.stateLockPath = path.join(this.dataDir, "state.json.lock");
    this.stateRevPath = path.join(this.dataDir, "state.rev");
    this.maxTasks = opts.maxTasks || MAX_STORED_TASKS;
    this.now = opts.now || Date.now;
    this.env = opts.env || process.env;
    this.lockTimeoutMs = typeof opts.lockTimeoutMs === "number" ? opts.lockTimeoutMs : 5000;
    this.isPidAliveFn = opts.isPidAliveFn;
    const envDelayRaw = this.env.CODEX_CONDUCTOR_SAVE_DELAY_MS;
    const envDelay =
      envDelayRaw !== undefined && String(envDelayRaw).trim() !== ""
        ? Number(envDelayRaw)
        : NaN;
    this.saveDelayMs =
      typeof opts.saveDelayMs === "number" && Number.isFinite(opts.saveDelayMs) && opts.saveDelayMs >= 0
        ? opts.saveDelayMs
        : Number.isFinite(envDelay) && envDelay >= 0
          ? envDelay
          : 400;
    const envLogMaxRaw = this.env.CODEX_CONDUCTOR_LOG_MAX_BYTES;
    const envLogMax =
      envLogMaxRaw !== undefined && String(envLogMaxRaw).trim() !== ""
        ? Number(envLogMaxRaw)
        : NaN;
    this.logMaxBytes =
      typeof opts.logMaxBytes === "number" && Number.isFinite(opts.logMaxBytes) && Math.floor(opts.logMaxBytes) >= 1
        ? Math.floor(opts.logMaxBytes)
        : Number.isFinite(envLogMax) && Math.floor(envLogMax) >= 1
          ? Math.floor(envLogMax)
          : DEFAULT_LOG_MAX_BYTES;
    /** @type {Map<string, number>} */
    this._logSizes = new Map();
    this._dirty = false;
    /** @type {NodeJS.Timeout | null} */
    this._timer = null;
    this._retryDelayMs = 0;
    /** @type {Map<string, string>} */
    this._persistedStatus = new Map();
    /** @type {Set<string>} */
    this._dirtyTaskIds = new Set();
    /** @type {Map<string, string>} */
    this._deletedTaskIds = new Map();
    /** @type {Set<string>} */
    this._pendingDirRemovals = new Set();
    /** @type {Record<string, any>} */
    this._dirtySettingsPatch = Object.create(null);
    /** @type {Record<string, string>} */
    this._deletedTasks = {};
    this._settingsVersion = 0;
    /** @type {Record<string, number>} */
    this._settingsFieldVersions = Object.create(null);
    /** @type {string | null} */
    this._lastDiskNonce = null;
    this._lastDiskSize = -1;
    this._lastDiskMtimeMs = -1;
    this.writeCount = 0;
    /** @type {{ code: string | null, message: string, at: string } | null} */
    this.lastSaveError = null;
    /** @type {{ code: string | null, message: string, at: string } | null} */
    this.stateLoadError = null;
    /** @type {Record<string, any>} */
    this.tasks = {};
    this.settings = defaultSettingsObject();
    this._ensureDirs();
    this.load();
  }

  _ensureDirs() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.tasksDir, { recursive: true });
  }

  /** @returns {number} */
  getSettingsVersion() {
    return this._settingsVersion;
  }

  /** @returns {{ exists: boolean, parsed: Record<string, any> | null, size: number, mtimeMs: number, error: { code: string | null, message: string } | null }} */
  _readDiskStateRaw() {
    try {
      const st = fs.statSync(this.statePath);
      const raw = fs.readFileSync(this.statePath, "utf8");
      const parsed = JSON.parse(raw);
      const invalidField = isRecord(parsed)
        ? ["tasks", "settings", "deletedTasks", "settingsFieldVersions"].find(
            (key) => Object.hasOwn(parsed, key) && !isRecord(parsed[key])
          )
        : null;
      const invalidTask = !invalidField && isRecord(parsed?.tasks) &&
        Object.values(parsed.tasks).some((task) => !isRecord(task));
      if (!isRecord(parsed) || invalidField || invalidTask) {
        return {
          exists: true,
          parsed: null,
          size: st.size,
          mtimeMs: st.mtimeMs,
          error: {
            code: "EINVALIDSTATE",
            message: invalidTask ? "Each state.json task must be an object."
              : invalidField ? `state.json field "${invalidField}" must be an object.` : "state.json must contain a JSON object.",
          },
        };
      }
      return {
        exists: true,
        parsed,
        size: st.size,
        mtimeMs: st.mtimeMs,
        error: null,
      };
    } catch (err) {
      if (/** @type {any} */ (err)?.code === "ENOENT") {
        return { exists: false, parsed: null, size: -1, mtimeMs: -1, error: null };
      }
      return {
        exists: true,
        parsed: null,
        size: -1,
        mtimeMs: -1,
        error: {
          code: (err && /** @type {any} */ (err).code) || "EINVALIDSTATE",
          message: err instanceof SyntaxError ? "Invalid JSON in state.json." : (err && /** @type {any} */ (err).message) || String(err),
        },
      };
    }
  }

  /** @returns {string | null} */
  _readDiskRevNonce() {
    try {
      return fs.readFileSync(this.stateRevPath, "utf8").trim() || null;
    } catch {
      return null;
    }
  }

  /** @param {string} nonce */
  _writeDiskRevNonce(nonce) {
    try {
      fs.writeFileSync(this.stateRevPath, nonce, "utf8");
    } catch {
      // Best-effort fast-path marker; correctness never depends solely on state.rev
    }
  }

  /** @returns {void} */
  load() {
    this._dirtyTaskIds.clear();
    this._deletedTaskIds.clear();
    this._dirtySettingsPatch = Object.create(null);
    this._applyDiskState(this._readDiskStateRaw());
  }

  _applyDiskState(disk) {
    this.stateLoadError = disk.error
      ? { ...disk.error, at: new Date(this.now()).toISOString() }
      : null;
    if (!disk.exists || !disk.parsed) {
      this.tasks = {};
      this.settings = defaultSettingsObject();
      this._persistedStatus.clear();
      this._deletedTasks = {};
      this._settingsVersion = 0;
      this._settingsFieldVersions = Object.create(null);
      this._lastDiskNonce = null;
      this._lastDiskSize = -1;
      this._lastDiskMtimeMs = -1;
      return;
    }

    const parsed = disk.parsed;
    this.tasks = parsed.tasks && typeof parsed.tasks === "object" ? parsed.tasks : {};
    this._persistedStatus = new Map();
    for (const t of Object.values(this.tasks)) {
      if (t && t.taskId) this._persistedStatus.set(t.taskId, t.status);
    }
    this.settings = normalizeSettings(parsed.settings);
    this._deletedTasks =
      parsed.deletedTasks && typeof parsed.deletedTasks === "object"
        ? capTombstones(parsed.deletedTasks)
        : {};
    this._settingsVersion =
      typeof parsed.settingsVersion === "number" && Number.isFinite(parsed.settingsVersion)
        ? parsed.settingsVersion
        : 0;
    this._settingsFieldVersions = Object.assign(
      Object.create(null),
      parsed.settingsFieldVersions && typeof parsed.settingsFieldVersions === "object"
        ? parsed.settingsFieldVersions
        : {}
    );
    this._lastDiskNonce = typeof parsed.writeNonce === "string" ? parsed.writeNonce : null;
    this._lastDiskSize = disk.size;
    this._lastDiskMtimeMs = disk.mtimeMs;
  }

  _matchesDiskRevision() {
    if (this._lastDiskNonce === null || this.stateLoadError) return false;
    try {
      const st = fs.statSync(this.statePath);
      return st.size === this._lastDiskSize && st.mtimeMs === this._lastDiskMtimeMs &&
        this._readDiskRevNonce() === this._lastDiskNonce;
    } catch {
      return false;
    }
  }

  /** Adopt peer writes without flushing, stopping the save timer or discarding local work. */
  refreshIfChanged() {
    if (this._matchesDiskRevision()) return false;
    const disk = this._readDiskStateRaw();
    if (!disk.parsed) {
      if (disk.error) this.stateLoadError = { ...disk.error, at: new Date(this.now()).toISOString() };
      return false;
    }
    const localTasks = this.tasks;
    const previousStatus = this._persistedStatus;
    this._applyDiskState(disk);
    for (const id of this._deletedTaskIds.keys()) delete this.tasks[id];
    this._mergeLocalTasks(this.tasks, localTasks, this._deletedTasks, previousStatus);
    return true;
  }

  // Preserve new records (including bulk imports) and explicit edits. A missing
  // previously saved task may have been deleted before the oldest retained marker.
  _mergeLocalTasks(target, localTasks, deletedTasks, previousStatus) {
    for (const [id, local] of Object.entries(localTasks)) {
      if (!local || this._deletedTaskIds.has(id)) continue;
      if (!this._dirtyTaskIds.has(id) && (previousStatus.has(id) || Object.hasOwn(target, id))) continue;
      const deletedAt = deletedTasks[id];
      if (deletedAt && (!local.createdAt || local.createdAt <= deletedAt)) continue;
      target[id] = mergeTaskRecord(target[id], local);
    }
  }

  /**
   * Atomically persist state.json under a cross-process lock, merging concurrent
   * field-level settings, task-by-ID records, and deletion tombstones.
   * Uses a fast path when no other process modified state.json since our last write.
   * @param {{ expectedSettingsVersion?: number }} [opts]
   */
  _writeNow(opts = {}) {
    this._ensureDirs();
    return withFileLockSync(
      this.stateLockPath,
      () => {
        const hasExplicitExpected =
          typeof opts.expectedSettingsVersion === "number" && Number.isFinite(opts.expectedSettingsVersion);
        const dirtySettingsKeys = Object.keys(this._dirtySettingsPatch);

        const canUseFastPath = !hasExplicitExpected && this._matchesDiskRevision();

        let nextTasks;
        let nextSettings;
        let nextSettingsVersion;
        let nextFieldVersions;
        let nextDeletedTasks;

        if (canUseFastPath) {
          nextTasks = this.tasks;
          nextSettings = { ...this.settings };
          nextSettingsVersion = this._settingsVersion;
          nextFieldVersions = Object.assign(Object.create(null), this._settingsFieldVersions);
          nextDeletedTasks = { ...this._deletedTasks };
          for (const [delId, delIso] of this._deletedTaskIds.entries()) {
            nextDeletedTasks[delId] = delIso;
            delete nextTasks[delId];
          }
          if (dirtySettingsKeys.length > 0) {
            nextSettingsVersion += 1;
            for (const key of dirtySettingsKeys) {
              nextSettings[key] = this._dirtySettingsPatch[key];
              nextFieldVersions[key] = nextSettingsVersion;
            }
          }
        } else {
          // Re-read latest disk state inside the lock and perform conflict-checked merge
          const disk = this._readDiskStateRaw();
          if (disk.exists && !disk.parsed) {
            if (disk.error) this.stateLoadError = { ...disk.error, at: new Date(this.now()).toISOString() };
            const stateError = new Error(
              `Refusing to overwrite unreadable state.json. Repair or move the file at ${this.statePath} before saving. ${disk.error?.message || "The file is not a valid JSON object."}`
            );
            /** @type {any} */ (stateError).code = disk.error?.code || "EINVALIDSTATE";
            throw stateError;
          }
          const parsed = disk.exists && disk.parsed ? disk.parsed : null;
          const diskTasks = parsed && parsed.tasks && typeof parsed.tasks === "object" ? parsed.tasks : {};
          const diskSettings = parsed ? normalizeSettings(parsed.settings) : defaultSettingsObject();
          const diskDeleted =
            parsed && parsed.deletedTasks && typeof parsed.deletedTasks === "object"
              ? { ...parsed.deletedTasks }
              : {};
          const diskSettingsVersion =
            parsed && typeof parsed.settingsVersion === "number" && Number.isFinite(parsed.settingsVersion)
              ? parsed.settingsVersion
              : 0;
          const diskFieldVersions = Object.assign(
            Object.create(null),
            parsed && parsed.settingsFieldVersions && typeof parsed.settingsFieldVersions === "object"
              ? parsed.settingsFieldVersions
              : {}
          );

          // 1. Merge settings by field with stale-client conflict detection
          nextSettings = { ...diskSettings };
          nextSettingsVersion = diskSettingsVersion;
          nextFieldVersions = Object.assign(Object.create(null), diskFieldVersions);

          if (dirtySettingsKeys.length > 0) {
            for (const key of dirtySettingsKeys) {
              const incomingVal = this._dirtySettingsPatch[key];
              const diskFieldVer = Number(diskFieldVersions[key] || 0);
              const baseVer = hasExplicitExpected
                ? /** @type {number} */ (opts.expectedSettingsVersion)
                : Math.max(this._settingsVersion, Number(this._settingsFieldVersions[key] || 0));
              if (diskFieldVer > baseVer && diskSettings[key] !== incomingVal) {
                throw new ConflictError(
                  `Settings conflict on "${key}": updated by another instance (your version ${baseVer}, current disk version ${diskSettingsVersion}). Refresh settings and retry.`,
                  {
                    field: key,
                    expectedVersion: baseVer,
                    currentVersion: diskSettingsVersion,
                  }
                );
              }
            }
            nextSettingsVersion = diskSettingsVersion + 1;
            for (const key of dirtySettingsKeys) {
              nextSettings[key] = this._dirtySettingsPatch[key];
              nextFieldVersions[key] = nextSettingsVersion;
            }
          }

          // 2. Merge deletion tombstones and tasks by ID (no terminal regressions, no deleted resurrections)
          nextDeletedTasks = { ...diskDeleted };
          for (const [delId, delIso] of this._deletedTaskIds.entries()) {
            const prevIso = nextDeletedTasks[delId];
            if (!prevIso || delIso > prevIso) {
              nextDeletedTasks[delId] = delIso;
            }
          }

          nextTasks = { ...diskTasks };
          for (const delId of Object.keys(nextDeletedTasks)) {
            const candidate = nextTasks[delId];
            if (candidate && (!candidate.createdAt || candidate.createdAt <= nextDeletedTasks[delId])) {
              delete nextTasks[delId];
            }
          }

          this._mergeLocalTasks(nextTasks, this.tasks, nextDeletedTasks, this._persistedStatus);
        }

        // Prune excess finished tasks and record tombstones
        const prunedIds = this._pruneTaskMap(nextTasks);
        const nowIso = new Date(this.now()).toISOString();
        for (const pid of prunedIds) {
          nextDeletedTasks[pid] = nowIso;
        }
        nextDeletedTasks = capTombstones(nextDeletedTasks);

        const nextNonce = crypto.randomBytes(8).toString("hex");
        const payload = JSON.stringify({
          version: 1,
          writeNonce: nextNonce,
          settingsVersion: nextSettingsVersion,
          settingsFieldVersions: nextFieldVersions,
          updatedAt: nowIso,
          settings: nextSettings,
          deletedTasks: nextDeletedTasks,
          tasks: nextTasks,
        });

        atomicWriteFileSync(this.statePath, payload, { encoding: "utf8" });
        this.stateLoadError = null;

        // Only commit merged state into memory after durable write succeeds
        this.tasks = nextTasks;
        this.settings = nextSettings;
        this._settingsVersion = nextSettingsVersion;
        this._settingsFieldVersions = nextFieldVersions;
        this._deletedTasks = nextDeletedTasks;
        this._dirtyTaskIds.clear();
        this._deletedTaskIds.clear();
        this._dirtySettingsPatch = Object.create(null);

        // Delete pruned task directories ONLY AFTER durable state.json write succeeded
        const dirsToRemove = new Set(prunedIds);
        for (const pendingId of this._pendingDirRemovals) {
          if (!nextTasks[pendingId]) {
            dirsToRemove.add(pendingId);
          }
        }
        this._pendingDirRemovals.clear();
        for (const dirTaskId of dirsToRemove) {
          this._persistedStatus.delete(dirTaskId);
          this._clearLogSizeCache(dirTaskId);
          try {
            fs.rmSync(this.getTaskDir(dirTaskId), { recursive: true, force: true });
          } catch {
            // Ignore cleanup failure
          }
        }

        this._writeDiskRevNonce(nextNonce);
        this._lastDiskNonce = nextNonce;
        try {
          const stAfter = fs.statSync(this.statePath);
          this._lastDiskSize = stAfter.size;
          this._lastDiskMtimeMs = stAfter.mtimeMs;
        } catch {
          this._lastDiskSize = -1;
          this._lastDiskMtimeMs = -1;
        }
      },
      {
        timeoutMs: this.lockTimeoutMs,
        purpose: "state.json",
        now: this.now,
        isPidAliveFn: this.isPidAliveFn,
      }
    );
  }

  /** @param {number} delayMs */
  _scheduleTimer(delayMs) {
    this._timer = setTimeout(() => {
      this._timer = null;
      try {
        this.flush();
      } catch {
        // lastSaveError and exponential retry backoff are already recorded by flush()
      }
    }, delayMs);
    if (this._timer && typeof this._timer.unref === "function") {
      this._timer.unref();
    }
  }

  /** Coalesce non-terminal state writes over a fixed window starting from first dirty mutation. */
  scheduleSave() {
    this._dirty = true;
    if (this.saveDelayMs === 0) {
      this.flush();
      return;
    }
    if (this._timer) return;
    const delay = this._retryDelayMs > 0 ? this._retryDelayMs : this.saveDelayMs;
    this._scheduleTimer(delay);
  }

  /** @param {number} delayMs */
  scheduleSaveRetry(delayMs) {
    if (this._timer) return;
    this._scheduleTimer(delayMs);
  }

  /**
   * Flush dirty state to disk immediately. Retries with exponential backoff (400ms..30s) on failure.
   * @param {boolean} [force]
   * @param {{ expectedSettingsVersion?: number }} [writeOpts]
   * @returns {boolean}
   */
  flush(force = false, writeOpts = {}) {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    if (!this._dirty && !force) return false;
    this._dirty = false;
    try {
      this._writeNow(writeOpts);
    } catch (err) {
      if (err instanceof ConflictError) {
        // Conflicts are caller-actionable, not transient disk write failures
        throw err;
      }
      this._dirty = true;
      this.lastSaveError = {
        code: (err && /** @type {any} */ (err).code) || null,
        message: (err && /** @type {any} */ (err).message) || String(err),
        at: new Date(this.now()).toISOString(),
      };
      if (this.lastSaveError.code === "EINVALIDSTATE") {
        // State-file corruption is not a transient disk error. Keep changes dirty for an
        // explicit recovery, but do not retry and risk overwriting a repaired file later.
        throw err;
      }
      const base = this.saveDelayMs > 0 ? this.saveDelayMs : 400;
      this._retryDelayMs = this._retryDelayMs
        ? Math.min(this._retryDelayMs * 2, 30000)
        : Math.min(base, 30000);
      this.scheduleSaveRetry(this._retryDelayMs);
      throw err;
    }
    this._retryDelayMs = 0;
    this.lastSaveError = null;
    this.writeCount += 1;
    this._persistedStatus.clear();
    for (const t of Object.values(this.tasks)) {
      if (t && t.taskId) this._persistedStatus.set(t.taskId, t.status);
    }
    return true;
  }

  /**
   * Persist settings or a batch of in-place task edits in one write.
   * @param {{expectedSettingsVersion?: number, changedTaskIds?: string[]}} [writeOpts]
   */
  save(writeOpts = {}) {
    for (const id of writeOpts.changedTaskIds || []) {
      if (this.getTask(id)) this._dirtyTaskIds.add(id);
    }
    this._dirty = true;
    return this.flush(true, writeOpts);
  }

  getHealth() {
    return {
      dataDir: this.dataDir,
      lastSaveError: this.lastSaveError,
      stateLoadError: this.stateLoadError,
      dirty: this._dirty,
      writeCount: this.writeCount,
      saveDelayMs: this.saveDelayMs,
      settingsVersion: this._settingsVersion,
    };
  }

  /** @param {Record<string, any>} taskMap */
  _pruneTaskMap(taskMap) {
    const keys = Object.keys(taskMap);
    if (keys.length <= this.maxTasks) return [];

    const finished = keys
      .map((id) => taskMap[id])
      .filter((t) => t && TERMINAL_STATES.has(t.status))
      .sort((a, b) => Date.parse(a.updatedAt || a.createdAt || 0) - Date.parse(b.updatedAt || b.createdAt || 0));

    let excess = keys.length - this.maxTasks;
    const removedIds = [];
    for (const task of finished) {
      if (excess <= 0) break;
      delete taskMap[task.taskId];
      removedIds.push(task.taskId);
      excess -= 1;
    }
    return removedIds;
  }

  _pruneIfNeeded() {
    const removed = this._pruneTaskMap(this.tasks);
    if (removed.length > 0) {
      const nowIso = new Date(this.now()).toISOString();
      for (const id of removed) {
        this._deletedTaskIds.set(id, nowIso);
        this._pendingDirRemovals.add(id);
      }
    }
  }

  /**
   * A provisional task may already be on disk when the scheduler rejects it.
   * Persist the deletion before removing its directory, just as for pruning.
   * @param {string} taskId
   */
  discardRejectedTask(taskId) {
    if (!this.getTask(taskId)) return;
    delete this.tasks[taskId];
    this._dirtyTaskIds.delete(taskId);
    this._deletedTaskIds.set(taskId, new Date(this.now()).toISOString());
    this._pendingDirRemovals.add(taskId);
    this.save();
  }

  /**
   * Mark leftover running/queued tasks from dead processes as `interrupted`.
   * @param {number} [currentServerPid]
   * @returns {string[]} IDs reconciled
   */
  reconcileStaleTasks(currentServerPid = process.pid) {
    const changed = [];
    const nowIso = new Date(this.now()).toISOString();
    for (const task of Object.values(this.tasks)) {
      if (!task) continue;
      if (task.status === "running" || task.status === "queued") {
        // Live peers may own queued tasks or still be preparing a child process.
        const peerOwnerAlive =
          task.serverPid && task.serverPid !== currentServerPid && isPidAlive(task.serverPid);
        if (peerOwnerAlive) continue;
        const childAlive = task.pid && isPidAlive(task.pid);
        if (!childAlive) {
          task.status = "interrupted";
          task.finishedAt = task.finishedAt || nowIso;
          task.updatedAt = nowIso;
          task.error = task.error || "Previous conductor server exited before task finished.";
          if (task.reworkRootTaskId && task.reworkRound > 0) {
            const root = this.tasks[task.reworkRootTaskId];
            if (root && Array.isArray(root.reworkHistory)) {
              const entry = root.reworkHistory.find((item) => item && item.taskId === task.taskId);
              if (entry) {
                entry.status = "interrupted";
                entry.finishedAt = task.finishedAt;
              }
            }
          }
          changed.push(task.taskId);
          this._dirtyTaskIds.add(task.taskId);
          if (task.reworkRootTaskId) this._dirtyTaskIds.add(task.reworkRootTaskId);
        }
      }
    }
    if (changed.length > 0) this.save();
    return changed;
  }

  /** @param {string} taskId */
  getTaskDir(taskId) {
    return path.join(this.tasksDir, String(taskId).replace(/[^A-Za-z0-9_-]/g, "_"));
  }

  /** @param {string} taskId */
  ensureTaskDir(taskId) {
    const dir = this.getTaskDir(taskId);
    const relative = path.relative(this.dataDir, dir);
    if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
      throw new Error("Refusing task directory outside data directory");
    }
    const assertNoLinkedComponent = () => {
      let cursor = this.dataDir;
      for (const component of relative.split(path.sep).filter(Boolean)) {
        cursor = path.join(cursor, component);
        const entry = fs.lstatSync(cursor, { throwIfNoEntry: false });
        if (entry?.isSymbolicLink()) {
          throw new Error("Refusing symlinked or non-directory task directory");
        }
      }
    };
    assertNoLinkedComponent();
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    assertNoLinkedComponent();
    const stat = fs.lstatSync(dir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error("Refusing symlinked or non-directory task directory");
    }
    if (process.platform !== "win32") fs.chmodSync(dir, 0o700);
    return dir;
  }

  /** @param {string} taskId */
  _clearLogSizeCache(taskId) {
    const dir = this.getTaskDir(taskId);
    this._logSizes.delete(path.join(dir, "events.jsonl"));
    this._logSizes.delete(path.join(dir, "stderr.log"));
  }

  /**
   * Append UTF-8 text to a log file, rotating to `<file>.1` when size would exceed `maxBytes`.
   * Removes `<file>.1` before `renameSync` so Windows repeated rotations succeed cleanly.
   * @param {string} filePath
   * @param {string} text
   * @param {number} [maxBytes]
   */
  _appendRotating(filePath, text, maxBytes = this.logMaxBytes) {
    const str = String(text || "");
    const addBytes = Buffer.byteLength(str, "utf8");
    if (addBytes === 0) return;

    let currentSize = this._logSizes.get(filePath);
    if (currentSize === undefined) {
      try {
        currentSize = fs.statSync(filePath).size;
      } catch {
        currentSize = 0;
      }
    }

    let sizeCacheValid = true;
    if (currentSize > 0 && currentSize + addBytes > maxBytes) {
      const rotatedPath = `${filePath}.1`;
      try {
        fs.rmSync(rotatedPath, { force: true });
      } catch {
        // Ignore cleanup failure when .1 does not exist
      }
      try {
        fs.renameSync(filePath, rotatedPath);
        currentSize = 0;
        this._logSizes.set(filePath, 0);
      } catch (err) {
        const code = err && /** @type {any} */ (err).code;
        if (code === "EPERM" || code === "EBUSY" || code === "EACCES") {
          let copied = false;
          try {
            fs.copyFileSync(filePath, rotatedPath);
            copied = true;
            fs.truncateSync(filePath, 0);
            currentSize = 0;
            this._logSizes.set(filePath, 0);
          } catch {
            if (copied) {
              // Avoid duplicate log entries if copy succeeded but truncate failed
              try {
                fs.rmSync(rotatedPath, { force: true });
              } catch {
                // Ignore cleanup failure
              }
            }
            this._logSizes.delete(filePath);
            sizeCacheValid = false;
          }
        } else if (code === "ENOENT") {
          currentSize = 0;
          this._logSizes.set(filePath, 0);
        } else {
          throw err;
        }
      }
    }

    try {
      fs.appendFileSync(filePath, str, "utf8");
    } catch (err) {
      this._logSizes.delete(filePath);
      throw err;
    }
    if (sizeCacheValid) {
      this._logSizes.set(filePath, currentSize + addBytes);
    }
  }

  /**
   * Bounded tail reader using openSync + fstatSync + readSync + closeSync (never readFileSync).
   * Discards leading UTF-8 continuation bytes (0b10xxxxxx) when slicing mid-file.
   * @param {string} filePath
   * @param {number} maxBytes
   */
  _readTail(filePath, maxBytes) {
    if (!maxBytes || maxBytes <= 0) {
      return { text: "", totalBytes: 0, readBytes: 0, startPos: 0, truncated: false };
    }
    /** @type {number | undefined} */
    let fd;
    try {
      fd = fs.openSync(filePath, "r");
      const stat = fs.fstatSync(fd);
      const totalBytes = stat.size;
      if (totalBytes <= 0) {
        return { text: "", totalBytes: 0, readBytes: 0, startPos: 0, truncated: false };
      }
      const readLen = Math.min(totalBytes, Math.floor(maxBytes));
      const startPos = totalBytes - readLen;
      const buf = Buffer.allocUnsafe(readLen);
      let offset = 0;
      while (offset < readLen) {
        const n = fs.readSync(fd, buf, offset, readLen - offset, startPos + offset);
        if (n <= 0) break;
        offset += n;
      }
      const slice = offset === readLen ? buf : buf.subarray(0, offset);
      let startIdx = 0;
      if (startPos > 0) {
        while (startIdx < slice.length && (slice[startIdx] & 0xc0) === 0x80) {
          startIdx += 1;
        }
      }
      return {
        text: slice.subarray(startIdx).toString("utf8"),
        totalBytes,
        readBytes: offset,
        startPos,
        truncated: startPos > 0 || startIdx > 0,
      };
    } catch {
      return { text: "", totalBytes: 0, readBytes: 0, startPos: 0, truncated: false };
    } finally {
      if (fd !== undefined) {
        try {
          fs.closeSync(fd);
        } catch {
          // Ignore close failure
        }
      }
    }
  }

  /**
   * Read up to `targetCount` trailing non-empty lines from a JSONL file without reading the whole file.
   * @param {string} filePath
   * @param {number} targetCount
   * @returns {string[]}
   */
  _readTailLines(filePath, targetCount) {
    if (targetCount <= 0) return [];
    let totalSize = 0;
    try {
      totalSize = fs.statSync(filePath).size;
    } catch {
      return [];
    }
    if (totalSize <= 0) return [];

    // Hard memory cap so sparse huge legacy JSONL logs cannot trigger unbounded reads
    const maxScanBytes = Math.min(totalSize, Math.max(this.logMaxBytes, 2 * 1024 * 1024));
    let windowBytes = Math.min(maxScanBytes, Math.max(targetCount * 512, 64 * 1024));
    while (true) {
      const tail = this._readTail(filePath, windowBytes);
      if (tail.totalBytes === 0) return [];
      const rawLines = tail.text.split(/\r?\n/);
      if (tail.startPos > 0 && rawLines.length > 0) {
        rawLines.shift(); // Drop potentially truncated leading line
      }
      const nonEmpty = rawLines.filter(Boolean);
      if (nonEmpty.length >= targetCount || windowBytes >= maxScanBytes) {
        return nonEmpty.slice(-targetCount);
      }
      windowBytes = Math.min(maxScanBytes, windowBytes * 2);
    }
  }

  /**
   * @param {string} taskId
   * @param {Record<string, any>} event
   */
  appendEvent(taskId, event) {
    const dir = this.ensureTaskDir(taskId);
    const eventsPath = path.join(dir, "events.jsonl");
    let line = `${JSON.stringify(event)}\n`;
    const byteLen = Buffer.byteLength(line, "utf8");
    if (byteLen > this.logMaxBytes) {
      const summary = {
        ts: (event && event.ts) || new Date(this.now()).toISOString(),
        kind: "truncated_event",
        originalKind: (event && event.kind) || null,
        originalBytes: byteLen,
      };
      line = `${JSON.stringify(summary)}\n`;
      if (Buffer.byteLength(line, "utf8") > this.logMaxBytes) {
        line = `${JSON.stringify({ kind: "truncated_event" })}\n`;
      }
    }
    this._appendRotating(eventsPath, line, this.logMaxBytes);
  }

  /**
   * @param {string} taskId
   * @param {string} text
   */
  appendStderr(taskId, text) {
    if (!text) return;
    const dir = this.ensureTaskDir(taskId);
    const stderrPath = path.join(dir, "stderr.log");
    let str = String(text);
    if (Buffer.byteLength(str, "utf8") > this.logMaxBytes) {
      str = tailUtf8WithinBytes(str, this.logMaxBytes);
    }
    this._appendRotating(stderrPath, str, this.logMaxBytes);
  }

  /**
   * Read trailing task events (default limit 500), topping up from `.1` after rotation.
   * @param {string} taskId
   * @param {{ limit?: number }} [opts]
   * @returns {any[]}
   */
  readEvents(taskId, opts = {}) {
    const limit =
      typeof opts?.limit === "number" && Number.isFinite(opts.limit) && Math.floor(opts.limit) >= 1
        ? Math.floor(opts.limit)
        : DEFAULT_EVENTS_LIMIT;
    const eventsPath = path.join(this.getTaskDir(taskId), "events.jsonl");
    const rotatedPath = `${eventsPath}.1`;
    try {
      const curLines = this._readTailLines(eventsPath, limit);
      let combined = curLines;
      if (curLines.length < limit) {
        const needed = limit - curLines.length;
        const prevLines = this._readTailLines(rotatedPath, needed);
        if (prevLines.length > 0) {
          combined = prevLines.concat(curLines).slice(-limit);
        }
      }
      return combined.map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return { kind: "raw_log", text: line };
        }
      });
    } catch {
      return [];
    }
  }

  /** @param {string} taskId */
  getDiffSnapshotPath(taskId) {
    return path.join(this.getTaskDir(taskId), "diff-snapshot.json");
  }

  /**
   * Atomically persist a task's completion diff snapshot separate from state.json.
   * @param {string} taskId
   * @param {Record<string, any>} snapshot
   */
  writeDiffSnapshot(taskId, snapshot) {
    const dir = this.ensureTaskDir(taskId);
    const snapPath = path.join(dir, "diff-snapshot.json");
    const payload = JSON.stringify(snapshot);
    atomicWriteFileSync(snapPath, payload, { encoding: "utf8" });
    return { path: snapPath, byteLength: Buffer.byteLength(payload, "utf8") };
  }

  /**
   * Read a persisted task diff snapshot from tasks/<taskId>/diff-snapshot.json.
   * @param {string} taskId
   */
  readDiffSnapshot(taskId) {
    const snapPath = this.getDiffSnapshotPath(taskId);
    if (!fs.existsSync(snapPath)) {
      return { exists: false, snapshot: null, error: null };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(snapPath, "utf8"));
      if (!parsed || typeof parsed !== "object") {
        return { exists: true, snapshot: null, error: "Snapshot file is not a JSON object." };
      }
      return { exists: true, snapshot: parsed, error: null };
    } catch (err) {
      return {
        exists: true,
        snapshot: null,
        error: err && /** @type {any} */ (err).message ? /** @type {any} */ (err).message : String(err),
      };
    }
  }

  /** @param {string} taskId */
  readLastMessage(taskId) {
    const task = this.tasks[taskId];
    const msgPath = task?.lastMessagePath || path.join(this.getTaskDir(taskId), "last-message.txt");
    if (!fs.existsSync(msgPath)) return "";
    try {
      return fs.readFileSync(msgPath, "utf8").trim();
    } catch {
      return "";
    }
  }

  /** @param {string} taskId */
  readStderr(taskId, maxChars = 4000) {
    const limitChars =
      typeof maxChars === "number" && Number.isFinite(maxChars) && Math.floor(maxChars) >= 1
        ? Math.floor(maxChars)
        : 4000;
    const byteBudget = limitChars * 4;
    const stderrPath = path.join(this.getTaskDir(taskId), "stderr.log");
    const rotatedPath = `${stderrPath}.1`;
    try {
      const cur = this._readTail(stderrPath, byteBudget);
      let rotatedTotal = 0;
      try {
        rotatedTotal = fs.statSync(rotatedPath).size;
      } catch {
        rotatedTotal = 0;
      }
      if (cur.totalBytes === 0 && rotatedTotal === 0) return "";

      let combinedText = cur.text;
      let wasByteTruncated = cur.truncated;
      if (cur.readBytes < byteBudget && rotatedTotal > 0) {
        const prev = this._readTail(rotatedPath, byteBudget - cur.readBytes);
        combinedText = prev.text + cur.text;
        wasByteTruncated = cur.truncated || prev.truncated;
      } else if (rotatedTotal > 0) {
        wasByteTruncated = true;
      }

      const totalBytes = cur.totalBytes + rotatedTotal;
      if (!wasByteTruncated && combinedText.length <= limitChars) {
        return combinedText;
      }
      const tail = sliceTailCharsSafe(combinedText, limitChars);
      const omittedBytes = Math.max(1, totalBytes - Buffer.byteLength(tail, "utf8"));
      return `… [truncated ~${omittedBytes} bytes]\n${tail}`;
    } catch {
      return "";
    }
  }

  /**
   * Synchronously commit a finalized task record to disk regardless of whether its terminal
   * status was already persisted by an earlier coalescing tick (e.g. during async git inspection).
   * @param {Record<string, any>} task
   */
  commitTask(task) {
    this.tasks[task.taskId] = task;
    this._dirtyTaskIds.add(task.taskId);
    this._deletedTaskIds.delete(task.taskId);
    if (Object.keys(this.tasks).length > this.maxTasks) {
      this._pruneIfNeeded();
    }
    this._dirty = true;
    this.flush(true);
    return task;
  }

  /** @param {Record<string, any>} task */
  putTask(task) {
    this.tasks[task.taskId] = task;
    this._dirtyTaskIds.add(task.taskId);
    this._deletedTaskIds.delete(task.taskId);
    if (Object.keys(this.tasks).length > this.maxTasks) {
      this._pruneIfNeeded();
    }
    const isTerminal = TERMINAL_STATES.has(task.status);
    const enteredTerminal =
      isTerminal &&
      this._persistedStatus.get(task.taskId) !== task.status;
    if (enteredTerminal || (isTerminal && Boolean(this.lastSaveError))) {
      this._dirty = true;
      this.flush(true);
    } else {
      this.scheduleSave();
    }
    return task;
  }

  /** @param {string} taskId */
  getTask(taskId) {
    return Object.hasOwn(this.tasks, taskId) ? this.tasks[taskId] || null : null;
  }

  /**
   * @param {{ status?: string, limit?: number }} [filter]
   * @returns {any[]}
   */
  listTasks(filter = {}) {
    let list = Object.values(this.tasks).filter(Boolean);
    if (filter.status && filter.status !== "all") {
      list = list.filter((t) => t.status === filter.status);
    }
    list.sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0));
    const limit = typeof filter.limit === "number" && filter.limit > 0 ? filter.limit : 50;
    return list.slice(0, limit);
  }

  /**
   * @returns {{
   *   preferredProvider: string | null,
   *   preferredModel: string | null,
   *   fastModel: string | null,
   *   preferredReasoningEffort: string | null,
   *   preferredServiceTier: string | null,
   *   collaborationEnabled: boolean,
   *   defaultEphemeral: boolean,
   *   telemetryEnabled: boolean,
   *   hideTelemetryContent: boolean,
   *   showQuotaBanner: boolean,
   *   autoShareSession: boolean,
   *   quotaSaverMode: boolean,
   *   saveDiffSnapshots: boolean,
   *   updateCheckIntervalHours: number,
   * }}
   */
  getSettings() {
    const preferredModel = this.settings?.preferredModel || null;
    const fastModel = this.settings?.fastModel || null;
    return {
      preferredProvider: this.settings?.preferredProvider || null,
      preferredModel,
      preferredModelExternal: Boolean(preferredModel && this.settings?.preferredModelExternal),
      fastModel,
      fastModelExternal: Boolean(fastModel && this.settings?.fastModelExternal),
      preferredReasoningEffort: this.settings?.preferredReasoningEffort || null,
      preferredServiceTier: this.settings?.preferredServiceTier || null,
      collaborationEnabled: Boolean(this.settings?.collaborationEnabled),
      defaultEphemeral: Boolean(this.settings?.defaultEphemeral),
      telemetryEnabled:
        typeof this.settings?.telemetryEnabled === "boolean"
          ? this.settings.telemetryEnabled
          : true,
      hideTelemetryContent: Boolean(this.settings?.hideTelemetryContent),
      showQuotaBanner:
        typeof this.settings?.showQuotaBanner === "boolean"
          ? this.settings.showQuotaBanner
          : true,
      autoShareSession:
        typeof this.settings?.autoShareSession === "boolean"
          ? this.settings.autoShareSession
          : true,
      quotaSaverMode:
        typeof this.settings?.quotaSaverMode === "boolean"
          ? this.settings.quotaSaverMode
          : true,
      saveDiffSnapshots: Boolean(this.settings?.saveDiffSnapshots),
      updateCheckIntervalHours:
        typeof this.settings?.updateCheckIntervalHours === "number" &&
        Number.isInteger(this.settings.updateCheckIntervalHours) &&
        this.settings.updateCheckIntervalHours >= MIN_UPDATE_CHECK_INTERVAL_HOURS &&
        this.settings.updateCheckIntervalHours <= MAX_UPDATE_CHECK_INTERVAL_HOURS
          ? this.settings.updateCheckIntervalHours
          : DEFAULT_UPDATE_CHECK_INTERVAL_HOURS,
    };
  }

  /**
   * Persist partial settings patch atomically.
   * @param {Partial<{ preferredProvider: string | null, preferredModel: string | null, fastModel: string | null, preferredReasoningEffort: string | null, preferredServiceTier: string | null, collaborationEnabled: boolean, defaultEphemeral: boolean, telemetryEnabled: boolean, hideTelemetryContent: boolean, showQuotaBanner: boolean, autoShareSession: boolean, quotaSaverMode: boolean, saveDiffSnapshots: boolean, updateCheckIntervalHours: number }>} patch
   */
  updateSettings(patch = {}, opts = {}) {
    const prevSettings = this.getSettings();
    const next = this.getSettings();
    /** @type {Record<string, any>} */
    const fieldDelta = Object.create(null);

    if (Object.prototype.hasOwnProperty.call(patch, "updateCheckIntervalHours")) {
      const intervalHours = patch.updateCheckIntervalHours;
      if (
        typeof intervalHours !== "number" ||
        !Number.isInteger(intervalHours) ||
        intervalHours < MIN_UPDATE_CHECK_INTERVAL_HOURS ||
        intervalHours > MAX_UPDATE_CHECK_INTERVAL_HOURS
      ) {
        throw new Error(
          `Invalid updateCheckIntervalHours: expected an integer between ${MIN_UPDATE_CHECK_INTERVAL_HOURS} and ${MAX_UPDATE_CHECK_INTERVAL_HOURS}.`
        );
      }
      next.updateCheckIntervalHours = intervalHours;
      fieldDelta.updateCheckIntervalHours = intervalHours;
    }

    if (Object.prototype.hasOwnProperty.call(patch, "preferredProvider")) {
      const raw =
        patch.preferredProvider === null || patch.preferredProvider === undefined
          ? ""
          : String(patch.preferredProvider).trim();
      if (!raw || raw.toLowerCase() === "auto") {
        next.preferredProvider = null;
      } else {
        next.preferredProvider = assertProviderName(raw);
      }
      fieldDelta.preferredProvider = next.preferredProvider;
    }
    const cleanModelVal = (val) => {
      if (val === null || val === undefined) return null;
      const raw = String(val).trim();
      if (!raw || raw.toLowerCase() === "auto") return null;
      if (!/^[A-Za-z0-9][A-Za-z0-9_./:-]{0,199}$/.test(raw)) {
        throw new Error(`Invalid model identifier: ${raw}`);
      }
      return raw;
    };
    if (Object.prototype.hasOwnProperty.call(patch, "preferredModel")) {
      next.preferredModel = cleanModelVal(patch.preferredModel);
      fieldDelta.preferredModel = next.preferredModel;
      if (typeof patch.preferredModelExternal === "boolean") {
        next.preferredModelExternal = Boolean(next.preferredModel && patch.preferredModelExternal);
      } else if (!next.preferredModel || next.preferredModel !== prevSettings.preferredModel) {
        next.preferredModelExternal = false;
      }
      fieldDelta.preferredModelExternal = next.preferredModelExternal;
    } else if (typeof patch.preferredModelExternal === "boolean") {
      next.preferredModelExternal = Boolean(next.preferredModel && patch.preferredModelExternal);
      fieldDelta.preferredModelExternal = next.preferredModelExternal;
    }
    if (Object.prototype.hasOwnProperty.call(patch, "fastModel")) {
      next.fastModel = cleanModelVal(patch.fastModel);
      fieldDelta.fastModel = next.fastModel;
      if (typeof patch.fastModelExternal === "boolean") {
        next.fastModelExternal = Boolean(next.fastModel && patch.fastModelExternal);
      } else if (!next.fastModel || next.fastModel !== prevSettings.fastModel) {
        next.fastModelExternal = false;
      }
      fieldDelta.fastModelExternal = next.fastModelExternal;
    } else if (typeof patch.fastModelExternal === "boolean") {
      next.fastModelExternal = Boolean(next.fastModel && patch.fastModelExternal);
      fieldDelta.fastModelExternal = next.fastModelExternal;
    }
    if (Object.prototype.hasOwnProperty.call(patch, "preferredReasoningEffort")) {
      next.preferredReasoningEffort = normalizeReasoningEffort(patch.preferredReasoningEffort);
      fieldDelta.preferredReasoningEffort = next.preferredReasoningEffort;
    }
    if (Object.prototype.hasOwnProperty.call(patch, "preferredServiceTier")) {
      next.preferredServiceTier = validateSavedServiceTier(patch.preferredServiceTier);
      fieldDelta.preferredServiceTier = next.preferredServiceTier;
    }
    for (const boolKey of [
      "collaborationEnabled",
      "defaultEphemeral",
      "telemetryEnabled",
      "hideTelemetryContent",
      "showQuotaBanner",
      "autoShareSession",
      "quotaSaverMode",
      "saveDiffSnapshots",
    ]) {
      if (typeof patch[boolKey] === "boolean") {
        next[boolKey] = patch[boolKey];
        fieldDelta[boolKey] = patch[boolKey];
      }
    }

    const expectedSettingsVersion =
      typeof opts.expectedSettingsVersion === "number"
        ? opts.expectedSettingsVersion
        : typeof /** @type {any} */ (patch).expectedSettingsVersion === "number"
          ? /** @type {any} */ (patch).expectedSettingsVersion
          : undefined;

    const prevDirty = this._dirty;
    const hadTimer = Boolean(this._timer);
    const prevDirtyPatch = Object.assign(Object.create(null), this._dirtySettingsPatch);
    Object.assign(this._dirtySettingsPatch, fieldDelta);
    this.settings = next;
    try {
      this.save({ expectedSettingsVersion });
    } catch (err) {
      this.settings = prevSettings;
      this._dirtySettingsPatch = prevDirtyPatch;
      if (err instanceof ConflictError) {
        // The rejected settings patch must not consume a pending task flush.
        this._dirty = prevDirty;
        if (hadTimer) this._scheduleTimer(this._retryDelayMs || this.saveDelayMs);
      }
      throw err;
    }
    return this.getSettings();
  }

  /**
   * Update default model, fast ask model, reasoning effort, and quota-saver toggles together.
   * @param {{ model?: string | null, preferredModelExternal?: boolean, fastModel?: string | null, fastModelExternal?: boolean, reasoningEffort?: string | null, serviceTier?: string | null, quotaSaverMode?: boolean, autoShareSession?: boolean, expectedSettingsVersion?: number }} [opts]
   */
  setModelSettings(opts = {}) {
    /** @type {Record<string, any>} */
    const patch = {};
    if (Object.prototype.hasOwnProperty.call(opts, "model")) patch.preferredModel = opts.model;
    if (typeof opts.preferredModelExternal === "boolean") {
      patch.preferredModelExternal = opts.preferredModelExternal;
    }
    if (Object.prototype.hasOwnProperty.call(opts, "fastModel")) patch.fastModel = opts.fastModel;
    if (typeof opts.fastModelExternal === "boolean") {
      patch.fastModelExternal = opts.fastModelExternal;
    }
    if (Object.prototype.hasOwnProperty.call(opts, "reasoningEffort")) {
      patch.preferredReasoningEffort = opts.reasoningEffort;
    }
    if (Object.prototype.hasOwnProperty.call(opts, "serviceTier")) patch.preferredServiceTier = opts.serviceTier;
    if (typeof opts.quotaSaverMode === "boolean") patch.quotaSaverMode = opts.quotaSaverMode;
    if (typeof opts.autoShareSession === "boolean") patch.autoShareSession = opts.autoShareSession;
    return this.updateSettings(patch, { expectedSettingsVersion: opts.expectedSettingsVersion });
  }

  /**
   * Persist or clear the default model_provider override (`null` / `""` / `"auto"` clears).
   * @param {string | null | undefined} provider
   */
  setPreferredProvider(provider) {
    return this.updateSettings({ preferredProvider: provider === undefined ? null : provider });
  }

  /**
   * Persist whether Antigravity × Codex dual-agent collaboration mode is enabled.
   * @param {boolean} enabled
   */
  setCollaborationEnabled(enabled) {
    return this.updateSettings({ collaborationEnabled: Boolean(enabled) });
  }

  /**
   * Remove all finished tasks from the store.
   * @returns {number} count removed
   */
  clearFinished() {
    /** @type {string[]} */
    const removedIds = [];
    /** @type {Record<string, any>} */
    const removedRecords = {};
    const nowIso = new Date(this.now()).toISOString();
    for (const [id, task] of Object.entries(this.tasks)) {
      if (task && TERMINAL_STATES.has(task.status)) {
        removedIds.push(id);
        removedRecords[id] = task;
      }
    }
    if (removedIds.length === 0) return 0;

    const prevDirty = new Set(this._dirtyTaskIds);
    const prevDeleted = new Map(this._deletedTaskIds);
    for (const id of removedIds) {
      delete this.tasks[id];
      this._dirtyTaskIds.delete(id);
      this._deletedTaskIds.set(id, nowIso);
    }
    try {
      this.save();
    } catch (err) {
      for (const id of removedIds) {
        this.tasks[id] = removedRecords[id];
      }
      this._dirtyTaskIds = prevDirty;
      this._deletedTaskIds = prevDeleted;
      throw err;
    }
    // Remove per-task artifact directories only after durable state.json write succeeded
    for (const id of removedIds) {
      this._persistedStatus.delete(id);
      this._clearLogSizeCache(id);
      try {
        fs.rmSync(this.getTaskDir(id), { recursive: true, force: true });
      } catch {
        // Ignore cleanup failure
      }
    }
    return removedIds.length;
  }

  /**
   * Remove non-running tasks matching a project workspace directory.
   * @param {string} projectPath
   * @returns {number} count removed
   */
  clearTasksByProject(projectPath) {
    const rawProjectPath = String(projectPath || "");
    if (!rawProjectPath.trim()) return 0;
    const normalizeProjectPath = (value) => {
      const resolved = path.resolve(String(value || ""));
      return process.platform === "win32" ? resolved.toLowerCase() : resolved;
    };
    const target = normalizeProjectPath(rawProjectPath);
    /** @type {string[]} */
    const removedIds = [];
    /** @type {Record<string, any>} */
    const removedRecords = {};
    const nowIso = new Date(this.now()).toISOString();
    for (const [id, task] of Object.entries(this.tasks)) {
      if (!task || !TERMINAL_STATES.has(task.status) || !task.cwd) continue;
      const taskCwd = normalizeProjectPath(task.cwd);
      if (taskCwd === target) {
        removedIds.push(id);
        removedRecords[id] = task;
      }
    }
    if (removedIds.length === 0) return 0;

    const prevDirty = new Set(this._dirtyTaskIds);
    const prevDeleted = new Map(this._deletedTaskIds);
    for (const id of removedIds) {
      delete this.tasks[id];
      this._dirtyTaskIds.delete(id);
      this._deletedTaskIds.set(id, nowIso);
    }
    try {
      this.save();
    } catch (err) {
      for (const id of removedIds) {
        this.tasks[id] = removedRecords[id];
      }
      this._dirtyTaskIds = prevDirty;
      this._deletedTaskIds = prevDeleted;
      throw err;
    }
    for (const id of removedIds) {
      this._persistedStatus.delete(id);
      this._clearLogSizeCache(id);
      try {
        fs.rmSync(this.getTaskDir(id), { recursive: true, force: true });
      } catch {
        // Ignore cleanup failure
      }
    }
    return removedIds.length;
  }
}

module.exports = {
  TaskStore,
  ConflictError,
  TERMINAL_STATES,
  isPidAlive,
  DEFAULT_UPDATE_CHECK_INTERVAL_HOURS,
  MIN_UPDATE_CHECK_INTERVAL_HOURS,
  MAX_UPDATE_CHECK_INTERVAL_HOURS,
};
