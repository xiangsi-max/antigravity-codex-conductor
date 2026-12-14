// @ts-check
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { canonicalPath } = require("./git-audit");
const { withFileLockSync, atomicWriteFileSync } = require("./file-lock");

const MAX_SESSIONS = 40;
const MAX_HANDOFFS = 8;
const MAX_DELETED_SESSIONS = 200;
const RESERVED_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const hasOwn = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);

class SessionConflictError extends Error {
  /**
   * @param {string} message
   * @param {{ key?: string, expectedRevision?: number, currentRevision?: number }} [meta]
   */
  constructor(message, meta = {}) {
    super(message);
    this.name = "SessionConflictError";
    this.code = "ECONFLICT";
    this.key = meta.key || null;
    this.expectedRevision = typeof meta.expectedRevision === "number" ? meta.expectedRevision : null;
    this.currentRevision = typeof meta.currentRevision === "number" ? meta.currentRevision : null;
  }
}

function createNullDict() {
  return Object.create(null);
}

/**
 * Build a deterministic warm-thread lane key scoped by `(sandbox, provider)`.
 * @param {string | null | undefined} sandbox
 * @param {string | null | undefined} provider
 * @returns {string}
 */
function buildThreadLaneKey(sandbox, provider) {
  const sb = String(sandbox || "read-only").trim() || "read-only";
  const prov = provider ? String(provider).trim() : "";
  return `${sb}::${prov}`;
}

/**
 * Sanitize an `activeThreads` map read from disk or memory against prototype-polluting keys.
 * @param {any} raw
 * @returns {Record<string, any>}
 */
function cloneActiveThreadsMap(raw) {
  const out = createNullDict();
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw)) {
    if (!hasOwn(raw, k) || RESERVED_KEYS.has(k)) continue;
    if (!v || typeof v !== "object" || !v.threadId) continue;
    out[k] = {
      threadId: String(v.threadId),
      cwd: v.cwd ? String(v.cwd) : null,
      sandbox: v.sandbox ? String(v.sandbox) : null,
      autoApprove: Boolean(v.autoApprove),
      profile: v.profile ? String(v.profile) : null,
      provider: v.provider ? String(v.provider) : null,
      briefRev: Number(v.briefRev || 0),
      updatedAt: v.updatedAt ? String(v.updatedAt) : null,
    };
  }
  return out;
}

/**
 * Extract legacy top-level `activeThread*` metadata as a lane entry when present.
 * @param {any} session
 */
function legacyTopLevelThreadEntry(session) {
  if (!session || !session.activeThreadId) return null;
  return {
    threadId: String(session.activeThreadId),
    cwd: session.activeThreadCwd ? String(session.activeThreadCwd) : null,
    sandbox: session.activeThreadSandbox ? String(session.activeThreadSandbox) : null,
    autoApprove: Boolean(session.activeThreadAutoApprove),
    profile: session.activeThreadProfile ? String(session.activeThreadProfile) : null,
    provider: session.activeThreadProvider ? String(session.activeThreadProvider) : null,
    briefRev: Number(session.activeThreadBriefRev || 0),
    updatedAt: session.updatedAt ? String(session.updatedAt) : null,
  };
}

/**
 * List all bound thread entries in a session (per-lane `activeThreads`, or legacy top-level fallback).
 * @param {any} session
 * @returns {Array<Record<string, any>>}
 */
function listBoundThreads(session) {
  if (!session || typeof session !== "object") return [];
  const map = cloneActiveThreadsMap(session.activeThreads);
  const entries = Object.values(map);
  if (entries.length > 0) {
    return entries.sort((a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0));
  }
  const legacy = legacyTopLevelThreadEntry(session);
  return legacy ? [legacy] : [];
}

/**
 * Resolve the warm thread bound to `(sandbox, provider)` in a session.
 * Falls back to legacy top-level `activeThread*` when `activeThreads` has not yet been populated.
 * @param {any} session
 * @param {{ sandbox?: string | null, provider?: string | null }} lane
 */
function getThreadForLane(session, { sandbox, provider } = {}) {
  const laneKey = buildThreadLaneKey(sandbox, provider);
  if (!session || typeof session !== "object") {
    return { laneKey, thread: null, matchedExactLane: false };
  }
  const map = cloneActiveThreadsMap(session.activeThreads);
  if (hasOwn(map, laneKey) && map[laneKey]) {
    return { laneKey, thread: map[laneKey], matchedExactLane: true };
  }
  if (Object.keys(map).length === 0) {
    const legacy = legacyTopLevelThreadEntry(session);
    if (
      legacy &&
      legacy.sandbox === (sandbox || null) &&
      (legacy.provider || null) === (provider || null)
    ) {
      return { laneKey, thread: legacy, matchedExactLane: true };
    }
  }
  return { laneKey, thread: null, matchedExactLane: false };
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
   * @param {{ dataDir?: string, now?: () => number, lockTimeoutMs?: number, isPidAliveFn?: (pid: number) => boolean }} [opts]
   */
  constructor(opts = {}) {
    this.dataDir = path.resolve(
      opts.dataDir || path.join(os.homedir(), ".gemini", "codex-conductor-data")
    );
    this.sessionsPath = path.join(this.dataDir, "sessions.json");
    this.sessionsLockPath = path.join(this.dataDir, "sessions.json.lock");
    this.now = opts.now || Date.now;
    this.lockTimeoutMs = typeof opts.lockTimeoutMs === "number" ? opts.lockTimeoutMs : 5000;
    this.isPidAliveFn = opts.isPidAliveFn;
    /** @type {Record<string, any>} */
    this.sessions = createNullDict();
    /** @type {Record<string, string>} */
    this._deletedSessions = createNullDict();
    /** @type {Map<string, number>} */
    this._knownBriefRevisions = new Map();
    this.load();
  }

  _readDiskSessions() {
    if (!fs.existsSync(this.sessionsPath)) {
      return { sessions: createNullDict(), deletedSessions: createNullDict() };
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
      const deleted = createNullDict();
      if (parsed && parsed.deletedSessions && typeof parsed.deletedSessions === "object") {
        for (const [k, ts] of Object.entries(parsed.deletedSessions)) {
          if (!hasOwn(parsed.deletedSessions, k) || RESERVED_KEYS.has(k)) continue;
          if (typeof ts === "string" && ts) deleted[k] = ts;
        }
      }
      return { sessions: next, deletedSessions: deleted };
    } catch {
      return { sessions: createNullDict(), deletedSessions: createNullDict() };
    }
  }

  load() {
    const disk = this._readDiskSessions();
    this.sessions = disk.sessions;
    this._deletedSessions = disk.deletedSessions;
    this._knownBriefRevisions.clear();
    for (const [k, v] of Object.entries(this.sessions)) {
      if (hasOwn(this.sessions, k) && v) {
        this._knownBriefRevisions.set(k, Number(v.briefRevision || 1));
      }
    }
  }

  _pruneSessionsMap(map, deletedMap) {
    const keys = Object.keys(map);
    if (keys.length > MAX_SESSIONS) {
      keys.sort((a, b) => Date.parse(map[a]?.updatedAt || 0) - Date.parse(map[b]?.updatedAt || 0));
      const nowIso = new Date(this.now()).toISOString();
      for (const oldKey of keys.slice(0, keys.length - MAX_SESSIONS)) {
        delete map[oldKey];
        deletedMap[oldKey] = nowIso;
      }
    }
    const delEntries = Object.entries(deletedMap).filter(([, ts]) => typeof ts === "string" && ts);
    if (delEntries.length > MAX_DELETED_SESSIONS) {
      delEntries.sort((a, b) => Date.parse(a[1] || "0") - Date.parse(b[1] || "0"));
      const pruned = createNullDict();
      for (const [k, ts] of delEntries.slice(-MAX_DELETED_SESSIONS)) {
        pruned[k] = ts;
      }
      return pruned;
    }
    return deletedMap;
  }

  _pruneIfNeeded() {
    this._deletedSessions = this._pruneSessionsMap(this.sessions, this._deletedSessions);
  }

  _writeSessionsFileAtomic(sessionsMap, deletedMap) {
    const cappedDeleted = this._pruneSessionsMap(sessionsMap, deletedMap);
    atomicWriteFileSync(
      this.sessionsPath,
      JSON.stringify({ version: 1, sessions: sessionsMap, deletedSessions: cappedDeleted }, null, 2),
      { encoding: "utf8" }
    );
    this.sessions = sessionsMap;
    this._deletedSessions = cappedDeleted;
    this._knownBriefRevisions.clear();
    for (const [k, v] of Object.entries(this.sessions)) {
      if (hasOwn(this.sessions, k) && v) {
        this._knownBriefRevisions.set(k, Number(v.briefRevision || 1));
      }
    }
  }

  save() {
    withFileLockSync(
      this.sessionsLockPath,
      () => {
        const disk = this._readDiskSessions();
        /** @type {Record<string, string>} */
        const mergedDeleted = Object.assign(Object.create(null), disk.deletedSessions);
        for (const [k, ts] of Object.entries(this._deletedSessions || {})) {
          if (!mergedDeleted[k] || String(ts) > String(mergedDeleted[k])) {
            mergedDeleted[k] = ts;
          }
        }

        /** @type {Record<string, any>} */
        const mergedSessions = Object.create(null);
        for (const [k, entry] of Object.entries(disk.sessions || {})) {
          if (!hasOwn(disk.sessions, k) || !entry) continue;
          const tomb = mergedDeleted[k];
          if (tomb && (!entry.updatedAt || String(entry.updatedAt) <= String(tomb))) continue;
          mergedSessions[k] = entry;
        }

        for (const [k, localEntry] of Object.entries(this.sessions || {})) {
          if (!hasOwn(this.sessions, k) || !localEntry) continue;
          const tomb = mergedDeleted[k];
          if (tomb && (!localEntry.updatedAt || String(localEntry.updatedAt) <= String(tomb))) continue;
          const diskEntry = mergedSessions[k];
          if (!diskEntry) {
            mergedSessions[k] = localEntry;
            continue;
          }
          const localRev = Number(localEntry.briefRevision || 1);
          const diskRev = Number(diskEntry.briefRevision || 1);
          const localTs = Date.parse(localEntry.updatedAt || 0);
          const diskTs = Date.parse(diskEntry.updatedAt || 0);
          const mergedThreads = cloneActiveThreadsMap(diskEntry.activeThreads);
          const localThreads = cloneActiveThreadsMap(localEntry.activeThreads);
          for (const [laneKey, lThread] of Object.entries(localThreads)) {
            const dThread = mergedThreads[laneKey];
            if (!dThread || Date.parse(lThread.updatedAt || 0) >= Date.parse(dThread.updatedAt || 0)) {
              mergedThreads[laneKey] = lThread;
            }
          }
          if (localRev > diskRev || (localRev === diskRev && localTs >= diskTs)) {
            mergedSessions[k] = { ...localEntry, activeThreads: mergedThreads };
          } else {
            mergedSessions[k] = { ...diskEntry, activeThreads: mergedThreads };
          }
        }

        this._writeSessionsFileAtomic(mergedSessions, mergedDeleted);
      },
      {
        timeoutMs: this.lockTimeoutMs,
        purpose: "sessions.json",
        now: this.now,
        isPidAliveFn: this.isPidAliveFn,
      }
    );
  }

  _resolveLegacyPosixKeyIn(map, key) {
    if (process.platform === "win32" || !path.isAbsolute(key)) return null;
    const legacyKey = key.toLowerCase();
    if (legacyKey === key || !hasOwn(map, legacyKey)) return null;
    const entry = map[legacyKey];
    if (!entry || typeof entry !== "object") return null;
    if (entry.cwd && String(entry.cwd).toLowerCase() !== legacyKey) return null;
    const collidingOther = Object.keys(map).some(
      (k) => hasOwn(map, k) && k !== legacyKey && k.toLowerCase() === legacyKey
    );
    return collidingOther ? null : legacyKey;
  }

  _resolveLegacyPosixKey(key) {
    return this._resolveLegacyPosixKeyIn(this.sessions, key);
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
   * Acquires cross-process lock, re-reads latest disk state, verifies optimistic revision,
   * and merges cleanly without clobbering other workspace briefs.
   * @param {string} keyOrCwd
   * @param {Record<string, any>} patch
   */
  upsertBrief(keyOrCwd, patch = {}) {
    const key = normalizeSessionKey(keyOrCwd);
    const hasExpected =
      typeof patch.expectedBriefRevision === "number" && Number.isFinite(patch.expectedBriefRevision);
    const knownRev = this._knownBriefRevisions.has(key) ? this._knownBriefRevisions.get(key) : null;

    return withFileLockSync(
      this.sessionsLockPath,
      () => {
        const disk = this._readDiskSessions();
        const sessionsMap = disk.sessions;
        const deletedMap = disk.deletedSessions;

        const nowIso = new Date(this.now()).toISOString();
        let existingRec = hasOwn(sessionsMap, key) ? sessionsMap[key] : null;
        if (!existingRec) {
          const legacyKey = this._resolveLegacyPosixKeyIn(sessionsMap, key);
          if (legacyKey) {
            existingRec = { ...sessionsMap[legacyKey], key };
            delete sessionsMap[legacyKey];
          }
        }

        const diskRev = existingRec ? Number(existingRec.briefRevision || 1) : 0;
        if (hasExpected && diskRev !== patch.expectedBriefRevision) {
          throw new SessionConflictError(
            `Session conflict for "${key}": expected briefRevision ${patch.expectedBriefRevision}, but current disk revision is ${diskRev}. Refresh session context and retry.`,
            { key, expectedRevision: patch.expectedBriefRevision, currentRevision: diskRev }
          );
        }
        if (!hasExpected && knownRev !== null && existingRec && diskRev > knownRev) {
          throw new SessionConflictError(
            `Session conflict for "${key}": brief was updated by another instance (your revision ${knownRev}, current disk revision ${diskRev}). Refresh session context and retry.`,
            { key, expectedRevision: knownRev, currentRevision: diskRev }
          );
        }

        const isExisting = Boolean(existingRec);
        const resolvedCwd = patch.cwd ? path.resolve(String(patch.cwd)) : (existingRec?.cwd || null);
        const existing = isExisting
          ? {
              ...existingRec,
              decisions: Array.isArray(existingRec.decisions) ? existingRec.decisions.slice() : [],
              constraints: Array.isArray(existingRec.constraints) ? existingRec.constraints.slice() : [],
              activeThreads: cloneActiveThreadsMap(existingRec.activeThreads),
              recentHandoffs: Array.isArray(existingRec.recentHandoffs) ? existingRec.recentHandoffs.slice() : [],
            }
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
              activeThreads: createNullDict(),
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
        sessionsMap[key] = existing;
        delete deletedMap[key];
        this._writeSessionsFileAtomic(sessionsMap, deletedMap);
        return this.sessions[key];
      },
      {
        timeoutMs: this.lockTimeoutMs,
        purpose: "sessions.json",
        now: this.now,
        isPidAliveFn: this.isPidAliveFn,
      }
    );
  }

  /**
   * Record a completed turn's thread ID and compact handoff summary for future continuity.
   * Re-reads latest disk state inside cross-process lock so concurrent briefs/turns merge cleanly.
   * @param {string} keyOrCwd
   * @param {{
   *   taskId: string,
   *   cwd?: string,
   *   role: string,
   *   threadId?: string | null,
   *   sandbox?: string | null,
   *   autoApprove?: boolean,
   *   profile?: string | null,
   *   provider?: string | null,
   *   bindThread?: boolean,
   *   briefRevision?: number,
   *   summary?: string,
   * }} turn
   */
  recordTurn(keyOrCwd, turn) {
    const key = normalizeSessionKey(keyOrCwd);
    return withFileLockSync(
      this.sessionsLockPath,
      () => {
        const disk = this._readDiskSessions();
        const sessionsMap = disk.sessions;
        const deletedMap = disk.deletedSessions;
        const nowIso = new Date(this.now()).toISOString();

        let cur = hasOwn(sessionsMap, key) ? sessionsMap[key] : null;
        if (!cur) {
          const legacyKey = this._resolveLegacyPosixKeyIn(sessionsMap, key);
          if (legacyKey) {
            cur = { ...sessionsMap[legacyKey], key };
            delete sessionsMap[legacyKey];
          }
        }
        if (!cur) {
          const resolvedCwd = turn.cwd ? path.resolve(String(turn.cwd)) : null;
          cur = {
            key,
            label: turn.cwd ? path.basename(String(turn.cwd)) : key,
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
            activeThreads: createNullDict(),
            recentHandoffs: [],
            turnCount: 0,
            updatedAt: nowIso,
          };
        }

        cur.activeThreads = cloneActiveThreadsMap(cur.activeThreads);
        if (
          Object.keys(cur.activeThreads).length === 0 &&
          cur.activeThreadId &&
          !cur.activeThreadAutoApprove &&
          !cur.activeThreadProfile
        ) {
          const legacyEntry = legacyTopLevelThreadEntry(cur);
          if (legacyEntry) {
            const legacyLane = buildThreadLaneKey(legacyEntry.sandbox, legacyEntry.provider);
            cur.activeThreads[legacyLane] = legacyEntry;
          }
        }

        const isReusableTurn = Boolean(
          turn.bindThread === true &&
            turn.threadId &&
            !turn.autoApprove &&
            !turn.profile
        );
        if (isReusableTurn) {
          const threadCwd = turn.cwd ? canonicalPath(String(turn.cwd)) : cur.activeThreadCwd || null;
          const threadSandbox = turn.sandbox || null;
          const threadProvider = turn.provider || null;
          const threadBriefRev = Number(turn.briefRevision || cur.briefRevision || 1);
          const laneKey = buildThreadLaneKey(threadSandbox, threadProvider);
          cur.activeThreads[laneKey] = {
            threadId: String(turn.threadId),
            cwd: threadCwd,
            sandbox: threadSandbox,
            autoApprove: false,
            profile: null,
            provider: threadProvider,
            briefRev: threadBriefRev,
            updatedAt: nowIso,
          };
          cur.activeThreadId = String(turn.threadId);
          cur.activeThreadCwd = threadCwd;
          cur.activeThreadSandbox = threadSandbox;
          cur.activeThreadAutoApprove = false;
          cur.activeThreadProfile = null;
          cur.activeThreadProvider = threadProvider;
          cur.activeThreadBriefRev = threadBriefRev;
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
        sessionsMap[key] = cur;
        delete deletedMap[key];
        this._writeSessionsFileAtomic(sessionsMap, deletedMap);
        return this.sessions[key];
      },
      {
        timeoutMs: this.lockTimeoutMs,
        purpose: "sessions.json",
        now: this.now,
        isPidAliveFn: this.isPidAliveFn,
      }
    );
  }

  clearSession(keyOrCwd) {
    const key = normalizeSessionKey(keyOrCwd);
    return withFileLockSync(
      this.sessionsLockPath,
      () => {
        const disk = this._readDiskSessions();
        const sessionsMap = disk.sessions;
        const deletedMap = disk.deletedSessions;
        const legacyKey = !hasOwn(sessionsMap, key) ? this._resolveLegacyPosixKeyIn(sessionsMap, key) : null;
        const targetKey = hasOwn(sessionsMap, key) ? key : legacyKey;
        if (targetKey && hasOwn(sessionsMap, targetKey)) {
          delete sessionsMap[targetKey];
          deletedMap[key] = new Date(this.now()).toISOString();
          this._writeSessionsFileAtomic(sessionsMap, deletedMap);
          return true;
        }
        this.sessions = sessionsMap;
        this._deletedSessions = deletedMap;
        return false;
      },
      {
        timeoutMs: this.lockTimeoutMs,
        purpose: "sessions.json",
        now: this.now,
        isPidAliveFn: this.isPidAliveFn,
      }
    );
  }
}

module.exports = {
  SharedSessionStore,
  SessionConflictError,
  normalizeSessionKey,
  buildThreadLaneKey,
  getThreadForLane,
  listBoundThreads,
  buildSharedContextBlock,
};
