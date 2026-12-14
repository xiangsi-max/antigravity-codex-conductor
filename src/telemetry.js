// @ts-check
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { atomicWriteFileSync, withFileLockSync } = require("./file-lock");

const MAX_TELEMETRY_RECORDS = 2000;

/**
 * Local-only append-only JSONL telemetry & 7-day analytics store.
 * Respects both environment privacy switches and persisted UI settings.
 */
class TelemetryStore {
  /**
   * @param {{ dataDir?: string, maxRecords?: number, now?: () => number, env?: Record<string, string | undefined>, lockTimeoutMs?: number, isPidAliveFn?: (pid: number) => boolean }} [opts]
   */
  constructor(opts = {}) {
    this.dataDir = path.resolve(
      opts.dataDir || path.join(os.homedir(), ".gemini", "codex-conductor-data")
    );
    this.telemetryPath = path.join(this.dataDir, "telemetry.jsonl");
    this.telemetryLockPath = path.join(this.dataDir, "telemetry.jsonl.lock");
    this.maxRecords = opts.maxRecords || MAX_TELEMETRY_RECORDS;
    this.now = opts.now || Date.now;
    this.env = opts.env || process.env;
    this.lockTimeoutMs = typeof opts.lockTimeoutMs === "number" ? opts.lockTimeoutMs : 5000;
    this.isPidAliveFn = opts.isPidAliveFn;
    this._writesSincePrune = 0;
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

    const hasUsage = Boolean(
      task.usage &&
        typeof task.usage === "object" &&
        (typeof task.usage.inputTokens === "number" || typeof task.usage.outputTokens === "number")
    );
    const inputTokens = hasUsage ? Number(task.usage.inputTokens || 0) : 0;
    const cachedInputTokens = hasUsage ? Number(task.usage.cachedInputTokens || 0) : 0;
    const outputTokens = hasUsage ? Number(task.usage.outputTokens || 0) : 0;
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
      usageReported: hasUsage,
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
      briefShared: Boolean(task.briefShared),
      reusedThread: Boolean(task.reusedSession),
      compactMode: Boolean(task.compactMode),
      savedChars: Number(task.savedHandoffChars || 0),
    };

    if (!this._hideContent(settings) && task.title) {
      entry.title = String(task.title).slice(0, 120);
    }

    withFileLockSync(this.telemetryLockPath, () => {
      fs.appendFileSync(this.telemetryPath, `${JSON.stringify(entry)}\n`, "utf8");
    }, { timeoutMs: this.lockTimeoutMs, isPidAliveFn: this.isPidAliveFn, purpose: "telemetry append" });
    this._writesSincePrune += 1;
    let size = 0;
    try { size = fs.statSync(this.telemetryPath).size; } catch { /* A concurrent clear may remove it. */ }
    const writesThreshold = Math.min(25, Math.max(1, Math.floor(this.maxRecords / 10)));
    if (
      size > this.maxRecords * 120 &&
      (this._writesSincePrune >= writesThreshold || size > this.maxRecords * 600)
    ) {
      this._pruneIfNeeded();
    }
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
      withFileLockSync(this.telemetryLockPath, () => {
        const records = this.readAll();
        if (records.length > this.maxRecords) {
          const sliced = records.slice(-this.maxRecords);
          atomicWriteFileSync(
            this.telemetryPath,
            `${sliced.map((r) => JSON.stringify(r)).join("\n")}\n`,
            { encoding: "utf8" }
          );
        }
        this._writesSincePrune = 0;
      }, { timeoutMs: this.lockTimeoutMs, isPidAliveFn: this.isPidAliveFn, purpose: "telemetry prune" });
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
    let briefSharedRuns = 0;
    let usageReportedRuns = 0;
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
      const reported =
        typeof r.usageReported === "boolean"
          ? r.usageReported
          : (inTok > 0 || outTok > 0 || cachedTok > 0);
      if (reported) usageReportedRuns += 1;

      totalInputTokens += inTok;
      totalCachedTokens += cachedTok;
      totalOutputTokens += outTok;
      totalDurationMs += Number(r.durationMs || 0);
      if (r.reusedThread) reusedSessionRuns += 1;
      if (r.briefShared) briefSharedRuns += 1;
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
    const providerCacheHitRate =
      usageReportedRuns > 0 && totalInputTokens > 0
        ? Math.round((totalCachedTokens / totalInputTokens) * 100)
        : null;
    const estimatedCompactionTokensAvoided = Math.round(totalSavedChars / 4);
    // Legacy compatibility field (kept for older clients; UI & new callers must use separated metrics below)
    const estimatedTokensSaved =
      totalCachedTokens + estimatedCompactionTokensAvoided;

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
      // Legacy top-level fields preserved for backward compatibility
      cacheHitRate,
      reusedSessionRuns,
      estimatedTokensSaved,
      // Separated provider-reported vs local-estimate vs session-continuity metrics (R06-D)
      providerUsage: {
        available: usageReportedRuns > 0,
        reportedRuns: usageReportedRuns,
        missingRuns: Math.max(0, totalRuns - usageReportedRuns),
        inputTokens: totalInputTokens,
        cachedInputTokens: totalCachedTokens,
        outputTokens: totalOutputTokens,
        totalTokens,
        cacheHitRate: providerCacheHitRate,
      },
      handoffCompression: {
        savedChars: totalSavedChars,
        estimatedTokensAvoided: estimatedCompactionTokensAvoided,
        isEstimate: true,
        method: "local_chars_div_4",
      },
      sessionContinuity: {
        briefSharedRuns,
        reusedThreadRuns: reusedSessionRuns,
      },
      dailyTrend: Array.from(dayMap.values()),
      byRole,
      byProject,
    };
  }

  /** @returns {void} */
  clear() {
    withFileLockSync(this.telemetryLockPath, () => {
      if (fs.existsSync(this.telemetryPath)) fs.unlinkSync(this.telemetryPath);
      this._writesSincePrune = 0;
    }, { timeoutMs: this.lockTimeoutMs, isPidAliveFn: this.isPidAliveFn, purpose: "telemetry clear" });
  }
}

/**
 * Evaluate a controlled A/B workflow cost comparison (direct CLI vs Conductor plugin) per R06-E.
 * Enforces full-lifecycle cost accounting (conductor, worker, review, rework, retry),
 * includes failed-sample costs in total cost, computes cost per passed task, and refuses to
 * report savings percentages when passedCount === 0 or billing/baseline metadata is incomplete.
 *
 * @param {{
 *   baseline?: { repoStartRef?: string, taskSpec?: string, model?: string, reasoningEffort?: string, acceptanceCriteria?: string, pricingBasis?: string },
 *   direct?: Array<{ passed: boolean, billingComplete?: boolean, durationMs?: number, costs?: Record<string, number> }>,
 *   conductor?: Array<{ passed: boolean, billingComplete?: boolean, durationMs?: number, costs?: Record<string, number> }>,
 * }} input
 */
function evaluateCostComparison(input = {}) {
  const baseline = input.baseline && typeof input.baseline === "object" ? input.baseline : {};
  const requiredBaselineFields = ["repoStartRef", "taskSpec", "model", "reasoningEffort", "acceptanceCriteria", "pricingBasis"];
  const missingBaseline = requiredBaselineFields.filter(
    (k) => !baseline[k] || !String(baseline[k]).trim()
  );

  const summarizeGroup = (samples) => {
    const list = Array.isArray(samples) ? samples : [];
    let passedCount = 0;
    let failedCount = 0;
    let totalCost = 0;
    let totalDurationMs = 0;
    let billingComplete = list.length > 0;
    const stageCosts = { conductor: 0, worker: 0, review: 0, rework: 0, retry: 0 };

    for (const s of list) {
      if (!s || typeof s !== "object") {
        billingComplete = false;
        continue;
      }
      if (s.passed) passedCount += 1;
      else failedCount += 1;
      if (s.billingComplete === false) billingComplete = false;

      const dur = Number(s.durationMs || 0);
      if (Number.isFinite(dur) && dur >= 0) totalDurationMs += dur;

      const c = s.costs && typeof s.costs === "object" && !Array.isArray(s.costs) ? s.costs : null;
      if (!c) {
        billingComplete = false;
        continue;
      }
      let sampleCost = 0;
      let recognizedValidStages = 0;
      for (const stage of ["conductor", "worker", "review", "rework", "retry"]) {
        if (!Object.prototype.hasOwnProperty.call(c, stage)) continue;
        const val = c[stage];
        if (val === undefined) continue;
        if (typeof val !== "number" || !Number.isFinite(val) || val < 0) {
          billingComplete = false;
        } else {
          stageCosts[stage] += val;
          sampleCost += val;
          recognizedValidStages += 1;
        }
      }
      // Every sample must provide at least one valid recognized stage amount (empty {} or unknown-only keys block savings claims).
      if (recognizedValidStages === 0) {
        billingComplete = false;
      }
      // Failed sample costs are explicitly included in totalCost
      totalCost += sampleCost;
    }

    const sampleCount = list.length;
    const passRate = sampleCount > 0 ? Math.round((passedCount / sampleCount) * 1000) / 10 : 0;
    const costPerPassedTask =
      billingComplete && passedCount > 0 ? Math.round((totalCost / passedCount) * 1e6) / 1e6 : null;

    return {
      sampleCount,
      passedCount,
      failedCount,
      passRate,
      billingComplete,
      totalCost: Math.round(totalCost * 1e6) / 1e6,
      totalDurationMs,
      stageCosts,
      costPerPassedTask,
    };
  };

  const direct = summarizeGroup(input.direct);
  const conductor = summarizeGroup(input.conductor);

  /** @type {string[]} */
  const blockedReasons = [];
  if (missingBaseline.length > 0) {
    blockedReasons.push(`Missing controlled baseline metadata: ${missingBaseline.join(", ")}.`);
  }
  if (!direct.billingComplete) blockedReasons.push("Direct workflow billing is incomplete or empty.");
  if (!conductor.billingComplete) blockedReasons.push("Conductor workflow billing is incomplete or empty.");
  if (direct.passedCount === 0) blockedReasons.push("Direct workflow has 0 passed tasks.");
  if (conductor.passedCount === 0) blockedReasons.push("Conductor workflow has 0 passed tasks.");

  let savingsPercent = null;
  const reportable =
    blockedReasons.length === 0 &&
    typeof direct.costPerPassedTask === "number" &&
    direct.costPerPassedTask > 0 &&
    typeof conductor.costPerPassedTask === "number";

  if (reportable) {
    savingsPercent =
      Math.round(
        ((/** @type {number} */ (direct.costPerPassedTask) - /** @type {number} */ (conductor.costPerPassedTask)) /
          /** @type {number} */ (direct.costPerPassedTask)) *
          1000
      ) / 10;
  } else if (blockedReasons.length === 0 && direct.costPerPassedTask === 0) {
    blockedReasons.push("Direct baseline costPerPassedTask is 0; savings ratio undefined.");
  }

  return {
    reportable,
    savingsPercent,
    blockedReasons,
    baseline,
    direct,
    conductor,
  };
}

module.exports = {
  TelemetryStore,
  MAX_TELEMETRY_RECORDS,
  evaluateCostComparison,
};
