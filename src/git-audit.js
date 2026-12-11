// @ts-check
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const MAX_HASH_BYTES = 2 * 1024 * 1024;

/**
 * Execute a short read-only git command without throwing.
 * @param {string} cwd
 * @param {string[]} args
 * @param {typeof execFile} [execFileFn]
 * @param {number} [timeoutMs]
 * @returns {Promise<{ ok: boolean, stdout: string, stderr: string }>}
 */
function runGitCommand(cwd, args, execFileFn = execFile, timeoutMs = 8000) {
  return new Promise((resolve) => {
    execFileFn(
      "git",
      args,
      { cwd, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          resolve({
            ok: false,
            stdout: String(stdout || ""),
            stderr: String(stderr || err.message || ""),
          });
          return;
        }
        resolve({ ok: true, stdout: String(stdout || ""), stderr: String(stderr || "") });
      }
    );
  });
}

/**
 * Resolve normalized git repository root for `cwd`, or `null` if not a git repo.
 * @param {string} cwd
 * @param {typeof execFile} [execFileFn]
 * @returns {Promise<string | null>}
 */
async function getGitRoot(cwd, execFileFn = execFile) {
  if (!cwd || !fs.existsSync(cwd)) return null;
  const res = await runGitCommand(cwd, ["rev-parse", "--show-toplevel"], execFileFn, 4000);
  if (!res.ok) return null;
  const raw = res.stdout.trim();
  return raw ? path.resolve(raw) : null;
}

/**
 * Compute lightweight fingerprint (`mtimeMs`, `size`, `sha1`) for a file path.
 * @param {string} absPath
 * @returns {{ mtimeMs: number, size: number, sha1: string | null } | null}
 */
function fingerprintFile(absPath) {
  try {
    const stat = fs.lstatSync(absPath);
    if (stat.isDirectory()) return null;
    let sha1 = null;
    if (stat.isFile() && stat.size <= MAX_HASH_BYTES) {
      try {
        const buf = fs.readFileSync(absPath);
        if (buf.length <= MAX_HASH_BYTES) {
          sha1 = crypto.createHash("sha1").update(buf).digest("hex");
        }
      } catch {
        sha1 = null;
      }
    }
    return {
      mtimeMs: Number(stat.mtimeMs || 0),
      size: Number(stat.size || 0),
      sha1,
    };
  } catch {
    return null;
  }
}

/**
 * Snapshot repository HEAD and dirty working tree paths with content fingerprints.
 * @param {string} cwd
 * @param {typeof execFile} [execFileFn]
 * @returns {Promise<{
 *   root: string,
 *   head: string | null,
 *   entries: Record<string, { code: string, fingerprint: { mtimeMs: number, size: number, sha1: string | null } | null }>
 * } | null>}
 */
async function snapshotGitWorkspace(cwd, execFileFn = execFile) {
  const root = await getGitRoot(cwd, execFileFn);
  if (!root) return null;

  const [headRes, statusRes] = await Promise.all([
    runGitCommand(root, ["rev-parse", "--verify", "HEAD"], execFileFn, 4000),
    runGitCommand(root, ["status", "--porcelain", "-uall", "-z"], execFileFn, 6000),
  ]);
  if (!statusRes.ok) return null;

  const head = headRes.ok ? headRes.stdout.trim() || null : null;
  /** @type {Record<string, { code: string, fingerprint: { mtimeMs: number, size: number, sha1: string | null } | null }>} */
  const entries = {};
  const tokens = statusRes.stdout.split("\0");
  for (let i = 0; i < tokens.length; i += 1) {
    const rec = tokens[i];
    if (!rec || rec.length < 4) continue;
    const code = rec.slice(0, 2);
    const relPath = rec.slice(3).replace(/\\/g, "/");
    if (code.includes("R") || code.includes("C")) {
      // Skip original source path token in NUL-separated porcelain output
      i += 1;
    }
    entries[relPath] = {
      code,
      fingerprint: fingerprintFile(path.join(root, relPath)),
    };
  }

  return { root, head, entries };
}

/**
 * Compare two fingerprints for equality.
 * @param {any} a
 * @param {any} b
 * @returns {boolean}
 */
function sameFingerprint(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  if (a.sha1 !== null && b.sha1 !== null) {
    return a.size === b.size && a.sha1 === b.sha1;
  }
  return a.size === b.size && a.mtimeMs === b.mtimeMs;
}

/**
 * Compute files touched exclusively during a task by diffing pre/post snapshots and HEAD commits.
 * @param {Awaited<ReturnType<typeof snapshotGitWorkspace>>} beforeSnap
 * @param {Awaited<ReturnType<typeof snapshotGitWorkspace>>} afterSnap
 * @param {typeof execFile} [execFileFn]
 */
async function computeGitDelta(beforeSnap, afterSnap, execFileFn = execFile) {
  if (!beforeSnap || !afterSnap) {
    return {
      available: false,
      root: afterSnap?.root || beforeSnap?.root || null,
      headBefore: beforeSnap?.head || null,
      headAfter: afterSnap?.head || null,
      headChanged: false,
      changedFiles: [],
      committedFiles: [],
      allTouchedFiles: [],
    };
  }

  const changedSet = new Set();
  const beforeEntries = beforeSnap.entries || {};
  const afterEntries = afterSnap.entries || {};

  for (const [relPath, afterInfo] of Object.entries(afterEntries)) {
    const beforeInfo = beforeEntries[relPath];
    if (!beforeInfo) {
      changedSet.add(relPath);
      continue;
    }
    if (beforeInfo.code !== afterInfo.code || !sameFingerprint(beforeInfo.fingerprint, afterInfo.fingerprint)) {
      changedSet.add(relPath);
    }
  }

  // Paths that were dirty before and modified/reverted/committed during the task
  for (const relPath of Object.keys(beforeEntries)) {
    if (!Object.prototype.hasOwnProperty.call(afterEntries, relPath)) {
      changedSet.add(relPath);
    }
  }

  const headChanged = Boolean(beforeSnap.head && afterSnap.head && beforeSnap.head !== afterSnap.head);
  /** @type {string[]} */
  let committedFiles = [];
  if (headChanged && afterSnap.root) {
    const diffNames = await runGitCommand(
      afterSnap.root,
      ["diff", "--name-only", `${beforeSnap.head}..${afterSnap.head}`],
      execFileFn,
      6000
    );
    if (diffNames.ok) {
      committedFiles = diffNames.stdout
        .split(/\r?\n/)
        .map((s) => s.trim().replace(/\\/g, "/"))
        .filter(Boolean);
    }
  }

  const changedFiles = Array.from(changedSet).sort();
  const allSet = new Set([...changedFiles, ...committedFiles]);
  return {
    available: true,
    root: afterSnap.root,
    headBefore: beforeSnap.head,
    headAfter: afterSnap.head,
    headChanged,
    changedFiles,
    committedFiles,
    allTouchedFiles: Array.from(allSet).sort(),
  };
}

/**
 * Truncate UTF-8 text cleanly by byte budget.
 * @param {string} text
 * @param {number} maxBytes
 */
function capUtf8(text, maxBytes) {
  const str = String(text || "");
  const buf = Buffer.from(str, "utf8");
  if (buf.length <= maxBytes) {
    return { text: str, truncated: false, totalBytes: buf.length };
  }
  const sliced = buf.subarray(0, maxBytes).toString("utf8");
  return {
    text: `${sliced}\n\n... [diff truncated at ${maxBytes} of ${buf.length} bytes]`,
    truncated: true,
    totalBytes: buf.length,
  };
}

/**
 * Build a git diff strictly scoped to `touchedFiles` (excluding unrelated pre-existing dirty files).
 * @param {string} cwd
 * @param {string[]} touchedFiles
 * @param {number} [maxBytes]
 * @param {typeof execFile} [execFileFn]
 */
async function buildScopedDiff(cwd, touchedFiles, maxBytes = 32 * 1024, execFileFn = execFile) {
  const root = await getGitRoot(cwd, execFileFn);
  if (!root) {
    return {
      available: false,
      reason: "Not a Git repository",
      directory: cwd,
      status: "",
      stat: "",
      patch: "",
      truncated: false,
      scoped: true,
    };
  }

  const files = Array.isArray(touchedFiles) ? touchedFiles.filter(Boolean) : [];
  if (files.length === 0) {
    return {
      available: true,
      directory: root,
      status: "",
      stat: "",
      patch: "No workspace changes produced by this task.",
      truncated: false,
      scoped: true,
    };
  }

  const [statusRes, statRes, patchRes] = await Promise.all([
    runGitCommand(root, ["status", "--short", "--", ...files], execFileFn),
    runGitCommand(root, ["diff", "--stat", "--", ...files], execFileFn),
    runGitCommand(root, ["diff", "--no-color", "--", ...files], execFileFn),
  ]);

  const capped = capUtf8(patchRes.stdout, maxBytes);
  return {
    available: true,
    directory: root,
    status: statusRes.stdout.trim(),
    stat: statRes.stdout.trim(),
    patch: capped.text,
    truncated: capped.truncated,
    scoped: true,
  };
}

module.exports = {
  runGitCommand,
  getGitRoot,
  snapshotGitWorkspace,
  computeGitDelta,
  buildScopedDiff,
};
