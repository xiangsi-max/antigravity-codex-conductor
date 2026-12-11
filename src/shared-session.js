// @ts-check
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const MAX_SESSIONS = 40;
const MAX_HANDOFFS = 8;

/**
 * Derive a stable lowercase session key from an explicit key or directory path.
 * @param {string} [keyOrCwd]
 * @returns {string}
 */
function normalizeSessionKey(keyOrCwd) {
  const raw = String(keyOrCwd || "").trim();
  if (!raw) return "default";
  if (/^[a-z0-9_-]{2,64}$/i.test(raw) && !raw.includes("/") && !raw.includes("\\")) {
    return raw.toLowerCase();
  }
  try {
    return path.resolve(raw).toLowerCase();
  } catch {
    return raw.toLowerCase();
  }
}

/**
 * Format a compact shared brief header (< 1800 chars) so Codex always receives
 * user goals, decisions, constraints, and recent handoffs without wasting tokens.
 * @param {any} session
 * @param {string | Record<string, any>} [inlineContext]
 * @returns {string}
 */
function buildSharedContextBlock(session, inlineContext) {
  const lines = [];
  const goal =
    (typeof inlineContext === "object" && inlineContext?.goal) ||
    session?.goal ||
    "";
  const decisions = [
    ...(Array.isArray(session?.decisions) ? session.decisions : []),
    ...(typeof inlineContext === "object" && Array.isArray(inlineContext?.decisions)
      ? inlineContext.decisions
      : []),
  ].filter(Boolean);
  const constraints = [
    ...(Array.isArray(session?.constraints) ? session.constraints : []),
    ...(typeof inlineContext === "object" && Array.isArray(inlineContext?.constraints)
      ? inlineContext.constraints
      : []),
  ].filter(Boolean);

  if (goal) lines.push(`Goal: ${String(goal).trim()}`);
  if (decisions.length > 0) {
    lines.push(`Decisions: ${Array.from(new Set(decisions)).slice(-5).join(" | ")}`);
  }
  if (constraints.length > 0) {
    lines.push(`Constraints: ${Array.from(new Set(constraints)).slice(-5).join(" | ")}`);
  }
  if (typeof inlineContext === "string" && inlineContext.trim()) {
    lines.push(`Current Note: ${inlineContext.trim()}`);
  }
  const handoffs = Array.isArray(session?.recentHandoffs) ? session.recentHandoffs.slice(-3) : [];
  if (handoffs.length > 0) {
    lines.push("Recent Turns:");
    for (const h of handoffs) {
      lines.push(`- [${h.role}] ${h.summary}`);
    }
  }

  if (lines.length === 0) return "";
  const body = lines.join("\n");
  const capped = body.length > 1750 ? `${body.slice(0, 1750)}…` : body;
  return `[Shared Antigravity × Codex Session Context]\n${capped}`;
}

/**
 * Persists shared Antigravity <-> Codex requirements, architectural decisions,
 * and warm `codexThreadId` bindings per workspace/session key.
 */
class SharedSessionStore {
  /**
   * @param {{ dataDir?: string, now?: () => number }} [opts]
   */
  constructor(opts = {}) {
    this.dataDir = path.resolve(
      opts.dataDir || path.join(os.homedir(), ".gemini", "codex-conductor-data")
    );
    this.sessionsPath = path.join(this.dataDir, "sessions.json");
    this.now = opts.now || Date.now;
    /** @type {Record<string, any>} */
    this.sessions = {};
    this.load();
  }

  load() {
    if (!fs.existsSync(this.sessionsPath)) {
      this.sessions = {};
      return;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.sessionsPath, "utf8"));
      this.sessions =
        parsed && typeof parsed === "object" && parsed.sessions && typeof parsed.sessions === "object"
          ? parsed.sessions
          : {};
    } catch {
      this.sessions = {};
    }
  }

  _pruneIfNeeded() {
    const keys = Object.keys(this.sessions);
    if (keys.length <= MAX_SESSIONS) return;
    keys.sort((a, b) => Date.parse(this.sessions[a]?.updatedAt || 0) - Date.parse(this.sessions[b]?.updatedAt || 0));
    for (const oldKey of keys.slice(0, keys.length - MAX_SESSIONS)) {
      delete this.sessions[oldKey];
    }
  }

  save() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    this._pruneIfNeeded();
    const tmp = `${this.sessionsPath}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, sessions: this.sessions }, null, 2), "utf8");
    try {
      fs.renameSync(tmp, this.sessionsPath);
    } catch (err) {
      const code = err && /** @type {any} */ (err).code;
      if (code === "EPERM" || code === "EBUSY" || code === "EACCES") {
        fs.copyFileSync(tmp, this.sessionsPath);
        try {
          fs.unlinkSync(tmp);
        } catch {
          // Ignore
        }
      } else {
        throw err;
      }
    }
  }

  getSession(keyOrCwd) {
    const key = normalizeSessionKey(keyOrCwd);
    return this.sessions[key] || null;
  }

  listSessions() {
    return Object.values(this.sessions)
      .filter(Boolean)
      .sort((a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0));
  }

  /**
   * Create or update a workspace's shared goal, decisions, or constraints.
   * @param {string} keyOrCwd
   * @param {Record<string, any>} patch
   */
  upsertBrief(keyOrCwd, patch = {}) {
    const key = normalizeSessionKey(keyOrCwd);
    const nowIso = new Date(this.now()).toISOString();
    const existing = this.sessions[key] || {
      key,
      label: patch.label || (patch.cwd ? path.basename(String(patch.cwd)) : key),
      cwd: patch.cwd ? path.resolve(String(patch.cwd)) : null,
      goal: "",
      decisions: [],
      constraints: [],
      activeThreadId: null,
      activeThreadSandbox: null,
      activeThreadProvider: null,
      recentHandoffs: [],
      turnCount: 0,
      updatedAt: nowIso,
    };

    if (patch.label !== undefined) existing.label = String(patch.label || "").trim() || existing.label;
    if (patch.cwd !== undefined && patch.cwd) existing.cwd = path.resolve(String(patch.cwd));
    if (typeof patch.goal === "string") existing.goal = patch.goal.trim().slice(0, 600);
    if (Array.isArray(patch.decisions)) {
      existing.decisions = patch.decisions.map((d) => String(d).trim()).filter(Boolean).slice(-12);
    }
    if (typeof patch.appendDecision === "string" && patch.appendDecision.trim()) {
      const dec = patch.appendDecision.trim();
      if (!existing.decisions.includes(dec)) existing.decisions.push(dec);
      existing.decisions = existing.decisions.slice(-12);
    }
    if (Array.isArray(patch.constraints)) {
      existing.constraints = patch.constraints.map((c) => String(c).trim()).filter(Boolean).slice(-12);
    }
    if (typeof patch.appendConstraint === "string" && patch.appendConstraint.trim()) {
      const con = patch.appendConstraint.trim();
      if (!existing.constraints.includes(con)) existing.constraints.push(con);
      existing.constraints = existing.constraints.slice(-12);
    }

    existing.updatedAt = nowIso;
    this.sessions[key] = existing;
    this.save();
    return existing;
  }

  /**
   * Record a completed turn's thread ID and compact handoff summary for future continuity.
   * @param {string} keyOrCwd
   * @param {{
   *   taskId: string,
   *   cwd?: string,
   *   role: string,
   *   threadId?: string | null,
   *   sandbox?: string | null,
   *   provider?: string | null,
   *   bindThread?: boolean,
   *   summary?: string,
   * }} turn
   */
  recordTurn(keyOrCwd, turn) {
    const key = normalizeSessionKey(keyOrCwd);
    const cur = this.getSession(key) || this.upsertBrief(key, { cwd: turn.cwd || keyOrCwd });
    const nowIso = new Date(this.now()).toISOString();

    if (turn.bindThread !== false && turn.threadId) {
      cur.activeThreadId = String(turn.threadId);
      cur.activeThreadSandbox = turn.sandbox || null;
      cur.activeThreadProvider = turn.provider || null;
    }

    const compactSummary = String(turn.summary || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 260);
    if (compactSummary) {
      cur.recentHandoffs = [
        ...(Array.isArray(cur.recentHandoffs) ? cur.recentHandoffs : []),
        {
          ts: nowIso,
          taskId: turn.taskId,
          role: turn.role,
          summary: compactSummary,
        },
      ].slice(-MAX_HANDOFFS);
    }
    cur.turnCount = Number(cur.turnCount || 0) + 1;
    cur.updatedAt = nowIso;
    this.sessions[key] = cur;
    this.save();
    return cur;
  }

  clearSession(keyOrCwd) {
    const key = normalizeSessionKey(keyOrCwd);
    if (this.sessions[key]) {
      delete this.sessions[key];
      this.save();
      return true;
    }
    return false;
  }
}

module.exports = {
  SharedSessionStore,
  normalizeSessionKey,
  buildSharedContextBlock,
};
