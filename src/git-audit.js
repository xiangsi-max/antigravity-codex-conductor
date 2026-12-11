// @ts-check
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const MAX_HASH_BYTES = 16 * 1024 * 1024;
const UNTRACKED_PREVIEW_MAX_BYTES = 4096;

/**
 * Resolve canonical filesystem path without letting symlinks or Windows 8.3 names mismatch.
 * @param {string} p
 * @returns {string}
 */
function canonicalPath(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
}

/**
 * Execute a short read-only git command without throwing.
 * @param {string} cwd
 * @param {string[]} args
 * @param {typeof execFile} [execFileFn]
 * @param {number} [timeoutMs]
 * @returns {Promise<{ ok: boolean, stdout: string, stderr: string, exitCode: number | null }>}
 */
function runGitCommand(cwd, args, execFileFn = execFile, timeoutMs = 8000) {
  return new Promise((resolve) => {
    execFileFn(
      "git",
      args,
      { cwd, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          resolve({
            ok: false,
            stdout: String(stdout || ""),
            stderr: String(stderr || err.message || ""),
            exitCode: typeof (/** @type {any} */ (err)).code === "number" ? (/** @type {any} */ (err)).code : null,
          });
          return;
        }
        resolve({
          ok: true,
          stdout: String(stdout || ""),
          stderr: String(stderr || ""),
          exitCode: 0,
        });
      }
    );
  });
}

/**
 * Resolve git repository root for `cwd` (preserving legal trailing spaces; stripping only CR/LF).
 * @param {string} cwd
 * @param {typeof execFile} [execFileFn]
 * @returns {Promise<string | null>}
 */
async function getGitRoot(cwd, execFileFn = execFile) {
  if (!cwd || !fs.existsSync(cwd)) return null;
  const res = await runGitCommand(cwd, ["rev-parse", "--show-toplevel"], execFileFn, 4000);
  if (!res.ok) return null;
  const raw = res.stdout.replace(/[\r\n]+$/, "");
  return raw ? path.resolve(raw) : null;
}

/**
 * Compute lightweight fingerprint (`mtimeMs`, `size`, `sha1`, symlink target) safely.
 * @param {string} absPath
 * @returns {{ mtimeMs: number, size: number, sha1: string | null, kind: string } | null}
 */
function fingerprintFile(absPath) {
  try {
    const stat = fs.lstatSync(absPath);
    if (stat.isDirectory()) return null;

    if (stat.isSymbolicLink()) {
      let target = "";
      try {
        target = fs.readlinkSync(absPath);
      } catch {
        target = "";
      }
      return {
        kind: "symlink",
        mtimeMs: Number(stat.mtimeMs || 0),
        size: Number(stat.size || 0),
        sha1: crypto.createHash("sha1").update(`symlink:${target}`).digest("hex"),
      };
    }

    let sha1 = null;
    if (stat.isFile() && stat.size <= MAX_HASH_BYTES) {
      let fd = null;
      try {
        fd = fs.openSync(absPath, "r");
        const fdStat = fs.fstatSync(fd);
        if (fdStat.isFile() && fdStat.size <= MAX_HASH_BYTES) {
          const hash = crypto.createHash("sha1");
          const chunk = Buffer.allocUnsafe(64 * 1024);
          let bytesRead = 0;
          while ((bytesRead = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0) {
            hash.update(bytesRead === chunk.length ? chunk : chunk.subarray(0, bytesRead));
          }
          sha1 = hash.digest("hex");
        }
      } catch {
        sha1 = null;
      } finally {
        if (fd !== null) {
          try {
            fs.closeSync(fd);
          } catch {
            // Ignore close failure
          }
        }
      }
    }

    return {
      kind: "file",
      mtimeMs: Number(stat.mtimeMs || 0),
      size: Number(stat.size || 0),
      sha1,
    };
  } catch {
    return null;
  }
}

/**
 * Snapshot repository HEAD (including unborn detection) and working tree paths without path corruption.
 * @param {string} cwd
 * @param {typeof execFile} [execFileFn]
 * @returns {Promise<{
 *   root: string,
 *   canonicalRoot: string,
 *   head: string | null,
 *   unborn: boolean,
 *   entries: Record<string, { code: string, fingerprint: ReturnType<typeof fingerprintFile> }>
 * } | null>}
 */
async function snapshotGitWorkspace(cwd, execFileFn = execFile) {
  const root = await getGitRoot(cwd, execFileFn);
  if (!root) return null;

  const [headRes, symRes, statusRes] = await Promise.all([
    runGitCommand(root, ["rev-parse", "--verify", "HEAD"], execFileFn, 4000),
    runGitCommand(root, ["symbolic-ref", "--quiet", "HEAD"], execFileFn, 4000),
    runGitCommand(root, ["status", "--porcelain", "-uall", "-z", "--no-renames"], execFileFn, 6000),
  ]);
  if (!statusRes.ok) return null;

  const head = headRes.ok ? headRes.stdout.replace(/[\r\n]+$/, "") || null : null;
  const unborn = !head && symRes.ok;

  /** @type {Record<string, { code: string, fingerprint: ReturnType<typeof fingerprintFile> }>} */
  const entries = Object.create(null);
  const tokens = statusRes.stdout.split("\0");
  for (let i = 0; i < tokens.length; i += 1) {
    const rec = tokens[i];
    if (!rec || rec.length < 4) continue;
    const code = rec.slice(0, 2);
    const gitRelPath = rec.slice(3);
    entries[gitRelPath] = {
      code,
      fingerprint: fingerprintFile(path.join(root, gitRelPath)),
    };
  }

  return {
    root,
    canonicalRoot: canonicalPath(root),
    head,
    unborn,
    entries,
  };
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
  if (a.kind !== b.kind) return false;
  if (a.sha1 !== null && b.sha1 !== null) {
    return a.size === b.size && a.sha1 === b.sha1;
  }
  return a.size === b.size && a.mtimeMs === b.mtimeMs;
}

/**
 * Compute files touched exclusively during a task by diffing pre/post snapshots and HEAD commits.
 * Rejects cross-worktree mismatches and handles unborn -> first-commit transitions.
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

  const beforeRoot = beforeSnap.canonicalRoot || canonicalPath(beforeSnap.root);
  const afterRoot = afterSnap.canonicalRoot || canonicalPath(afterSnap.root);
  if (beforeRoot !== afterRoot) {
    return {
      available: false,
      reason: "Mismatched worktree roots",
      root: afterSnap.root,
      headBefore: beforeSnap.head,
      headAfter: afterSnap.head,
      headChanged: false,
      changedFiles: [],
      committedFiles: [],
      allTouchedFiles: [],
    };
  }

  const changedSet = new Set();
  const beforeEntries = beforeSnap.entries || Object.create(null);
  const afterEntries = afterSnap.entries || Object.create(null);

  for (const relPath of Object.keys(afterEntries)) {
    const afterInfo = afterEntries[relPath];
    if (!Object.prototype.hasOwnProperty.call(beforeEntries, relPath)) {
      changedSet.add(relPath);
      continue;
    }
    const beforeInfo = beforeEntries[relPath];
    if (beforeInfo.code !== afterInfo.code || !sameFingerprint(beforeInfo.fingerprint, afterInfo.fingerprint)) {
      changedSet.add(relPath);
    }
  }

  for (const relPath of Object.keys(beforeEntries)) {
    if (!Object.prototype.hasOwnProperty.call(afterEntries, relPath)) {
      changedSet.add(relPath);
    }
  }

  const headChanged = Boolean(afterSnap.head && beforeSnap.head !== afterSnap.head);
  /** @type {string[]} */
  let committedFiles = [];
  if (headChanged && afterSnap.root) {
    if (!beforeSnap.head) {
      // Unborn repository -> initial commit(s): list tree entries safely with -z
      const treeRes = await runGitCommand(
        afterSnap.root,
        ["ls-tree", "-r", "--name-only", "-z", /** @type {string} */ (afterSnap.head)],
        execFileFn,
        6000
      );
      if (treeRes.ok) {
        committedFiles = treeRes.stdout.split("\0").filter(Boolean);
      }
    } else {
      const diffNames = await runGitCommand(
        afterSnap.root,
        ["diff", "--name-only", "-z", "--no-renames", `${beforeSnap.head}..${afterSnap.head}`],
        execFileFn,
        6000
      );
      if (diffNames.ok) {
        committedFiles = diffNames.stdout.split("\0").filter(Boolean);
      }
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
 * Truncate UTF-8 text cleanly at code-point boundaries within `maxBytes`,
 * reserving budget for any inline truncation footer so output never exceeds `maxBytes`.
 * @param {string} text
 * @param {number} maxBytes
 */
function capUtf8(text, maxBytes) {
  const str = String(text || "");
  const buf = Buffer.from(str, "utf8");
  if (buf.length <= maxBytes) {
    return { text: str, truncated: false, totalBytes: buf.length };
  }
  const footer = `\n\n... [diff truncated at ${maxBytes} of ${buf.length} bytes]`;
  const footerBytes = Buffer.byteLength(footer, "utf8");
  const bodyLimit = Math.max(0, maxBytes - footerBytes);
  let end = Math.min(bodyLimit, buf.length);
  while (end > 0 && (buf[end] & 0xc0) === 0x80) {
    end -= 1;
  }
  return {
    text: `${buf.subarray(0, end).toString("utf8")}${bodyLimit > 0 ? footer : ""}`,
    truncated: true,
    totalBytes: buf.length,
  };
}

function buildUntrackedPreviews(root, untrackedFiles) {
  const sections = [];
  for (const relPath of untrackedFiles) {
    const abs = path.join(root, relPath);
    try {
      const st = fs.lstatSync(abs);
      if (!st.isFile() || st.size > MAX_HASH_BYTES) continue;
      const rawBuf = fs.readFileSync(abs);
      if (rawBuf.includes(0)) {
        sections.push(`--- /dev/null\n+++ b/${relPath}\nBinary file (${rawBuf.length} bytes)`);
        continue;
      }
      const slice = capUtf8(rawBuf.toString("utf8"), UNTRACKED_PREVIEW_MAX_BYTES).text;
      const plusLines = slice.split(/\r?\n/).map((l) => `+${l}`).join("\n");
      sections.push(`diff --git a/${relPath} b/${relPath}\nnew file\n--- /dev/null\n+++ b/${relPath}\n@@ -0,0 +1,${slice.split(/\r?\n/).length} @@\n${plusLines}`);
    } catch {
      // Ignore unreadable untracked file
    }
  }
  return sections.join("\n");
}

/**
 * Build a git diff strictly scoped to `touchedFiles` using `--literal-pathspecs`.
 * Covers committed/staged/unstaged changes (against `opts.headBefore || "HEAD"`) plus untracked previews.
 * @param {string} cwd
 * @param {string[]} touchedFiles
 * @param {number} [maxBytes]
 * @param {typeof execFile} [execFileFn]
 * @param {{ headBefore?: string | null }} [opts]
 */
async function buildScopedDiff(cwd, touchedFiles, maxBytes = 32 * 1024, execFileFn = execFile, opts = {}) {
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

  const hasExplicitHeadBefore = Object.prototype.hasOwnProperty.call(opts || {}, "headBefore");
  const EMPTY_TREE_SHA1 = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
  const EMPTY_TREE_SHA256 = "6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321";
  let baseRef = opts.headBefore || null;
  if (hasExplicitHeadBefore && opts.headBefore === null) {
    const headCheck = await runGitCommand(root, ["rev-parse", "--verify", "HEAD"], execFileFn, 3000);
    if (headCheck.ok) {
      const fmtRes = await runGitCommand(root, ["rev-parse", "--show-object-format"], execFileFn, 3000);
      const isSha256 = fmtRes.ok && fmtRes.stdout.trim() === "sha256";
      baseRef = isSha256 ? EMPTY_TREE_SHA256 : EMPTY_TREE_SHA1;
    }
  } else if (!baseRef) {
    const headCheck = await runGitCommand(root, ["rev-parse", "--verify", "HEAD"], execFileFn, 3000);
    if (headCheck.ok) baseRef = "HEAD";
  }

  const statusPromise = runGitCommand(root, ["--literal-pathspecs", "status", "--short", "-z", "--no-renames", "--", ...files], execFileFn);
  const diffTasks = baseRef
    ? [
        runGitCommand(root, ["--literal-pathspecs", "diff", "--stat", baseRef, "--", ...files], execFileFn),
        runGitCommand(root, ["--literal-pathspecs", "diff", "--no-color", baseRef, "--", ...files], execFileFn),
      ]
    : [
        runGitCommand(root, ["--literal-pathspecs", "diff", "--cached", "--stat", "--", ...files], execFileFn),
        runGitCommand(root, ["--literal-pathspecs", "diff", "--no-color", "--", ...files], execFileFn),
        runGitCommand(root, ["--literal-pathspecs", "diff", "--cached", "--no-color", "--", ...files], execFileFn),
      ];

  const [statusRes, ...diffResList] = await Promise.all([statusPromise, ...diffTasks]);

  const untracked = [];
  const shortLines = [];
  if (statusRes.ok) {
    for (const rec of statusRes.stdout.split("\0")) {
      if (!rec || rec.length < 4) continue;
      const code = rec.slice(0, 2);
      const p = rec.slice(3);
      shortLines.push(`${code} ${p}`);
      if (code === "??") untracked.push(p);
    }
  }

  if (baseRef && diffResList[1] && !diffResList[1].ok) {
    return {
      available: false,
      reason: diffResList[1].stderr || "git diff failed against baseline",
      directory: root,
      status: shortLines.join("\n"),
      stat: "",
      patch: "",
      truncated: false,
      scoped: true,
    };
  }

  const statOut = (diffResList[0]?.ok ? diffResList[0].stdout : "").trim();
  const patchParts = [];
  for (let i = 1; i < diffResList.length; i += 1) {
    const r = diffResList[i];
    if (r && r.ok && r.stdout.trim()) patchParts.push(r.stdout.trimEnd());
  }

  if (untracked.length > 0) {
    const untrackedPatch = buildUntrackedPreviews(root, untracked);
    if (untrackedPatch) patchParts.push(untrackedPatch);
  }

  const combinedPatch = patchParts.join("\n\n");
  const capped = capUtf8(combinedPatch, maxBytes);

  return {
    available: true,
    directory: root,
    status: shortLines.join("\n"),
    stat: statOut,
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
  capUtf8,
  canonicalPath,
};
