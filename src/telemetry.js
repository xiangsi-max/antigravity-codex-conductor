// @ts-check
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const MAX_TELEMETRY_RECORDS = 2000;

/**
 * Local-only append-only JSONL telemetry & 7-day analytics store.
 * Respects both environment privacy switches and persisted UI settings.
 */
class TelemetryStore {
  /**
   * @param {{ dataDir?: string, maxRecords?: number, now?: () => number, env?: Record<string, string | undefined> }} [opts]
   */
  constructor(opts = {}) {
    this.dataDir = path.resolve(
      opts.dataDir || path.join(os.homedir(), ".gemini", "codex-conductor-data")
    );
    this.telemetryPath = path.join(this.dataDir, "telemetry.jsonl");
    this.maxRecords = opts.maxRecords || MAX_TELEMETRY_RECORDS;
    this.now = opts.now || Date.now;
    this.env = opts.env || process.env;
  }

  /**
   * @param {{ telemetryEnabled?: boolean, hideTelemetryContent?: boolean }} [settings]
   */
  _isEnabled(settings = {}) {
    if (String(this.env.CODEX_TELEMETRY || "").trim() === "0") return false;
    if (settings.telemetryEnabled === false) return false;
    return true;
  }

  /**
   * @param {{ telemetryEnabled?: boolean, hideTelemetryContent?: boolean }} [settings]
   */
  _hideContent(settings = {}) {
    if (String(this.env.CODEX_TELEMETRY_CONTENT || "").trim() === "0") return true;
    return Boolean(settings.hideTelemetryContent);
  }

  /**
   * Append a completed/failed/cancelled task record into `telemetry.jsonl`.
   * @param {Record<string, any>} task
   * @param {{ telemetryEnabled?: boolean, hideTelemetryContent?: boolean }} [settings]
   * @returns {boolean}
   */
  record(task, settings = {}) {
    if (!task || !this._isEnabled(settings)) return false;

    const startMs = Date.parse(task.startedAt || task.createdAt || "");
    const endMs = Date.parse(task.finishedAt || "") || this.now();
    const durationMs = Number.isFinite(startMs) ? Math.max(0, endMs - startMs) : 0;

    const inputTokens = Number(task.usage?.inputTokens || 0);
    const cachedInputTokens = Number(task.usage?.cachedInputTokens || 0);
    const outputTokens = Number(task.usage?.outputTokens || 0);
    const totalTokens = inputTokens + outputTokens;

    const entry = {
      ts: task.finishedAt || new Date(this.now()).toISOString(),
      taskId: task.taskId,
      kind: task.kind || "exec",
      role: task.role || "custom",
      provider: task.provider || null,
      model: task.model || null,
      status: task.status || "completed",
      durationMs,
      inputTokens,
      cachedInputTokens,
      outputTokens,
      totalTokens,
      commandsRun: Number(task.commandsRunCount || 0),
      filesChangedCount: Array.isArray(task.gitDelta?.allTouchedFiles)
        ? task.gitDelta.allTouchedFiles.length
        : Array.isArray(task.filesChanged)
          ? task.filesChanged.length
          : 0,
      projectName: task.cwd ? path.basename(String(task.cwd)) : "workspace",
      codexThreadId: task.codexThreadId || null,
      reusedThread: Boolean(task.reusedSession),
      compactMode: Boolean(task.compactMode),
      savedChars: Number(task.savedHandoffChars || 0),
    };

    if (!this._hideContent(settings) && task.title) {
      entry.title = String(task.title).slice(0, 120);
    }

    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.appendFileSync(this.telemetryPath, `${JSON.stringify(entry)}\n`, "utf8");
    this._pruneIfNeeded();
    return true;
  }

  /** @returns {any[]} */
  readAll() {
    if (!fs.existsSync(this.telemetryPath)) return [];
    try {
      return fs
        .readFileSync(this.telemetryPath, "utf8")
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => {
          try {
            return JSON.parse(line);
          } catch {
            return null;
          }
        })
        .filter(Boolean);
    } catch {
      return [];
    }
  }

  _pruneIfNeeded() {
    try {
      const records = this.readAll();
      if (records.length <= this.maxRecords) return;
      const sliced = records.slice(-this.maxRecords);
      fs.writeFileSync(
        this.telemetryPath,
        `${sliced.map((r) => JSON.stringify(r)).join("\n")}\n`,
        "utf8"
      );
    } catch {
      // Ignore prune failure
    }
  }

  /**
   * Compute KPIs, 7-day trend, role breakdown, and project breakdown.
   * @param {{ days?: number, now?: number }} [opts]
   */
  summarize(opts = {}) {
    const days = Math.max(1, Math.min(30, Number(opts.days || 7)));
    const nowMs = typeof opts.now === "number" ? opts.now : this.now();
    const records = this.readAll();

    let completedRuns = 0;
    let failedRuns = 0;
    let cancelledRuns = 0;
    let totalInputTokens = 0;
    let totalCachedTokens = 0;
    let totalOutputTokens = 0;
    let totalDurationMs = 0;
    let reusedSessionRuns = 0;
    let totalSavedChars = 0;

    /** @type {Record<string, { runs: number, tokens: number }>} */
    const byRole = {};
    /** @type {Map<string, { project: string, runs: number, tokens: number, lastAt: string }>} */
    const projectMap = new Map();

    // Pre-seed ordered UTC day buckets (oldest -> newest)
    /** @type {Map<string, { date: string, label: string, runs: number, completed: number, failed: number, tokens: number }>} */
    const dayMap = new Map();
    for (let offset = days - 1; offset >= 0; offset -= 1) {
      const d = new Date(nowMs - offset * 86400 * 1000);
      const isoDate = d.toISOString().slice(0, 10);
      dayMap.set(isoDate, {
        date: isoDate,
        label: isoDate.slice(5),
        runs: 0,
        completed: 0,
        failed: 0,
        tokens: 0,
      });
    }

    for (const r of records) {
      if (r.status === "completed") completedRuns += 1;
      else if (r.status === "failed") failedRuns += 1;
      else if (r.status === "cancelled" || r.status === "interrupted") cancelledRuns += 1;

      const inTok = Number(r.inputTokens || 0);
      const cachedTok = Number(r.cachedInputTokens || 0);
      const outTok = Number(r.outputTokens || 0);
      const totTok = Number(r.totalTokens || inTok + outTok);

      totalInputTokens += inTok;
      totalCachedTokens += cachedTok;
      totalOutputTokens += outTok;
      totalDurationMs += Number(r.durationMs || 0);
      if (r.reusedThread) reusedSessionRuns += 1;
      totalSavedChars += Number(r.savedChars || 0);

      const role = String(r.role || "custom");
      if (!byRole[role]) byRole[role] = { runs: 0, tokens: 0 };
      byRole[role].runs += 1;
      byRole[role].tokens += totTok;

      const project = String(r.projectName || "workspace");
      const prevProj = projectMap.get(project) || {
        project,
        runs: 0,
        tokens: 0,
        lastAt: String(r.ts || ""),
      };
      prevProj.runs += 1;
      prevProj.tokens += totTok;
      if (String(r.ts || "") > prevProj.lastAt) prevProj.lastAt = String(r.ts || "");
      projectMap.set(project, prevProj);

      const dayKey = String(r.ts || "").slice(0, 10);
      const bucket = dayMap.get(dayKey);
      if (bucket) {
        bucket.runs += 1;
        if (r.status === "completed") bucket.completed += 1;
        else if (r.status === "failed") bucket.failed += 1;
        bucket.tokens += totTok;
      }
    }

    const totalRuns = records.length;
    const totalTokens = totalInputTokens + totalOutputTokens;
    const finished = completedRuns + failedRuns;
    const successRate = finished > 0 ? Math.round((completedRuns / finished) * 100) : (totalRuns > 0 ? 0 : 100);
    const avgDurationSec = totalRuns > 0 ? Math.round((totalDurationMs / totalRuns / 1000) * 10) / 10 : 0;
    const cacheHitRate =
      totalInputTokens > 0 ? Math.round((totalCachedTokens / totalInputTokens) * 100) : 0;
    const estimatedTokensSaved =
      totalCachedTokens + Math.round(totalSavedChars / 4);

    const byProject = Array.from(projectMap.values())
      .sort((a, b) => b.runs - a.runs || b.lastAt.localeCompare(a.lastAt))
      .slice(0, 12);

    return {
      totalRuns,
      completedRuns,
      failedRuns,
      cancelledRuns,
      successRate,
      totalTokens,
      totalInputTokens,
      totalCachedTokens,
      totalOutputTokens,
      avgDurationSec,
      cacheHitRate,
      reusedSessionRuns,
      estimatedTokensSaved,
      dailyTrend: Array.from(dayMap.values()),
      byRole,
      byProject,
    };
  }

  /** @returns {void} */
  clear() {
    if (fs.existsSync(this.telemetryPath)) {
      fs.unlinkSync(this.telemetryPath);
    }
  }
}

module.exports = {
  TelemetryStore,
  MAX_TELEMETRY_RECORDS,
};
