// @ts-check
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { canonicalPath, runGitCommand } = require("./git-audit");

const DEFAULT_SYNC_LOCK_TIMEOUT_MS = 5000;
const DEFAULT_SYNC_LOCK_RETRY_MS = 10;
const DEFAULT_ASYNC_LOCK_TIMEOUT_MS = 60000;
const DEFAULT_ASYNC_LOCK_RETRY_MS = 35;
const DEFAULT_CORRUPT_GRACE_MS = 15000;
const DEFAULT_HEARTBEAT_MS = 5000;

const _sleepArray = new Int32Array(new SharedArrayBuffer(4));

/**
 * Atomically replace a file using a unique sibling temporary file.
 * Preserves explicit POSIX permissions (bypassing umask via `chmodSync`).
 * @param {string} targetPath
 * @param {string | Buffer | Uint8Array} data
 * @param {{ encoding?: BufferEncoding, mode?: number, allowCopyFallback?: boolean }} [opts]
 */
function atomicWriteFileSync(targetPath, data, opts = {}) {
  const tmpPath = `${targetPath}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
  try {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(tmpPath, data, {
      encoding: opts.encoding ?? "utf8",
      ...(opts.mode !== undefined ? { mode: opts.mode } : {}),
    });
    if (opts.mode !== undefined && process.platform !== "win32") {
      try {
        fs.chmodSync(tmpPath, opts.mode);
      } catch {
        // Best-effort chmod when filesystem does not support POSIX modes
      }
    }
    let renamed = false;
    let lastRenameErr = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        fs.renameSync(tmpPath, targetPath);
        renamed = true;
        break;
      } catch (err) {
        const code = err && /** @type {any} */ (err).code;
        if (!["EPERM", "EBUSY", "EACCES"].includes(code)) throw err;
        lastRenameErr = err;
        if (attempt < 2) sleepSync(15);
      }
    }
    if (!renamed) {
      if (!lastRenameErr) throw new Error(`Failed to rename ${tmpPath} -> ${targetPath}`);
      if (opts.allowCopyFallback === false) throw lastRenameErr;
      try {
        const targetStat = fs.lstatSync(targetPath);
        if (targetStat.isSymbolicLink() || !targetStat.isFile()) {
          throw new Error(`Refusing non-atomic copy fallback onto symlink or non-file: ${targetPath}`);
        }
      } catch (statErr) {
        if (!statErr || /** @type {any} */ (statErr).code !== "ENOENT") throw statErr;
      }
      fs.copyFileSync(tmpPath, targetPath);
      try { fs.unlinkSync(tmpPath); } catch { /* Best-effort cleanup after copy. */ }
    }
  } catch (err) {
    try { fs.unlinkSync(tmpPath); } catch { /* Best-effort temporary file cleanup. */ }
    throw err;
  }
}

/**
 * Sleep synchronously without busy-spinning CPU.
 * @param {number} ms
 */
function sleepSync(ms) {
  const dur = Math.max(1, Math.floor(ms));
  try {
    Atomics.wait(_sleepArray, 0, 0, dur);
  } catch {
    const end = Date.now() + dur;
    while (Date.now() < end) {
      // Fallback only if Atomics.wait is disallowed on main thread
    }
  }
}

/**
 * Check whether an OS PID is currently alive.
 * @param {number | null | undefined} pid
 * @returns {boolean}
 */
function isPidAlive(pid) {
  if (!pid || typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return Boolean(err && /** @type {any} */ (err).code === "EPERM");
  }
}

class LockTimeoutError extends Error {
  /**
   * @param {string} message
   * @param {{ lockPath?: string, holder?: any, retryable?: boolean }} [meta]
   */
  constructor(message, meta = {}) {
    super(message);
    this.name = "LockTimeoutError";
    this.code = "ELOCKTIMEOUT";
    this.retryable = meta.retryable !== false;
    this.lockPath = meta.lockPath || null;
    this.holder = meta.holder || null;
  }
}

/**
 * Validate whether parsed JSON represents a valid lock record with a positive integer PID.
 * Rejects empty objects `{}`, primitives, or arrays so malformed lock metadata qualifies as corrupt.
 * @param {any} parsed
 * @returns {boolean}
 */
function isValidLockRecord(parsed) {
  return Boolean(
    parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      typeof parsed.pid === "number" &&
      Number.isInteger(parsed.pid) &&
      parsed.pid > 0
  );
}

/**
 * Read and parse an existing lock file safely without following symlinks or non-regular files.
 * @param {string} lockPath
 */
function readLockMetadata(lockPath) {
  try {
    const lstat = fs.lstatSync(lockPath);
    if (lstat.isSymbolicLink()) {
      return { exists: true, isSymlink: true, isRegularFile: false, parsed: null, mtimeMs: lstat.mtimeMs, empty: false };
    }
    if (!lstat.isFile()) {
      return { exists: true, isSymlink: false, isRegularFile: false, parsed: null, mtimeMs: lstat.mtimeMs, empty: false };
    }
    const raw = fs.readFileSync(lockPath, "utf8");
    if (!raw.trim()) {
      return { exists: true, isSymlink: false, isRegularFile: true, parsed: null, mtimeMs: lstat.mtimeMs, empty: true };
    }
    try {
      const parsed = JSON.parse(raw);
      return {
        exists: true,
        isSymlink: false,
        isRegularFile: true,
        parsed: isValidLockRecord(parsed) ? parsed : null,
        mtimeMs: lstat.mtimeMs,
        empty: false,
      };
    } catch {
      return { exists: true, isSymlink: false, isRegularFile: true, parsed: null, mtimeMs: lstat.mtimeMs, empty: false };
    }
  } catch (err) {
    const code = err && /** @type {any} */ (err).code;
    if (code === "ENOENT") {
      return { exists: false, isSymlink: false, isRegularFile: false, parsed: null, mtimeMs: 0, empty: false };
    }
    return { exists: true, isSymlink: false, isRegularFile: false, parsed: null, mtimeMs: Date.now(), empty: false };
  }
}

/**
 * Refresh a lockfile heartbeat only if `lockPath` is still a regular non-symlink file owned by `lockId`.
 * Uses `O_NOFOLLOW` + `fstatSync` when supported so a replaced symlink target can never be overwritten.
 * @param {string} lockPath
 * @param {string} lockId
 * @param {Record<string, any>} payload
 * @param {() => number} nowFn
 */
function refreshLockHeartbeat(lockPath, lockId, payload, nowFn) {
  const cur = readLockMetadata(lockPath);
  if (!cur.exists || cur.isSymlink || !cur.isRegularFile || !cur.parsed || cur.parsed.lockId !== lockId) {
    return;
  }
  const refreshed = JSON.stringify({ ...payload, updatedAt: new Date(nowFn()).toISOString() });
  const noFollow = typeof fs.constants.O_NOFOLLOW === "number" ? fs.constants.O_NOFOLLOW : 0;
  let fd;
  try {
    fd = fs.openSync(lockPath, fs.constants.O_WRONLY | fs.constants.O_TRUNC | noFollow);
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return;
    fs.writeFileSync(fd, refreshed, "utf8");
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* Ignore close failure */ }
    }
  }
}

/**
 * Try to reclaim a stale lock ONLY when holder process exit is verified (or file is corrupt beyond grace).
 * Never forcefully steals a lock while its holder PID is alive.
 * @param {string} lockPath
 * @param {{ now?: () => number, hostname?: string, isPidAliveFn?: (pid: number) => boolean, corruptGraceMs?: number }} [opts]
 * @returns {{ reclaimed: boolean, holder: any }}
 */
function tryReclaimStaleLock(lockPath, opts = {}) {
  const nowFn = opts.now || Date.now;
  const host = opts.hostname || os.hostname();
  const checkAlive = opts.isPidAliveFn || isPidAlive;
  const corruptGraceMs =
    typeof opts.corruptGraceMs === "number" && opts.corruptGraceMs >= 0
      ? opts.corruptGraceMs
      : DEFAULT_CORRUPT_GRACE_MS;

  const info = readLockMetadata(lockPath);
  if (info.isSymlink) {
    return { reclaimed: false, isSymlink: true, holder: null };
  }
  if (!info.exists) {
    return { reclaimed: true, isSymlink: false, holder: null };
  }

  const parsed = info.parsed;
  const isCandidateDeadHolder = Boolean(
    parsed &&
      typeof parsed === "object" &&
      typeof parsed.pid === "number" &&
      (!parsed.hostname || parsed.hostname === host) &&
      !checkAlive(parsed.pid)
  );
  const isCandidateCorrupt = Boolean(!parsed && nowFn() - info.mtimeMs >= corruptGraceMs);

  if (!isCandidateDeadHolder && !isCandidateCorrupt) {
    return { reclaimed: false, holder: parsed || null };
  }

  // Serialize stale-lock reclamation using an exclusive `.reclaim` guard lockfile with unique ownership token.
  const reclaimPath = `${lockPath}.reclaim`;
  const reclaimId = crypto.randomBytes(8).toString("hex");
  const reclaimPayload = {
    lockId: reclaimId,
    pid: process.pid,
    hostname: host,
    targetLockId: parsed && typeof parsed.lockId === "string" ? parsed.lockId : null,
    createdAt: new Date(nowFn()).toISOString(),
  };

  let acquiredReclaim = tryCreateLockFile(reclaimPath, reclaimPayload);
  if (!acquiredReclaim) {
    // Only recover an abandoned `.reclaim` file if its owner PID is confirmed dead on this host
    // or it is unparseable beyond the corrupt grace window. Claim it via atomic rename before unlink
    // so two concurrent reclaimers cannot both unlink a live replacement `.reclaim`.
    const reclaimInfo = readLockMetadata(reclaimPath);
    if (reclaimInfo.isSymlink) {
      return { reclaimed: false, isSymlink: true, holder: parsed || null };
    }
    if (reclaimInfo.exists && reclaimInfo.isRegularFile) {
      const rp = reclaimInfo.parsed;
      const deadReclaimer = Boolean(
        rp &&
          typeof rp === "object" &&
          typeof rp.pid === "number" &&
          (!rp.hostname || rp.hostname === host) &&
          !checkAlive(rp.pid)
      );
      const corruptReclaimer = Boolean(!rp && nowFn() - reclaimInfo.mtimeMs >= Math.max(corruptGraceMs, 5000));
      if (deadReclaimer || corruptReclaimer) {
        const claimedDeadPath = `${reclaimPath}.dead-${process.pid}-${reclaimId}`;
        try {
          fs.renameSync(reclaimPath, claimedDeadPath);
          try { fs.unlinkSync(claimedDeadPath); } catch { /* Best-effort cleanup */ }
        } catch {
          // Another process already moved/removed it
        }
        acquiredReclaim = tryCreateLockFile(reclaimPath, reclaimPayload);
      }
    }
  }

  if (!acquiredReclaim) {
    // Another live reclaimer owns `.reclaim`; let it finish and retry on next poll.
    return { reclaimed: false, holder: parsed || null };
  }

  try {
    // Re-read inside the exclusive `.reclaim` critical section and verify ownership/staleness again.
    const latest = readLockMetadata(lockPath);
    if (latest.isSymlink) {
      return { reclaimed: false, isSymlink: true, holder: null };
    }
    if (!latest.exists) {
      return { reclaimed: true, isSymlink: false, holder: null };
    }
    const latestParsed = latest.parsed;
    if (latestParsed && typeof latestParsed === "object" && typeof latestParsed.pid === "number") {
      if (parsed && parsed.lockId && latestParsed.lockId !== parsed.lockId) {
        // Lock was already replaced by a new holder.
        return { reclaimed: false, holder: latestParsed };
      }
      const sameHost = !latestParsed.hostname || latestParsed.hostname === host;
      if (!sameHost || checkAlive(latestParsed.pid)) {
        return { reclaimed: false, holder: latestParsed };
      }
      try {
        fs.unlinkSync(lockPath);
        return { reclaimed: true, holder: latestParsed };
      } catch (err) {
        if (err && /** @type {any} */ (err).code === "ENOENT") {
          return { reclaimed: true, holder: latestParsed };
        }
        return { reclaimed: false, holder: latestParsed };
      }
    }

    // Corrupt/empty lockfile: re-verify age under `.reclaim` before removing.
    if (!latestParsed && nowFn() - latest.mtimeMs >= corruptGraceMs) {
      try {
        fs.unlinkSync(lockPath);
        return { reclaimed: true, holder: null };
      } catch (err) {
        if (err && /** @type {any} */ (err).code === "ENOENT") {
          return { reclaimed: true, holder: null };
        }
        return { reclaimed: false, holder: null };
      }
    }
    return { reclaimed: false, holder: latestParsed || null };
  } finally {
    releaseLockFile(reclaimPath, reclaimId);
  }
}

/**
 * Attempt single atomic exclusive creation of `lockPath`.
 * @param {string} lockPath
 * @param {Record<string, any>} payload
 * @returns {boolean}
 */
function tryCreateLockFile(lockPath, payload) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  const existing = fs.lstatSync(lockPath, { throwIfNoEntry: false });
  if (existing) return false;
  let fd;
  try {
    fd = fs.openSync(lockPath, "wx", 0o600);
    fs.writeFileSync(fd, JSON.stringify(payload), "utf8");
    return true;
  } catch (err) {
    const code = err && /** @type {any} */ (err).code;
    if (code === "EEXIST") return false;
    throw err;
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
 * Release a lock file ONLY if it still belongs to `lockId`.
 * @param {string} lockPath
 * @param {string} lockId
 */
function releaseLockFile(lockPath, lockId) {
  try {
    const info = readLockMetadata(lockPath);
    if (!info.exists || info.isSymlink || !info.isRegularFile) return;
    if (!info.parsed || info.parsed.lockId !== lockId) {
      return;
    }
    fs.unlinkSync(lockPath);
  } catch {
    // Best-effort release
  }
}

/**
 * Execute `fn` synchronously while holding an exclusive cross-process lock file.
 * @template T
 * @param {string} lockPath
 * @param {() => T} fn
 * @param {{
 *   timeoutMs?: number,
 *   retryDelayMs?: number,
 *   purpose?: string,
 *   now?: () => number,
 *   hostname?: string,
 *   isPidAliveFn?: (pid: number) => boolean,
 *   corruptGraceMs?: number,
 * }} [opts]
 * @returns {T}
 */
function withFileLockSync(lockPath, fn, opts = {}) {
  const nowFn = opts.now || Date.now;
  const timeoutMs =
    typeof opts.timeoutMs === "number" && Number.isFinite(opts.timeoutMs) && opts.timeoutMs >= 0
      ? opts.timeoutMs
      : DEFAULT_SYNC_LOCK_TIMEOUT_MS;
  const retryDelayMs =
    typeof opts.retryDelayMs === "number" && opts.retryDelayMs >= 1
      ? opts.retryDelayMs
      : DEFAULT_SYNC_LOCK_RETRY_MS;
  const host = opts.hostname || os.hostname();
  const lockId = crypto.randomBytes(8).toString("hex");
  const deadline = nowFn() + timeoutMs;
  let lastHolder = null;

  while (true) {
    const nowIso = new Date(nowFn()).toISOString();
    const payload = {
      lockId,
      pid: process.pid,
      hostname: host,
      purpose: opts.purpose || "state",
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    if (tryCreateLockFile(lockPath, payload)) {
      break;
    }
    const check = tryReclaimStaleLock(lockPath, {
      now: nowFn,
      hostname: host,
      isPidAliveFn: opts.isPidAliveFn,
      corruptGraceMs: opts.corruptGraceMs,
    });
    if (check.isSymlink) {
      throw new Error(`Refusing symlink lock file: ${lockPath}`);
    }
    lastHolder = check.holder;
    if (check.reclaimed && nowFn() < deadline) {
      if (tryCreateLockFile(lockPath, payload)) {
        break;
      }
    }
    if (nowFn() >= deadline) {
      const holderDesc = lastHolder && lastHolder.pid
        ? `pid=${lastHolder.pid}${lastHolder.purpose ? ` (${lastHolder.purpose})` : ""}`
        : "another active process";
      throw new LockTimeoutError(
        `Timed out waiting for lock ${path.basename(lockPath)} held by ${holderDesc}. Retry shortly.`,
        { lockPath, holder: lastHolder, retryable: true }
      );
    }
    sleepSync(Math.min(retryDelayMs, Math.max(1, deadline - nowFn())));
  }

  try {
    return fn();
  } finally {
    releaseLockFile(lockPath, lockId);
  }
}

/**
 * Resolve the cross-instance workspace write lock path for `cwd`.
 * - Inside a Git worktree: `<per-worktree git-dir>/codex-conductor.write.lock`
 *   so two instances targeting the SAME worktree (even with different dataDirs) serialize,
 *   while separate linked worktrees run in parallel without touching tracked files.
 * - Outside Git: `<os.tmpdir()>/codex-conductor-locks/<sha256(canonicalRoot)>.write.lock`.
 *
 * @param {string} cwd
 * @param {typeof execFile} [execFileFn]
 * @returns {Promise<{ lockPath: string, canonicalRoot: string, isGit: boolean }>}
 */
async function resolveWorkspaceLockPath(cwd, execFileFn = execFile) {
  const resolvedCwd = path.resolve(cwd);
  const [topRes, gitDirRes] = await Promise.all([
    runGitCommand(resolvedCwd, ["rev-parse", "--show-toplevel"], execFileFn, 10000),
    runGitCommand(resolvedCwd, ["rev-parse", "--git-dir"], execFileFn, 10000),
  ]);

  if (topRes.ok && gitDirRes.ok) {
    const rawTop = topRes.stdout.replace(/[\r\n]+$/, "");
    const rawGitDir = gitDirRes.stdout.replace(/[\r\n]+$/, "");
    if (rawTop && rawGitDir) {
      const absTop = path.resolve(rawTop);
      const absGitDir = path.isAbsolute(rawGitDir)
        ? path.resolve(rawGitDir)
        : path.resolve(resolvedCwd, rawGitDir);
      return {
        lockPath: path.join(canonicalPath(absGitDir), "codex-conductor.write.lock"),
        canonicalRoot: canonicalPath(absTop),
        isGit: true,
      };
    }
  }

  const canon = canonicalPath(resolvedCwd);
  const keyHash = crypto
    .createHash("sha256")
    .update(process.platform === "win32" ? canon.toLowerCase() : canon)
    .digest("hex")
    .slice(0, 24);
  return {
    lockPath: path.join(os.tmpdir(), "codex-conductor-locks", `${keyHash}.write.lock`),
    canonicalRoot: canon,
    isGit: false,
  };
}

/**
 * Acquire a cross-instance exclusive workspace write lock asynchronously.
 * Maintains a lightweight heartbeat timer and never steals a lock while holder PID is alive.
 *
 * @param {string} cwd
 * @param {{
 *   taskId?: string,
 *   timeoutMs?: number,
 *   retryIntervalMs?: number,
 *   heartbeatMs?: number,
 *   execFileFn?: typeof execFile,
 *   now?: () => number,
 *   hostname?: string,
 *   isPidAliveFn?: (pid: number) => boolean,
 *   corruptGraceMs?: number,
 *   isCancelled?: () => boolean,
 *   onCancel?: (fn: () => void) => void,
 *   onContended?: (info: { lockPath: string, canonicalRoot: string, holder: any }) => void,
 * }} [opts]
 * @returns {Promise<{
 *   acquired: boolean,
 *   cancelled?: boolean,
 *   lockPath: string,
 *   lockId: string,
 *   canonicalRoot: string,
 *   release: () => void,
 * }>}
 */
async function acquireWorkspaceLock(cwd, opts = {}) {
  const nowFn = opts.now || Date.now;
  const host = opts.hostname || os.hostname();
  const envTimeout = Number(process.env.CODEX_CONDUCTOR_WORKSPACE_LOCK_TIMEOUT_MS);
  const timeoutMs =
    typeof opts.timeoutMs === "number" && Number.isFinite(opts.timeoutMs) && opts.timeoutMs >= 0
      ? opts.timeoutMs
      : Number.isFinite(envTimeout) && envTimeout >= 0
        ? envTimeout
        : DEFAULT_ASYNC_LOCK_TIMEOUT_MS;
  const retryIntervalMs =
    typeof opts.retryIntervalMs === "number" && opts.retryIntervalMs >= 5
      ? opts.retryIntervalMs
      : DEFAULT_ASYNC_LOCK_RETRY_MS;
  const heartbeatMs =
    typeof opts.heartbeatMs === "number" && opts.heartbeatMs >= 0
      ? opts.heartbeatMs
      : DEFAULT_HEARTBEAT_MS;

  const { lockPath, canonicalRoot } = await resolveWorkspaceLockPath(cwd, opts.execFileFn);
  const lockId = crypto.randomBytes(8).toString("hex");
  const deadline = nowFn() + timeoutMs;
  let lastHolder = null;
  let waitWake = null;
  let notifiedContended = false;

  if (typeof opts.onCancel === "function") {
    opts.onCancel(() => {
      if (waitWake) {
        const w = waitWake;
        waitWake = null;
        w();
      }
    });
  }

  while (true) {
    if (typeof opts.isCancelled === "function" && opts.isCancelled()) {
      return { acquired: false, cancelled: true, lockPath, lockId, canonicalRoot, release: () => {} };
    }

    const nowIso = new Date(nowFn()).toISOString();
    const payload = {
      lockId,
      pid: process.pid,
      hostname: host,
      purpose: "workspace-write",
      taskId: opts.taskId || null,
      canonicalRoot,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const finishAcquired = () => {
      let released = false;
      /** @type {NodeJS.Timeout | null} */
      let hbTimer = null;
      if (heartbeatMs > 0) {
        hbTimer = setInterval(() => {
          if (released) return;
          try {
            refreshLockHeartbeat(lockPath, lockId, payload, nowFn);
          } catch {
            // Non-fatal heartbeat failure
          }
        }, heartbeatMs);
        if (hbTimer && typeof hbTimer.unref === "function") hbTimer.unref();
      }

      const release = () => {
        if (released) return;
        released = true;
        if (hbTimer) {
          clearInterval(hbTimer);
          hbTimer = null;
        }
        releaseLockFile(lockPath, lockId);
      };

      return { acquired: true, lockPath, lockId, canonicalRoot, release };
    };

    if (tryCreateLockFile(lockPath, payload)) {
      return finishAcquired();
    }

    const check = tryReclaimStaleLock(lockPath, {
      now: nowFn,
      hostname: host,
      isPidAliveFn: opts.isPidAliveFn,
      corruptGraceMs: opts.corruptGraceMs,
    });
    if (check.isSymlink) {
      throw new Error(`Refusing symlink lock file: ${lockPath}`);
    }
    lastHolder = check.holder;
    if (check.reclaimed && nowFn() < deadline && tryCreateLockFile(lockPath, payload)) {
      return finishAcquired();
    }

    if (nowFn() >= deadline) {
      const holderDesc = lastHolder && lastHolder.pid
        ? `pid=${lastHolder.pid}${lastHolder.taskId ? `, task=${lastHolder.taskId}` : ""}`
        : "another active instance";
      throw new LockTimeoutError(
        `Workspace write lock for "${canonicalRoot}" is held by ${holderDesc}. Wait for it to finish and retry, or pass worktree=true for isolated parallel edits.`,
        { lockPath, holder: lastHolder, retryable: true }
      );
    }

    if (!notifiedContended && typeof opts.onContended === "function") {
      notifiedContended = true;
      try {
        opts.onContended({ lockPath, canonicalRoot, holder: lastHolder });
      } catch {
        // Ignore observer callback errors
      }
    }

    const sleepMs = Math.min(retryIntervalMs, Math.max(5, deadline - nowFn()));
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        waitWake = null;
        resolve();
      }, sleepMs);
      waitWake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }
}

/**
 * Execute an async function while holding an exclusive cross-process lock file (with heartbeat).
 * Rejects symlink lock files and respects deadline strictly.
 * @template T
 * @param {string} lockPath
 * @param {() => Promise<T>} fn
 * @param {{
 *   timeoutMs?: number,
 *   retryIntervalMs?: number,
 *   heartbeatMs?: number,
 *   purpose?: string,
 *   now?: () => number,
 *   hostname?: string,
 *   isPidAliveFn?: (pid: number) => boolean,
 *   corruptGraceMs?: number,
 * }} [opts]
 * @returns {Promise<T>}
 */
async function withFileLockAsync(lockPath, fn, opts = {}) {
  const nowFn = opts.now || Date.now;
  const timeoutMs =
    typeof opts.timeoutMs === "number" && Number.isFinite(opts.timeoutMs) && opts.timeoutMs >= 0
      ? opts.timeoutMs
      : DEFAULT_ASYNC_LOCK_TIMEOUT_MS;
  const retryIntervalMs =
    typeof opts.retryIntervalMs === "number" && opts.retryIntervalMs >= 5
      ? opts.retryIntervalMs
      : DEFAULT_ASYNC_LOCK_RETRY_MS;
  const heartbeatMs =
    typeof opts.heartbeatMs === "number" && opts.heartbeatMs >= 0
      ? opts.heartbeatMs
      : DEFAULT_HEARTBEAT_MS;
  const host = opts.hostname || os.hostname();
  const lockId = crypto.randomBytes(8).toString("hex");
  const deadline = nowFn() + timeoutMs;
  let lastHolder = null;
  let payload = null;

  while (true) {
    const nowIso = new Date(nowFn()).toISOString();
    payload = {
      lockId,
      pid: process.pid,
      hostname: host,
      purpose: opts.purpose || "async-op",
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    if (tryCreateLockFile(lockPath, payload)) {
      break;
    }
    const check = tryReclaimStaleLock(lockPath, {
      now: nowFn,
      hostname: host,
      isPidAliveFn: opts.isPidAliveFn,
      corruptGraceMs: opts.corruptGraceMs,
    });
    if (check.isSymlink) {
      throw new Error(`Refusing symlink lock file: ${lockPath}`);
    }
    lastHolder = check.holder;
    if (check.reclaimed && nowFn() < deadline && tryCreateLockFile(lockPath, payload)) {
      break;
    }
    if (nowFn() >= deadline) {
      const holderDesc = lastHolder && lastHolder.pid
        ? `pid=${lastHolder.pid}${lastHolder.purpose ? ` (${lastHolder.purpose})` : ""}`
        : "another active process";
      throw new LockTimeoutError(
        `Timed out waiting for lock ${path.basename(lockPath)} held by ${holderDesc}. Retry shortly.`,
        { lockPath, holder: lastHolder, retryable: true }
      );
    }
    const sleepMs = Math.min(retryIntervalMs, Math.max(5, deadline - nowFn()));
    await new Promise((resolve) => setTimeout(resolve, sleepMs));
  }

  let released = false;
  /** @type {NodeJS.Timeout | null} */
  let hbTimer = null;
  if (heartbeatMs > 0) {
    hbTimer = setInterval(() => {
      if (released) return;
      try {
        refreshLockHeartbeat(lockPath, lockId, payload, nowFn);
      } catch {
        // Non-fatal heartbeat failure
      }
    }, heartbeatMs);
    if (hbTimer && typeof hbTimer.unref === "function") hbTimer.unref();
  }

  try {
    return await fn();
  } finally {
    released = true;
    if (hbTimer) {
      clearInterval(hbTimer);
      hbTimer = null;
    }
    releaseLockFile(lockPath, lockId);
  }
}

module.exports = {
  LockTimeoutError,
  isPidAlive,
  atomicWriteFileSync,
  readLockMetadata,
  tryReclaimStaleLock,
  withFileLockSync,
  withFileLockAsync,
  resolveWorkspaceLockPath,
  acquireWorkspaceLock,
};
