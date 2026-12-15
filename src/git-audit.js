// @ts-check
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");

const MAX_HASH_BYTES = 16 * 1024 * 1024;
const UNTRACKED_PREVIEW_MAX_BYTES = 4096;
const MAX_PREEXISTING_BASELINE_BYTES = 512 * 1024;
const DEFAULT_SNAPSHOT_MAX_BYTES = 32 * 1024;
const DEFAULT_SNAPSHOT_MAX_FILE_BYTES = 64 * 1024;
const DIFF_SNAPSHOT_RETENTION_POLICY =
  "Stored separately under tasks/<taskId>/diff-snapshot.json (32 KiB patch budget, excluded from telemetry); removed automatically when the task is pruned past maxTasks or cleared.";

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
  const res = await runGitCommand(cwd, ["rev-parse", "--show-toplevel"], execFileFn, 10000);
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
 * Capture a bounded text baseline for a pre-existing dirty file so task-end diffs
 * compare strictly against task-start content instead of misattributing pre-existing edits.
 * @param {string} absPath
 * @param {number} [maxBytes]
 */
function readBaselineContent(absPath, maxBytes = MAX_PREEXISTING_BASELINE_BYTES) {
  try {
    const st = fs.lstatSync(absPath);
    if (st.isSymbolicLink()) {
      return { available: false, reason: "symlink", size: Number(st.size || 0), content: null };
    }
    if (!st.isFile()) {
      return { available: false, reason: "not_file", size: 0, content: null };
    }
    if (st.size > maxBytes) {
      return { available: false, reason: "oversized", size: Number(st.size || 0), content: null };
    }
    const raw = fs.readFileSync(absPath);
    if (raw.includes(0)) {
      return { available: false, reason: "binary", size: raw.length, content: null };
    }
    return { available: true, reason: null, size: raw.length, content: raw };
  } catch {
    return { available: false, reason: "unreadable", size: 0, content: null };
  }
}

/**
 * Snapshot repository HEAD (including unborn detection) and working tree paths without path corruption.
 * When `opts.capturePreexistingBaselines` is true, captures bounded text baselines of already-dirty files
 * so completion diff snapshots attribute only changes made during the task.
 * @param {string} cwd
 * @param {typeof execFile} [execFileFn]
 * @param {{ capturePreexistingBaselines?: boolean, maxBaselineBytes?: number }} [opts]
 */
async function snapshotGitWorkspace(cwd, execFileFn = execFile, opts = {}) {
  const root = await getGitRoot(cwd, execFileFn);
  if (!root) return null;

  const [headRes, symRes, statusRes] = await Promise.all([
    runGitCommand(root, ["rev-parse", "--verify", "HEAD"], execFileFn, 10000),
    runGitCommand(root, ["symbolic-ref", "--quiet", "HEAD"], execFileFn, 10000),
    runGitCommand(root, ["status", "--porcelain", "-uall", "-z", "--no-renames"], execFileFn, 12000),
  ]);
  if (!statusRes.ok) return null;

  const head = headRes.ok ? headRes.stdout.replace(/[\r\n]+$/, "") || null : null;
  const unborn = !head && symRes.ok;
  const captureBaselines = Boolean(opts && opts.capturePreexistingBaselines);
  const maxBaselineBytes =
    typeof opts?.maxBaselineBytes === "number" && opts.maxBaselineBytes > 0
      ? Math.floor(opts.maxBaselineBytes)
      : MAX_PREEXISTING_BASELINE_BYTES;

  /** @type {Record<string, { code: string, fingerprint: ReturnType<typeof fingerprintFile> }>} */
  const entries = Object.create(null);
  /** @type {Record<string, ReturnType<typeof readBaselineContent>> | null} */
  const preexistingBaselines = captureBaselines ? Object.create(null) : null;
  const tokens = statusRes.stdout.split("\0");
  for (let i = 0; i < tokens.length; i += 1) {
    const rec = tokens[i];
    if (!rec || rec.length < 4) continue;
    const code = rec.slice(0, 2);
    const gitRelPath = rec.slice(3);
    const absPath = path.join(root, gitRelPath);
    entries[gitRelPath] = {
      code,
      fingerprint: fingerprintFile(absPath),
    };
    if (preexistingBaselines) {
      preexistingBaselines[gitRelPath] = readBaselineContent(absPath, maxBaselineBytes);
    }
  }

  return {
    root,
    canonicalRoot: canonicalPath(root),
    head,
    unborn,
    entries,
    preexistingBaselines,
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

/**
 * Compute a unified diff between an in-memory pre-task Buffer and a post-task working-tree file
 * (or deletion) using `git diff --no-index`, rewriting ONLY temp file headers BEFORE the first
 * `@@` hunk marker back to `a/<relPath>` / `b/<relPath>` so hunk body lines starting with
 * `--- ` or `+++ ` are preserved verbatim.
 *
 * `git diff --no-index` exit semantics:
 * - exit code `0`: identical (ok, empty patch)
 * - exit code `1`: differences exist (ok, unified patch)
 * - exit code >= 2 / null / signal: execution error (`ok: false`)
 *
 * @param {string} relPath
 * @param {Buffer} beforeBuf
 * @param {Buffer | null} afterBuf
 * @param {typeof execFile} [execFileFn]
 * @returns {Promise<{ ok: boolean, patch: string, exitCode: number | null, error: string | null }>}
 */
async function diffBuffersUnified(relPath, beforeBuf, afterBuf, execFileFn = execFile) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-snap-diff-"));
  const beforeFile = path.join(tmpDir, "before");
  const afterFile = path.join(tmpDir, "after");
  try {
    fs.writeFileSync(beforeFile, beforeBuf);
    fs.writeFileSync(afterFile, afterBuf || Buffer.alloc(0));
    const res = await runGitCommand(
      tmpDir,
      ["diff", "--no-index", "--no-color", "--", beforeFile, afterFile],
      execFileFn,
      6000
    );
    // git diff --no-index exits 0 (identical) or 1 (differences found); any other exit is an error.
    const normalExit = res.ok || res.exitCode === 1;
    if (!normalExit) {
      return {
        ok: false,
        patch: "",
        exitCode: res.exitCode,
        error: `git diff --no-index failed (exit ${res.exitCode ?? "error"}): ${(res.stderr || "unknown error").trim()}`,
      };
    }
    const raw = (res.stdout || "").trimEnd();
    if (!raw) {
      return { ok: true, patch: "", exitCode: res.exitCode, error: null };
    }
    const lines = raw.split(/\r?\n/);
    const out = [];
    let inHunk = false;
    let rewroteDiffHeader = false;
    let rewroteMinusHeader = false;
    let rewrotePlusHeader = false;
    for (const line of lines) {
      if (!inHunk && line.startsWith("@@ ")) {
        inHunk = true;
        out.push(line);
        continue;
      }
      if (!inHunk) {
        if (!rewroteDiffHeader && line.startsWith("diff --git ")) {
          rewroteDiffHeader = true;
          out.push(`diff --git a/${relPath} b/${relPath}`);
        } else if (!rewroteMinusHeader && line.startsWith("--- ")) {
          rewroteMinusHeader = true;
          out.push(`--- a/${relPath}`);
        } else if (!rewrotePlusHeader && line.startsWith("+++ ")) {
          rewrotePlusHeader = true;
          out.push(afterBuf === null ? "+++ /dev/null" : `+++ b/${relPath}`);
        } else {
          out.push(line);
        }
      } else {
        // Inside hunk(s): preserve every line verbatim (including leading "--- ", "+++ ", spaces).
        out.push(line);
      }
    }
    return { ok: true, patch: out.join("\n"), exitCode: res.exitCode, error: null };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup failure
    }
  }
}

/**
 * Capture a task-completion diff snapshot strictly attributed to the task's touched files.
 * - Uses task-start file baselines for pre-existing dirty files so prior edits are not misattributed.
 * - Marks `attributionUncertain=true` when a pre-existing dirty file lacked a reliable baseline.
 * - Explicitly lists untracked, binary, oversized, and budget-truncated files in `incompleteFiles`
 *   so incomplete files are never silently displayed as "no changes".
 *
 * @param {Awaited<ReturnType<typeof snapshotGitWorkspace>>} beforeSnap
 * @param {Awaited<ReturnType<typeof snapshotGitWorkspace>>} afterSnap
 * @param {Awaited<ReturnType<typeof computeGitDelta>>} delta
 * @param {{ taskId?: string, maxBytes?: number, maxFileBytes?: number, capturedAt?: string }} [opts]
 * @param {typeof execFile} [execFileFn]
 */
async function captureTaskDiffSnapshot(beforeSnap, afterSnap, delta, opts = {}, execFileFn = execFile) {
  const capturedAt = opts.capturedAt || new Date().toISOString();
  const maxBytes =
    typeof opts.maxBytes === "number" && opts.maxBytes > 0
      ? Math.floor(opts.maxBytes)
      : DEFAULT_SNAPSHOT_MAX_BYTES;
  const maxFileBytes =
    typeof opts.maxFileBytes === "number" && opts.maxFileBytes > 0
      ? Math.floor(opts.maxFileBytes)
      : DEFAULT_SNAPSHOT_MAX_FILE_BYTES;

  if (!afterSnap || !delta || !delta.available) {
    return {
      available: false,
      source: "snapshot",
      sourceLabel: "task completion snapshot",
      taskId: opts.taskId || null,
      capturedAt,
      reasonCode: "not_git_repo",
      reason: (delta && delta.reason) || "Git workspace snapshot unavailable at task completion.",
      baseHead: beforeSnap?.head || null,
      headAfter: afterSnap?.head || null,
      directory: afterSnap?.root || beforeSnap?.root || null,
      files: [],
      complete: false,
      truncated: false,
      incompleteFiles: [],
      attributionUncertain: false,
      stat: "",
      status: "",
      patch: "",
      totalBytes: 0,
      retentionPolicy: DIFF_SNAPSHOT_RETENTION_POLICY,
    };
  }

  const root = afterSnap.root;
  const files = Array.isArray(delta.allTouchedFiles) ? delta.allTouchedFiles.filter(Boolean) : [];
  const beforeEntries = (beforeSnap && beforeSnap.entries) || Object.create(null);
  const beforeBaselines = (beforeSnap && beforeSnap.preexistingBaselines) || null;
  const afterEntries = afterSnap.entries || Object.create(null);

  if (files.length === 0) {
    return {
      available: true,
      source: "snapshot",
      sourceLabel: "task completion snapshot",
      taskId: opts.taskId || null,
      capturedAt,
      baseHead: beforeSnap?.head || null,
      headAfter: afterSnap.head || null,
      directory: root,
      files: [],
      complete: true,
      truncated: false,
      incompleteFiles: [],
      attributionUncertain: false,
      stat: "",
      status: "",
      patch: "No workspace changes produced by this task.",
      totalBytes: 0,
      retentionPolicy: DIFF_SNAPSHOT_RETENTION_POLICY,
    };
  }

  // Determine base ref for cleanly tracked files
  const EMPTY_TREE_SHA1 = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
  const EMPTY_TREE_SHA256 = "6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321";
  let baseRef = beforeSnap?.head || null;
  if (!baseRef && afterSnap.head) {
    const fmtRes = await runGitCommand(root, ["rev-parse", "--show-object-format"], execFileFn, 3000);
    const isSha256 = fmtRes.ok && fmtRes.stdout.trim() === "sha256";
    baseRef = isSha256 ? EMPTY_TREE_SHA256 : EMPTY_TREE_SHA1;
  }

  /** @type {string[]} */
  const statusLines = [];
  /** @type {string[]} */
  const statLines = [];
  /** @type {Array<{ path: string, text: string }>} */
  const fileSections = [];
  /** @type {Array<{ path: string, reason: string, bytes?: number, detail?: string }>} */
  const incompleteFiles = [];
  let attributionUncertain = false;

  for (const relPath of files) {
    const absPath = path.join(root, relPath);
    const afterEntry = Object.prototype.hasOwnProperty.call(afterEntries, relPath) ? afterEntries[relPath] : null;
    const wasPreexistingDirty = Object.prototype.hasOwnProperty.call(beforeEntries, relPath);
    const code = afterEntry ? afterEntry.code : (delta.committedFiles.includes(relPath) ? "CM" : " M");
    statusLines.push(`${code} ${relPath}`);

    // Inspect post-task file state
    let postStat = null;
    try {
      postStat = fs.lstatSync(absPath);
    } catch {
      postStat = null;
    }

    let postBuf = null;
    let isBinary = false;
    let isOversized = false;
    if (postStat && postStat.isFile()) {
      if (postStat.size > maxFileBytes) {
        isOversized = true;
      } else {
        try {
          postBuf = fs.readFileSync(absPath);
          if (postBuf.includes(0)) isBinary = true;
        } catch {
          postBuf = null;
        }
      }
    }

    if (isBinary) {
      const sz = postStat ? Number(postStat.size || 0) : 0;
      incompleteFiles.push({
        path: relPath,
        reason: "binary",
        bytes: sz,
        detail: `Binary file (${sz} bytes); full content omitted from text diff snapshot.`,
      });
      if (wasPreexistingDirty) {
        attributionUncertain = true;
      }
      statLines.push(` ${relPath} | Bin (${sz} bytes)`);
      fileSections.push({
        path: relPath,
        text: `diff --git a/${relPath} b/${relPath}\nBinary file (${sz} bytes — full content omitted)`,
      });
      continue;
    }

    if (isOversized) {
      const sz = postStat ? Number(postStat.size || 0) : 0;
      incompleteFiles.push({
        path: relPath,
        reason: "oversized",
        bytes: sz,
        detail: `File size (${sz} bytes) exceeds per-file snapshot cap (${maxFileBytes} bytes); full content omitted.`,
      });
      if (wasPreexistingDirty && (!beforeBaselines || !beforeBaselines[relPath]?.available)) {
        attributionUncertain = true;
      }
      statLines.push(` ${relPath} | Oversized (${sz} bytes > ${maxFileBytes} B cap)`);
      fileSections.push({
        path: relPath,
        text: `diff --git a/${relPath} b/${relPath}\nOversized file (${sz} bytes > ${maxFileBytes} bytes cap — full content omitted)`,
      });
      continue;
    }

    // Pre-existing dirty file modified again during this task -> diff strictly against task-start content
    if (wasPreexistingDirty) {
      const baseRec = beforeBaselines && Object.prototype.hasOwnProperty.call(beforeBaselines, relPath)
        ? beforeBaselines[relPath]
        : null;
      if (baseRec && baseRec.available && Buffer.isBuffer(baseRec.content)) {
        const diffRes = await diffBuffersUnified(relPath, baseRec.content, postBuf, execFileFn);
        if (!diffRes.ok) {
          const detail = diffRes.error || "git diff --no-index failed";
          incompleteFiles.push({
            path: relPath,
            reason: "git_diff_failed",
            detail,
          });
          statLines.push(` ${relPath} | diff failed (${detail})`);
          fileSections.push({
            path: relPath,
            text: `diff --git a/${relPath} b/${relPath}\n[diff capture failed: ${detail}]`,
          });
        } else if (diffRes.patch) {
          statLines.push(` ${relPath} | modified (task delta vs pre-task baseline)`);
          fileSections.push({ path: relPath, text: diffRes.patch });
        } else {
          statLines.push(` ${relPath} | metadata/index status changed`);
          fileSections.push({
            path: relPath,
            text: `diff --git a/${relPath} b/${relPath}\nFile status changed relative to task-start baseline.`,
          });
        }
        continue;
      }
      // Missing reliable pre-task baseline -> mark attribution uncertain!
      attributionUncertain = true;
      incompleteFiles.push({
        path: relPath,
        reason: "attribution_uncertain",
        detail: `Pre-existing modified file had no reliable text baseline at task start (${baseRec?.reason || "unavailable"}); attribution uncertain.`,
      });
      statLines.push(` ${relPath} | attribution uncertain (pre-existing dirty without baseline)`);
      fileSections.push({
        path: relPath,
        text: `diff --git a/${relPath} b/${relPath}\n[attribution uncertain: pre-existing dirty file lacked a text baseline at task start]`,
      });
      continue;
    }

    // New untracked file created during task
    if (afterEntry && afterEntry.code === "??") {
      if (postBuf !== null) {
        const text = postBuf.toString("utf8");
        const lines = text.split(/\r?\n/);
        const plusLines = lines.map((l) => `+${l}`).join("\n");
        statLines.push(` ${relPath} | +${lines.length} (untracked new file)`);
        fileSections.push({
          path: relPath,
          text: `diff --git a/${relPath} b/${relPath}\nnew file (untracked)\n--- /dev/null\n+++ b/${relPath}\n@@ -0,0 +1,${lines.length} @@\n${plusLines}`,
        });
      } else {
        incompleteFiles.push({
          path: relPath,
          reason: "unreadable",
          detail: "Untracked file could not be read as text for snapshot.",
        });
        statLines.push(` ${relPath} | untracked (unreadable)`);
        fileSections.push({
          path: relPath,
          text: `diff --git a/${relPath} b/${relPath}\nUntracked file unreadable for snapshot.`,
        });
      }
      continue;
    }

    // Tracked file (modified, deleted, or committed during task)
    let diffText = "";
    let diffFailed = false;
    let diffFailureDetail = "";
    if (baseRef) {
      const r = await runGitCommand(
        root,
        ["--literal-pathspecs", "diff", "--no-color", baseRef, "--", relPath],
        execFileFn,
        6000
      );
      if (r.ok) {
        diffText = r.stdout.trimEnd();
      } else {
        diffFailed = true;
        diffFailureDetail = `git diff failed (exit ${r.exitCode ?? "error"}): ${(r.stderr || "unknown error").trim()}`;
      }
    } else {
      const [stagedR, unstagedR] = await Promise.all([
        runGitCommand(root, ["--literal-pathspecs", "diff", "--cached", "--no-color", "--", relPath], execFileFn, 6000),
        runGitCommand(root, ["--literal-pathspecs", "diff", "--no-color", "--", relPath], execFileFn, 6000),
      ]);
      /** @type {string[]} */
      const failedSides = [];
      if (!stagedR.ok) {
        failedSides.push(
          `staged diff failed (exit ${stagedR.exitCode ?? "error"}): ${(stagedR.stderr || "unknown error").trim()}`
        );
      }
      if (!unstagedR.ok) {
        failedSides.push(
          `unstaged diff failed (exit ${unstagedR.exitCode ?? "error"}): ${(unstagedR.stderr || "unknown error").trim()}`
        );
      }
      if (failedSides.length > 0) {
        diffFailed = true;
        diffFailureDetail = failedSides.join("; ");
      }
      diffText = [stagedR.ok ? stagedR.stdout.trimEnd() : "", unstagedR.ok ? unstagedR.stdout.trimEnd() : ""]
        .filter(Boolean)
        .join("\n");
    }

    if (diffFailed) {
      incompleteFiles.push({
        path: relPath,
        reason: "git_diff_failed",
        detail: diffFailureDetail,
      });
      statLines.push(` ${relPath} | diff failed (${diffFailureDetail})`);
      fileSections.push({
        path: relPath,
        text: diffText
          ? `${diffText}\n\n[incomplete diff capture for ${relPath}: ${diffFailureDetail}]`
          : `diff --git a/${relPath} b/${relPath}\n[diff capture failed: ${diffFailureDetail}]`,
      });
    } else if (/^Binary files .* differ$/m.test(diffText)) {
      incompleteFiles.push({
        path: relPath,
        reason: "binary",
        detail: "Git reported binary file diff; full content omitted from text snapshot.",
      });
      statLines.push(` ${relPath} | Bin`);
      fileSections.push({ path: relPath, text: diffText });
    } else if (diffText) {
      statLines.push(` ${relPath} | changed`);
      fileSections.push({ path: relPath, text: diffText });
    } else {
      statLines.push(` ${relPath} | touched (${code.trim() || "meta"})`);
      fileSections.push({
        path: relPath,
        text: `diff --git a/${relPath} b/${relPath}\nFile mode or index metadata changed (${code.trim() || "meta"}).`,
      });
    }
  }

  // Track which files fit completely within the 32 KiB snapshot budget
  let runningBytes = 0;
  const incompleteSet = new Set(incompleteFiles.map((f) => f.path));
  for (let i = 0; i < fileSections.length; i += 1) {
    const sec = fileSections[i];
    const secBytes = Buffer.byteLength(sec.text, "utf8") + (i > 0 ? 2 : 0);
    runningBytes += secBytes;
    if (runningBytes > maxBytes && !incompleteSet.has(sec.path)) {
      incompleteSet.add(sec.path);
      incompleteFiles.push({
        path: sec.path,
        reason: "truncated_by_budget",
        bytes: secBytes,
        detail: `Diff output exceeded the ${maxBytes}-byte snapshot budget; this file's patch is truncated or omitted.`,
      });
    }
  }

  const combinedPatch = fileSections.map((s) => s.text).join("\n\n");
  const capped = capUtf8(combinedPatch, maxBytes);
  const complete = !capped.truncated && incompleteFiles.length === 0 && !attributionUncertain;

  return {
    available: true,
    source: "snapshot",
    sourceLabel: "task completion snapshot",
    taskId: opts.taskId || null,
    capturedAt,
    baseHead: beforeSnap?.head || null,
    headAfter: afterSnap.head || null,
    directory: root,
    files,
    complete,
    truncated: capped.truncated,
    incompleteFiles,
    attributionUncertain,
    stat: statLines.join("\n"),
    status: statusLines.join("\n"),
    patch: capped.text,
    totalBytes: capped.totalBytes,
    retentionPolicy: DIFF_SNAPSHOT_RETENTION_POLICY,
  };
}

module.exports = {
  runGitCommand,
  getGitRoot,
  snapshotGitWorkspace,
  computeGitDelta,
  buildScopedDiff,
  captureTaskDiffSnapshot,
  DIFF_SNAPSHOT_RETENTION_POLICY,
  DEFAULT_SNAPSHOT_MAX_BYTES,
  DEFAULT_SNAPSHOT_MAX_FILE_BYTES,
  capUtf8,
  canonicalPath,
};
