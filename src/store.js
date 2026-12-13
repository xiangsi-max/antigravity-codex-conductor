// @ts-check
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { validateSavedServiceTier } = require("./service-tier");
const { assertProviderName, sliceTailCharsSafe } = require("./validate");

const MAX_STORED_TASKS = 200;
const DEFAULT_LOG_MAX_BYTES = 2 * 1024 * 1024; // 2 MB
const DEFAULT_EVENTS_LIMIT = 500;
const TERMINAL_STATES = new Set(["completed", "failed", "cancelled", "interrupted"]);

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
 * Check whether an OS PID is currently alive.
 * @param {number | null | undefined} pid
 * @returns {boolean}
 */
function isPidAlive(pid) {
  if (!pid || typeof pid !== "number" || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means process exists but belongs to another user/context
    return Boolean(err && /** @type {any} */ (err).code === "EPERM");
  }
}

/**
 * Persistent task and artifact store backed by JSON + per-task directories.
 */
class TaskStore {
  /**
   * @param {{ dataDir?: string, maxTasks?: number, now?: () => number, saveDelayMs?: number, logMaxBytes?: number, env?: Record<string, string | undefined> }} [opts]
   */
  constructor(opts = {}) {
    this.dataDir = path.resolve(
      opts.dataDir || path.join(os.homedir(), ".gemini", "codex-conductor-data")
    );
    this.tasksDir = path.join(this.dataDir, "tasks");
    this.statePath = path.join(this.dataDir, "state.json");
    this.maxTasks = opts.maxTasks || MAX_STORED_TASKS;
    this.now = opts.now || Date.now;
    this.env = opts.env || process.env;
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
    this.writeCount = 0;
    /** @type {{ code: string | null, message: string, at: string } | null} */
    this.lastSaveError = null;
    /** @type {Record<string, any>} */
    this.tasks = {};
    /** @type {{ preferredProvider: string | null, preferredModel: string | null, fastModel: string | null, preferredReasoningEffort: string | null, preferredServiceTier: string | null, collaborationEnabled: boolean, defaultEphemeral: boolean, telemetryEnabled: boolean, hideTelemetryContent: boolean, showQuotaBanner: boolean, autoShareSession: boolean, quotaSaverMode: boolean }} */
    this.settings = {
      preferredProvider: null,
      preferredModel: null,
      fastModel: null,
      preferredReasoningEffort: null,
      preferredServiceTier: null,
      collaborationEnabled: false,
      defaultEphemeral: false,
      telemetryEnabled: true,
      hideTelemetryContent: false,
      showQuotaBanner: true,
      autoShareSession: true,
      quotaSaverMode: true,
    };
    this._ensureDirs();
    this.load();
  }

  _ensureDirs() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.tasksDir, { recursive: true });
  }

  /** @returns {void} */
  load() {
    const defaults = {
      preferredProvider: null,
      preferredModel: null,
      fastModel: null,
      preferredReasoningEffort: null,
      preferredServiceTier: null,
      collaborationEnabled: false,
      defaultEphemeral: false,
      telemetryEnabled: true,
      hideTelemetryContent: false,
      showQuotaBanner: true,
      autoShareSession: true,
      quotaSaverMode: true,
    };
    if (!fs.existsSync(this.statePath)) {
      this.tasks = {};
      this.settings = { ...defaults };
      this._persistedStatus.clear();
      return;
    }
    try {
      const raw = fs.readFileSync(this.statePath, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && parsed.tasks && typeof parsed.tasks === "object") {
        this.tasks = parsed.tasks;
      } else {
        this.tasks = {};
      }
      this._persistedStatus.clear();
      for (const t of Object.values(this.tasks)) {
        if (t && t.taskId) this._persistedStatus.set(t.taskId, t.status);
      }
      const s = parsed && typeof parsed === "object" && parsed.settings && typeof parsed.settings === "object"
        ? parsed.settings
        : {};
      this.settings = {
        preferredProvider:
          typeof s.preferredProvider === "string" && s.preferredProvider.trim()
            ? s.preferredProvider.trim()
            : null,
        preferredModel:
          typeof s.preferredModel === "string" && s.preferredModel.trim()
            ? s.preferredModel.trim()
            : null,
        fastModel:
          typeof s.fastModel === "string" && s.fastModel.trim()
            ? s.fastModel.trim()
            : null,
        preferredReasoningEffort:
          typeof s.preferredReasoningEffort === "string" && s.preferredReasoningEffort.trim()
            ? s.preferredReasoningEffort.trim()
            : null,
        preferredServiceTier: (() => {
          try {
            return validateSavedServiceTier(s.preferredServiceTier);
          } catch {
            return null;
          }
        })(),
        collaborationEnabled: Boolean(s.collaborationEnabled),
        defaultEphemeral: Boolean(s.defaultEphemeral),
        telemetryEnabled: typeof s.telemetryEnabled === "boolean" ? s.telemetryEnabled : true,
        hideTelemetryContent: Boolean(s.hideTelemetryContent),
        showQuotaBanner: typeof s.showQuotaBanner === "boolean" ? s.showQuotaBanner : true,
        autoShareSession: typeof s.autoShareSession === "boolean" ? s.autoShareSession : true,
        quotaSaverMode: typeof s.quotaSaverMode === "boolean" ? s.quotaSaverMode : true,
      };
    } catch {
      this.tasks = {};
      this.settings = { ...defaults };
      this._persistedStatus.clear();
    }
  }

  /**
   * Atomically persist state.json using compact JSON + temp file + rename (with Windows EPERM/EBUSY fallback).
   */
  _writeNow() {
    this._ensureDirs();
    this._pruneIfNeeded();
    const payload = JSON.stringify({
      version: 1,
      updatedAt: new Date(this.now()).toISOString(),
      settings: this.settings,
      tasks: this.tasks,
    });
    const tmpPath = path.join(
      this.dataDir,
      `state.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`
    );
    try {
      fs.writeFileSync(tmpPath, payload, "utf8");
      try {
        fs.renameSync(tmpPath, this.statePath);
      } catch (err) {
        const code = err && /** @type {any} */ (err).code;
        if (code === "EPERM" || code === "EBUSY" || code === "EACCES") {
          fs.copyFileSync(tmpPath, this.statePath);
          try {
            fs.unlinkSync(tmpPath);
          } catch {
            // Ignore temp cleanup failure after successful copy
          }
        } else {
          throw err;
        }
      }
    } catch (err) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // Ignore temp cleanup failure
      }
      throw err;
    }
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
   * @returns {boolean}
   */
  flush(force = false) {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    if (!this._dirty && !force) return false;
    this._dirty = false;
    try {
      this._writeNow();
    } catch (err) {
      this._dirty = true;
      this.lastSaveError = {
        code: (err && /** @type {any} */ (err).code) || null,
        message: (err && /** @type {any} */ (err).message) || String(err),
        at: new Date(this.now()).toISOString(),
      };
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

  /** Synchronous persistence entrypoint preserved for settings, pruning, and cleanup operations. */
  save() {
    this._dirty = true;
    return this.flush();
  }

  getHealth() {
    return {
      lastSaveError: this.lastSaveError,
      dirty: this._dirty,
      writeCount: this.writeCount,
      saveDelayMs: this.saveDelayMs,
    };
  }

  _pruneIfNeeded() {
    const keys = Object.keys(this.tasks);
    if (keys.length <= this.maxTasks) return;

    const finished = keys
      .map((id) => this.tasks[id])
      .filter((t) => t && TERMINAL_STATES.has(t.status))
      .sort((a, b) => Date.parse(a.updatedAt || a.createdAt || 0) - Date.parse(b.updatedAt || b.createdAt || 0));

    let excess = keys.length - this.maxTasks;
    for (const task of finished) {
      if (excess <= 0) break;
      delete this.tasks[task.taskId];
      this._persistedStatus.delete(task.taskId);
      this._clearLogSizeCache(task.taskId);
      try {
        fs.rmSync(this.getTaskDir(task.taskId), { recursive: true, force: true });
      } catch {
        // Ignore cleanup failure
      }
      excess -= 1;
    }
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
        const staleOwner = task.serverPid && task.serverPid !== currentServerPid;
        const deadChild = !task.pid || !isPidAlive(task.pid);
        if (staleOwner || deadChild) {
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
    fs.mkdirSync(dir, { recursive: true });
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
    return this.tasks[taskId] || null;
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
   * }}
   */
  getSettings() {
    return {
      preferredProvider: this.settings?.preferredProvider || null,
      preferredModel: this.settings?.preferredModel || null,
      fastModel: this.settings?.fastModel || null,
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
    };
  }

  /**
   * Persist partial settings patch atomically.
   * @param {Partial<{ preferredProvider: string | null, preferredModel: string | null, fastModel: string | null, preferredReasoningEffort: string | null, preferredServiceTier: string | null, collaborationEnabled: boolean, defaultEphemeral: boolean, telemetryEnabled: boolean, hideTelemetryContent: boolean, showQuotaBanner: boolean, autoShareSession: boolean, quotaSaverMode: boolean }>} patch
   */
  updateSettings(patch = {}) {
    const next = this.getSettings();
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
    }
    const cleanModelVal = (val) => {
      if (val === null || val === undefined) return null;
      const raw = String(val).trim();
      if (!raw || raw.toLowerCase() === "auto") return null;
      if (!/^[A-Za-z0-9_./:-]+$/.test(raw)) {
        throw new Error(`Invalid model identifier: ${raw}`);
      }
      return raw;
    };
    if (Object.prototype.hasOwnProperty.call(patch, "preferredModel")) {
      next.preferredModel = cleanModelVal(patch.preferredModel);
    }
    if (Object.prototype.hasOwnProperty.call(patch, "fastModel")) {
      next.fastModel = cleanModelVal(patch.fastModel);
    }
    if (Object.prototype.hasOwnProperty.call(patch, "preferredReasoningEffort")) {
      const raw = patch.preferredReasoningEffort ? String(patch.preferredReasoningEffort).trim().toLowerCase() : "";
      if (!raw || raw === "auto") {
        next.preferredReasoningEffort = null;
      } else if (["low", "medium", "high", "xhigh"].includes(raw)) {
        next.preferredReasoningEffort = raw;
      } else {
        throw new Error(`Invalid reasoningEffort: ${raw}`);
      }
    }
    if (Object.prototype.hasOwnProperty.call(patch, "preferredServiceTier")) {
      next.preferredServiceTier = validateSavedServiceTier(patch.preferredServiceTier);
    }
    if (typeof patch.collaborationEnabled === "boolean") {
      next.collaborationEnabled = patch.collaborationEnabled;
    }
    if (typeof patch.defaultEphemeral === "boolean") {
      next.defaultEphemeral = patch.defaultEphemeral;
    }
    if (typeof patch.telemetryEnabled === "boolean") {
      next.telemetryEnabled = patch.telemetryEnabled;
    }
    if (typeof patch.hideTelemetryContent === "boolean") {
      next.hideTelemetryContent = patch.hideTelemetryContent;
    }
    if (typeof patch.showQuotaBanner === "boolean") {
      next.showQuotaBanner = patch.showQuotaBanner;
    }
    if (typeof patch.autoShareSession === "boolean") {
      next.autoShareSession = patch.autoShareSession;
    }
    if (typeof patch.quotaSaverMode === "boolean") {
      next.quotaSaverMode = patch.quotaSaverMode;
    }
    this.settings = next;
    this.save();
    return this.getSettings();
  }

  /**
   * Update default model, fast ask model, reasoning effort, and quota-saver toggles together.
   * @param {{ model?: string | null, fastModel?: string | null, reasoningEffort?: string | null, serviceTier?: string | null, quotaSaverMode?: boolean, autoShareSession?: boolean }} [opts]
   */
  setModelSettings(opts = {}) {
    /** @type {Record<string, any>} */
    const patch = {};
    if (Object.prototype.hasOwnProperty.call(opts, "model")) patch.preferredModel = opts.model;
    if (Object.prototype.hasOwnProperty.call(opts, "fastModel")) patch.fastModel = opts.fastModel;
    if (Object.prototype.hasOwnProperty.call(opts, "reasoningEffort")) {
      patch.preferredReasoningEffort = opts.reasoningEffort;
    }
    if (Object.prototype.hasOwnProperty.call(opts, "serviceTier")) patch.preferredServiceTier = opts.serviceTier;
    if (typeof opts.quotaSaverMode === "boolean") patch.quotaSaverMode = opts.quotaSaverMode;
    if (typeof opts.autoShareSession === "boolean") patch.autoShareSession = opts.autoShareSession;
    return this.updateSettings(patch);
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
    let removed = 0;
    for (const [id, task] of Object.entries(this.tasks)) {
      if (task && TERMINAL_STATES.has(task.status)) {
        delete this.tasks[id];
        this._persistedStatus.delete(id);
        this._clearLogSizeCache(id);
        try {
          fs.rmSync(this.getTaskDir(id), { recursive: true, force: true });
        } catch {
          // Ignore cleanup failure
        }
        removed += 1;
      }
    }
    if (removed > 0) this.save();
    return removed;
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
    let removed = 0;
    for (const [id, task] of Object.entries(this.tasks)) {
      if (!task || !TERMINAL_STATES.has(task.status) || !task.cwd) continue;
      const taskCwd = normalizeProjectPath(task.cwd);
      if (taskCwd === target) {
        delete this.tasks[id];
        this._persistedStatus.delete(id);
        this._clearLogSizeCache(id);
        try {
          fs.rmSync(this.getTaskDir(id), { recursive: true, force: true });
        } catch {
          // Ignore cleanup failure
        }
        removed += 1;
      }
    }
    if (removed > 0) this.save();
    return removed;
  }
}

module.exports = {
  TaskStore,
  TERMINAL_STATES,
  isPidAlive,
};
