// @ts-check
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { validateSavedServiceTier } = require("./service-tier");

const MAX_STORED_TASKS = 200;
const TERMINAL_STATES = new Set(["completed", "failed", "cancelled", "interrupted"]);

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
   * @param {{ dataDir?: string, maxTasks?: number, now?: () => number }} [opts]
   */
  constructor(opts = {}) {
    this.dataDir = path.resolve(
      opts.dataDir || path.join(os.homedir(), ".gemini", "codex-conductor-data")
    );
    this.tasksDir = path.join(this.dataDir, "tasks");
    this.statePath = path.join(this.dataDir, "state.json");
    this.maxTasks = opts.maxTasks || MAX_STORED_TASKS;
    this.now = opts.now || Date.now;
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
    }
  }

  /**
   * Atomically persist state.json using a temp file + rename (with Windows EPERM/EBUSY fallback).
   */
  save() {
    this._ensureDirs();
    this._pruneIfNeeded();
    const payload = JSON.stringify(
      {
        version: 1,
        updatedAt: new Date(this.now()).toISOString(),
        settings: this.settings,
        tasks: this.tasks,
      },
      null,
      2
    );
    const tmpPath = path.join(
      this.dataDir,
      `state.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`
    );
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
          // Ignore temp cleanup failure
        }
      } else {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // Ignore temp cleanup failure
        }
        throw err;
      }
    }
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

  /**
   * @param {string} taskId
   * @param {Record<string, any>} event
   */
  appendEvent(taskId, event) {
    const dir = this.ensureTaskDir(taskId);
    const eventsPath = path.join(dir, "events.jsonl");
    fs.appendFileSync(eventsPath, `${JSON.stringify(event)}\n`, "utf8");
  }

  /**
   * @param {string} taskId
   * @param {string} text
   */
  appendStderr(taskId, text) {
    if (!text) return;
    const dir = this.ensureTaskDir(taskId);
    const stderrPath = path.join(dir, "stderr.log");
    fs.appendFileSync(stderrPath, text, "utf8");
  }

  /**
   * @param {string} taskId
   * @returns {any[]}
   */
  readEvents(taskId) {
    const eventsPath = path.join(this.getTaskDir(taskId), "events.jsonl");
    if (!fs.existsSync(eventsPath)) return [];
    try {
      return fs
        .readFileSync(eventsPath, "utf8")
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => {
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
    const stderrPath = path.join(this.getTaskDir(taskId), "stderr.log");
    if (!fs.existsSync(stderrPath)) return "";
    try {
      const content = fs.readFileSync(stderrPath, "utf8");
      if (content.length <= maxChars) return content;
      return `… [truncated ${content.length - maxChars} chars]\n${content.slice(-maxChars)}`;
    } catch {
      return "";
    }
  }

  /** @param {Record<string, any>} task */
  putTask(task) {
    this.tasks[task.taskId] = task;
    this.save();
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
      } else if (!/^[A-Za-z0-9_.-]+$/.test(raw)) {
        throw new Error(`Invalid provider name: ${raw}`);
      } else {
        next.preferredProvider = raw;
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
