// @ts-check
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { canonicalPath } = require("./git-audit");

const MAX_SESSIONS = 40;
const MAX_HANDOFFS = 8;
const RESERVED_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const hasOwn = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);

function createNullDict() {
  return Object.create(null);
}

/**
 * Resolve a normalized workspace/session key.
 * Preserves case on case-sensitive POSIX filesystems while normalizing Windows paths and explicit slug keys.
 * @param {string} [keyOrCwd]
 * @returns {string}
 */
function normalizeSessionKey(keyOrCwd) {
  const raw = String(keyOrCwd || "").trim();
  if (!raw || RESERVED_KEYS.has(raw.toLowerCase())) return "default";
  if (/^[a-z0-9_-]{2,64}$/i.test(raw) && !raw.includes("/") && !raw.includes("\\")) {
    return raw.toLowerCase();
  }
  try {
    const resolved = path.resolve(raw);
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  } catch {
    return process.platform === "win32" ? raw.toLowerCase() : raw;
  }
}

/**
 * Format a compact shared brief header (< 1800 chars) so Codex always receives
 * user goals, decisions, constraints, and recent handoffs without wasting tokens.
 * @param {any} session
 * @param {string | Record<string, any>} [inlineContext]
 * @returns {string}
 */
function buildSharedContextBlock(session, inlineContext, opts = {}) {
  const authoritative = Boolean(opts && opts.authoritativeUpdate);
  const lines = [];
  const hasInlineGoal = typeof inlineContext === "object" && inlineContext && Object.prototype.hasOwnProperty.call(inlineContext, "goal");
  const goal = hasInlineGoal ? (inlineContext.goal || "") : (session?.goal || "");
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

  if (goal) {
    lines.push(`Goal: ${String(goal).trim()}`);
  } else if (authoritative) {
    lines.push("Goal: (cleared — discard previous goal)");
  }
  if (decisions.length > 0) {
    lines.push(`Decisions: ${Array.from(new Set(decisions)).slice(-5).join(" | ")}`);
  } else if (authoritative) {
    lines.push("Decisions: (none — discard previous decisions)");
  }
  if (constraints.length > 0) {
    lines.push(`Constraints: ${Array.from(new Set(constraints)).slice(-5).join(" | ")}`);
  } else if (authoritative) {
    lines.push("Constraints: (none — discard previous constraints)");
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
  const header = authoritative
    ? "[Updated Shared Antigravity × Codex Session Context — Authoritative Replacement]"
    : "[Shared Antigravity × Codex Session Context]";
  return `${header}\n${capped}`;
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
    this.sessions = createNullDict();
    this.load();
  }

  load() {
    if (!fs.existsSync(this.sessionsPath)) {
      this.sessions = createNullDict();
      return;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.sessionsPath, "utf8"));
      const src =
        parsed && typeof parsed === "object" && parsed.sessions && typeof parsed.sessions === "object"
          ? parsed.sessions
          : null;
      const next = createNullDict();
      if (src) {
        for (const [k, v] of Object.entries(src)) {
          if (!hasOwn(src, k) || RESERVED_KEYS.has(k)) continue;
          if (!v || typeof v !== "object") continue;
          let targetKey = k;
          if (
            process.platform !== "win32" &&
            typeof v.cwd === "string" &&
            v.cwd &&
            k === v.cwd.toLowerCase() &&
            path.resolve(v.cwd) !== k
          ) {
            targetKey = normalizeSessionKey(v.cwd);
            v.key = targetKey;
          }
          next[targetKey] = v;
        }
      }
      this.sessions = next;
    } catch {
      this.sessions = createNullDict();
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

  _resolveLegacyPosixKey(key) {
    if (process.platform === "win32" || !path.isAbsolute(key)) return null;
    const legacyKey = key.toLowerCase();
    if (legacyKey === key || !hasOwn(this.sessions, legacyKey)) return null;
    const entry = this.sessions[legacyKey];
    if (!entry || typeof entry !== "object") return null;
    if (entry.cwd && String(entry.cwd).toLowerCase() !== legacyKey) return null;
    const collidingOther = Object.keys(this.sessions).some(
      (k) => hasOwn(this.sessions, k) && k !== legacyKey && k.toLowerCase() === legacyKey
    );
    return collidingOther ? null : legacyKey;
  }

  getSession(keyOrCwd) {
    const key = normalizeSessionKey(keyOrCwd);
    if (hasOwn(this.sessions, key)) return this.sessions[key];
    const legacyKey = this._resolveLegacyPosixKey(key);
    return legacyKey ? this.sessions[legacyKey] : null;
  }

  listSessions() {
    return Object.keys(this.sessions)
      .filter((k) => hasOwn(this.sessions, k) && this.sessions[k])
      .map((k) => this.sessions[k])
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
    let existingRec = hasOwn(this.sessions, key) ? this.sessions[key] : null;
    if (!existingRec) {
      const legacyKey = this._resolveLegacyPosixKey(key);
      if (legacyKey) {
        existingRec = { ...this.sessions[legacyKey], key };
        delete this.sessions[legacyKey];
      }
    }
    const isExisting = Boolean(existingRec);
    const resolvedCwd = patch.cwd ? path.resolve(String(patch.cwd)) : (existingRec?.cwd || null);
    const existing = isExisting
      ? existingRec
      : {
          key,
          label: patch.label || (patch.cwd ? path.basename(String(patch.cwd)) : key),
          cwd: resolvedCwd,
          canonicalCwd: resolvedCwd ? canonicalPath(resolvedCwd) : null,
          goal: "",
          decisions: [],
          constraints: [],
          briefRevision: 1,
          activeThreadId: null,
          activeThreadCwd: null,
          activeThreadSandbox: null,
          activeThreadAutoApprove: false,
          activeThreadProfile: null,
          activeThreadProvider: null,
          activeThreadBriefRev: 0,
          recentHandoffs: [],
          turnCount: 0,
          updatedAt: nowIso,
        };

    const prevSig = JSON.stringify([existing.goal, existing.decisions, existing.constraints]);

    if (patch.label !== undefined) existing.label = String(patch.label || "").trim() || existing.label;
    if (patch.cwd !== undefined && patch.cwd) {
      existing.cwd = path.resolve(String(patch.cwd));
      existing.canonicalCwd = canonicalPath(existing.cwd);
    } else if (existing.cwd && !existing.canonicalCwd) {
      existing.canonicalCwd = canonicalPath(existing.cwd);
    }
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

    const nextSig = JSON.stringify([existing.goal, existing.decisions, existing.constraints]);
    if (isExisting && prevSig !== nextSig) {
      existing.briefRevision = Number(existing.briefRevision || 1) + 1;
    } else if (!existing.briefRevision) {
      existing.briefRevision = 1;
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

    if (turn.bindThread === true && turn.threadId) {
      cur.activeThreadId = String(turn.threadId);
      cur.activeThreadCwd = turn.cwd ? canonicalPath(String(turn.cwd)) : cur.activeThreadCwd || null;
      cur.activeThreadSandbox = turn.sandbox || null;
      cur.activeThreadAutoApprove = Boolean(turn.autoApprove);
      cur.activeThreadProfile = turn.profile ? String(turn.profile) : null;
      cur.activeThreadProvider = turn.provider || null;
      cur.activeThreadBriefRev = Number(turn.briefRevision || cur.briefRevision || 1);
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
    if (hasOwn(this.sessions, key)) {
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
