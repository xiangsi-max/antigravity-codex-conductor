// @ts-check
"use strict";

const { execFile } = require("child_process");
const { STRUCTURED_REVIEW_SCHEMA } = require("./roles");

const MAX_STRUCTURED_DIFF_BYTES = 120 * 1024;
const DEFAULT_GIT_TIMEOUT_MS = 8000;
const DEFAULT_GIT_MAX_BUFFER = 2 * 1024 * 1024;

const VALID_VERDICTS = new Set(STRUCTURED_REVIEW_SCHEMA.properties.verdict.enum);
const VALID_RISK_LEVELS = new Set(STRUCTURED_REVIEW_SCHEMA.properties.riskLevel.enum);
const VALID_FINDING_SEVERITIES = new Set(
  STRUCTURED_REVIEW_SCHEMA.properties.findings.items.properties.severity.enum
);
const ALLOWED_TOP_KEYS = new Set(Object.keys(STRUCTURED_REVIEW_SCHEMA.properties));
const REQUIRED_TOP_KEYS = STRUCTURED_REVIEW_SCHEMA.required;
const ALLOWED_FINDING_KEYS = new Set(
  Object.keys(STRUCTURED_REVIEW_SCHEMA.properties.findings.items.properties)
);
const REQUIRED_FINDING_KEYS = STRUCTURED_REVIEW_SCHEMA.properties.findings.items.required;

class ReviewError extends Error {
  /**
   * @param {"not_git_repo" | "invalid_ref" | "git_timeout" | "git_max_buffer" | "git_error"} code
   * @param {string} message
   * @param {{ hint?: string, scope?: string | null, causeError?: any }} [meta]
   */
  constructor(code, message, meta = {}) {
    super(message);
    this.name = "ReviewError";
    this.code = code;
    this.hint = meta.hint || "";
    this.scope = meta.scope || null;
    this.causeError = meta.causeError || null;
  }
}

/**
 * Execute a Git command strictly without swallowing error classification.
 * @param {string} cwd
 * @param {string[]} args
 * @param {typeof execFile} [execFileFn]
 * @param {{ timeoutMs?: number, maxBuffer?: number }} [opts]
 * @returns {Promise<{
 *   ok: boolean,
 *   stdout: string,
 *   stderr: string,
 *   exitCode: number | null,
 *   errorKind: null | "git_timeout" | "git_max_buffer" | "git_error",
 *   errorMessage: string,
 * }>}
 */
function runGitStrict(cwd, args, execFileFn = execFile, opts = {}) {
  const timeoutMs =
    typeof opts.timeoutMs === "number" && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? opts.timeoutMs
      : DEFAULT_GIT_TIMEOUT_MS;
  const maxBuffer =
    typeof opts.maxBuffer === "number" && Number.isFinite(opts.maxBuffer) && opts.maxBuffer > 0
      ? opts.maxBuffer
      : DEFAULT_GIT_MAX_BUFFER;

  return new Promise((resolve) => {
    execFileFn(
      "git",
      args,
      { cwd, timeout: timeoutMs, maxBuffer, windowsHide: true },
      (err, stdout, stderr) => {
        const outStr = String(stdout || "");
        const errStr = String(stderr || "");
        if (!err) {
          resolve({
            ok: true,
            stdout: outStr,
            stderr: errStr,
            exitCode: 0,
            errorKind: null,
            errorMessage: "",
          });
          return;
        }
        const anyErr = /** @type {any} */ (err);
        const rawMsg = String(anyErr.message || "");
        const codeStr = typeof anyErr.code === "string" ? anyErr.code : "";
        let errorKind = /** @type {"git_timeout" | "git_max_buffer" | "git_error"} */ ("git_error");
        if (
          codeStr === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" ||
          /maxBuffer/i.test(rawMsg)
        ) {
          errorKind = "git_max_buffer";
        } else if (
          codeStr === "ETIMEDOUT" ||
          (anyErr.killed && anyErr.signal) ||
          /timed?\s*out/i.test(rawMsg)
        ) {
          errorKind = "git_timeout";
        }
        const detail = errStr.trim() || rawMsg.trim() || `git ${args[0] || ""} failed`;
        resolve({
          ok: false,
          stdout: outStr,
          stderr: errStr,
          exitCode: typeof anyErr.code === "number" ? anyErr.code : null,
          errorKind,
          errorMessage: detail,
        });
      }
    );
  });
}

/**
 * Truncate UTF-8 text strictly on code-point boundaries within `maxBytes`.
 * Never emits U+FFFD replacement characters for multi-byte UTF-8 characters (Chinese, emoji, etc.).
 * Reserves byte budget for the truncation footer so total output never exceeds `maxBytes` when possible.
 * @param {string} text
 * @param {number} [maxBytes]
 */
function capUtf8Bytes(text, maxBytes = MAX_STRUCTURED_DIFF_BYTES) {
  const str = String(text || "");
  const buf = Buffer.from(str, "utf8");
  const totalBytes = buf.length;
  const limit =
    typeof maxBytes === "number" && Number.isFinite(maxBytes) && maxBytes >= 0
      ? Math.floor(maxBytes)
      : MAX_STRUCTURED_DIFF_BYTES;

  if (totalBytes <= limit) {
    return { text: str, truncated: false, totalBytes, includedBytes: totalBytes };
  }

  // Reserve space for the footer so the combined UTF-8 byte length fits within `limit`.
  const probeFooter = `\n\n... [diff truncated at ${limit} of ${totalBytes} bytes — review coverage incomplete]`;
  const probeFooterBytes = Buffer.byteLength(probeFooter, "utf8");
  const bodyLimit = Math.max(0, limit - probeFooterBytes);

  let end = Math.min(bodyLimit, totalBytes);
  while (end > 0 && (buf[end] & 0xc0) === 0x80) {
    end -= 1;
  }

  const sliced = buf.subarray(0, end).toString("utf8");
  const includedBytes = end;
  const footer = `\n\n... [diff truncated at ${includedBytes} of ${totalBytes} bytes — review coverage incomplete]`;
  const finalText = bodyLimit > 0 ? `${sliced}${footer}` : sliced;
  return {
    text: finalText,
    truncated: true,
    totalBytes,
    includedBytes,
  };
}

/**
 * Resolve structured review scope with strict precedence:
 * 1. commitSha
 * 2. baseBranch
 * 3. uncommitted
 *
 * @param {{ commitSha?: string, baseBranch?: string }} [opts]
 * @returns {{ kind: "commit" | "base" | "uncommitted", ref: string | null, label: string }}
 */
function resolveReviewScope(opts = {}) {
  const commitSha = typeof opts.commitSha === "string" ? opts.commitSha.trim() : "";
  if (commitSha) {
    return { kind: "commit", ref: commitSha, label: `commit:${commitSha}` };
  }
  const baseBranch = typeof opts.baseBranch === "string" ? opts.baseBranch.trim() : "";
  if (baseBranch) {
    return { kind: "base", ref: baseBranch, label: `base:${baseBranch}` };
  }
  return { kind: "uncommitted", ref: null, label: "uncommitted" };
}

/**
 * Throw a classified `ReviewError` for a failed `runGitStrict` call.
 * @param {Awaited<ReturnType<typeof runGitStrict>>} res
 * @param {{ scopeLabel: string, action: string, timeoutMs?: number, maxBuffer?: number }} ctx
 */
function throwClassifiedGitFailure(res, ctx) {
  if (res.errorKind === "git_timeout") {
    const hint = "Narrow the review scope with commitSha or a closer baseBranch, or ensure git is responsive.";
    throw new ReviewError(
      "git_timeout",
      `Git timed out while ${ctx.action} (${ctx.scopeLabel}): ${res.errorMessage}. ${hint}`,
      { hint, scope: ctx.scopeLabel }
    );
  }
  if (res.errorKind === "git_max_buffer") {
    const hint = "Diff output exceeded git maxBuffer; narrow the review scope with commitSha or a closer baseBranch.";
    throw new ReviewError(
      "git_max_buffer",
      `Git output exceeded maxBuffer while ${ctx.action} (${ctx.scopeLabel}): ${res.errorMessage}. ${hint}`,
      { hint, scope: ctx.scopeLabel }
    );
  }
  const hint = "Inspect git repository health and verify the requested ref or working tree.";
  throw new ReviewError(
    "git_error",
    `Git command failed while ${ctx.action} (${ctx.scopeLabel}): ${res.errorMessage}. ${hint}`,
    { hint, scope: ctx.scopeLabel }
  );
}

/**
 * Inspect a unified git diff for binary file notices (`Binary files ... differ` or
 * `GIT binary patch`) so binary-only or mixed binary changes are never misclassified as
 * having complete text review coverage.
 * @param {string} diffRaw
 * @returns {{ binaryFiles: string[], hasTextDiff: boolean }}
 */
function inspectDiffBinaryCoverage(diffRaw) {
  const raw = String(diffRaw || "");
  if (!raw.trim()) return { binaryFiles: [], hasTextDiff: false };

  /** @type {string[]} */
  const binaryFiles = [];
  let hasTextDiff = false;
  const sections = raw.split(/^diff --git /m);
  let sawGitSection = false;

  for (let i = 0; i < sections.length; i += 1) {
    const part = sections[i];
    if (!part || !part.trim()) continue;
    if (i === 0 && !raw.startsWith("diff --git ")) {
      // Preamble / non-standard diff snippet
      if (/^Binary files .+ differ$/m.test(part) || /^GIT binary patch$/m.test(part)) {
        const m = part.match(/^Binary files .+ and (?:b\/)?(.+?) differ$/m);
        binaryFiles.push(m ? m[1] : "(binary)");
      } else {
        hasTextDiff = true;
      }
      continue;
    }
    sawGitSection = true;
    const isBinary = /^Binary files .+ differ$/m.test(part) || /^GIT binary patch$/m.test(part);
    if (isBinary) {
      const firstLine = part.split(/\r?\n/, 1)[0] || "";
      const pathMatch =
        part.match(/^Binary files .+ and b\/(.+?) differ$/m) ||
        part.match(/^Binary files a\/(.+?) and \/dev\/null differ$/m) ||
        firstLine.match(/ b\/(.+)$/);
      binaryFiles.push(pathMatch ? pathMatch[1] : "(binary)");
    } else {
      hasTextDiff = true;
    }
  }

  if (!sawGitSection && binaryFiles.length === 0 && raw.trim().length > 0) {
    hasTextDiff = true;
  }

  return { binaryFiles, hasTextDiff };
}

/**
 * Collect Git diff and coverage metadata strictly for structured cross-model review.
 * Never falls back to another scope when an explicit ref is invalid, and never passes git stderr as diff content.
 *
 * @param {string} cwd
 * @param {{ baseBranch?: string, commitSha?: string, maxBytes?: number, timeoutMs?: number, maxBuffer?: number }} [opts]
 * @param {typeof execFile} [execFileFn]
 */
async function collectStructuredReviewDiff(cwd, opts = {}, execFileFn = execFile) {
  const scope = resolveReviewScope(opts);
  const gitOpts = {
    timeoutMs: opts.timeoutMs,
    maxBuffer: opts.maxBuffer,
  };

  // 1. Verify inside a Git working tree
  const insideRes = await runGitStrict(cwd, ["rev-parse", "--is-inside-work-tree"], execFileFn, gitOpts);
  if (!insideRes.ok) {
    if (insideRes.errorKind === "git_timeout" || insideRes.errorKind === "git_max_buffer") {
      throwClassifiedGitFailure(insideRes, { scopeLabel: scope.label, action: "verifying Git repository" });
    }
    const hint = "Pass a valid Git working tree directory in cwd (or initialize Git in the directory).";
    throw new ReviewError(
      "not_git_repo",
      `Directory "${cwd}" is not a Git repository (${insideRes.errorMessage}). ${hint}`,
      { hint, scope: scope.label }
    );
  }
  if (insideRes.stdout.trim() !== "true") {
    const hint = "Pass a valid Git working tree directory in cwd (bare repos are not supported for working-tree reviews).";
    throw new ReviewError(
      "not_git_repo",
      `Directory "${cwd}" is not inside a Git working tree. ${hint}`,
      { hint, scope: scope.label }
    );
  }

  // 2. Inspect HEAD / unborn repository state
  const headRes = await runGitStrict(cwd, ["rev-parse", "--verify", "HEAD"], execFileFn, gitOpts);
  if (!headRes.ok && (headRes.errorKind === "git_timeout" || headRes.errorKind === "git_max_buffer")) {
    throwClassifiedGitFailure(headRes, { scopeLabel: scope.label, action: "checking HEAD" });
  }
  let unborn = false;
  if (!headRes.ok) {
    const symRes = await runGitStrict(cwd, ["symbolic-ref", "--quiet", "HEAD"], execFileFn, gitOpts);
    if (!symRes.ok && (symRes.errorKind === "git_timeout" || symRes.errorKind === "git_max_buffer")) {
      throwClassifiedGitFailure(symRes, { scopeLabel: scope.label, action: "checking symbolic HEAD" });
    }
    unborn = symRes.ok;
  }

  // 3. Collect diff strictly according to resolved scope (no silent fallback)
  let diffRaw = "";
  if (scope.kind === "commit") {
    const ref = /** @type {string} */ (scope.ref);
    const verifyRes = await runGitStrict(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], execFileFn, gitOpts);
    if (!verifyRes.ok) {
      if (verifyRes.errorKind === "git_timeout" || verifyRes.errorKind === "git_max_buffer") {
        throwClassifiedGitFailure(verifyRes, { scopeLabel: scope.label, action: `verifying commitSha '${ref}'` });
      }
      const hint = "Verify the commit SHA exists in this repository (e.g. `git log --oneline`) and pass a valid commitSha.";
      throw new ReviewError(
        "invalid_ref",
        `Invalid commitSha "${ref}": commit not found in repository. ${hint}`,
        { hint, scope: scope.label }
      );
    }
    const showRes = await runGitStrict(cwd, ["show", "--format=", "--patch", "--no-color", ref], execFileFn, gitOpts);
    if (!showRes.ok) {
      throwClassifiedGitFailure(showRes, { scopeLabel: scope.label, action: `reading commit '${ref}'` });
    }
    diffRaw = showRes.stdout;
  } else if (scope.kind === "base") {
    const ref = /** @type {string} */ (scope.ref);
    if (unborn || !headRes.ok) {
      const hint = "Repository has no commits yet (unborn HEAD). Create an initial commit first or omit baseBranch to review uncommitted staged/unstaged changes.";
      throw new ReviewError(
        "invalid_ref",
        `Cannot diff baseBranch "${ref}" because repository has no commits (unborn HEAD). ${hint}`,
        { hint, scope: scope.label }
      );
    }
    const verifyRes = await runGitStrict(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], execFileFn, gitOpts);
    if (!verifyRes.ok) {
      if (verifyRes.errorKind === "git_timeout" || verifyRes.errorKind === "git_max_buffer") {
        throwClassifiedGitFailure(verifyRes, { scopeLabel: scope.label, action: `verifying baseBranch '${ref}'` });
      }
      const hint = "Verify the branch or ref exists locally (e.g. `git branch -a` or `git fetch`) and pass a valid baseBranch.";
      throw new ReviewError(
        "invalid_ref",
        `Invalid baseBranch "${ref}": branch or ref not found in repository. ${hint}`,
        { hint, scope: scope.label }
      );
    }
    const diffRes = await runGitStrict(cwd, ["diff", "--no-color", `${ref}...HEAD`], execFileFn, gitOpts);
    if (!diffRes.ok) {
      throwClassifiedGitFailure(diffRes, { scopeLabel: scope.label, action: `diffing '${ref}...HEAD'` });
    }
    diffRaw = diffRes.stdout;
  } else {
    // Uncommitted scope
    if (unborn || !headRes.ok) {
      const stagedRes = await runGitStrict(cwd, ["diff", "--cached", "--no-color"], execFileFn, gitOpts);
      if (!stagedRes.ok) {
        throwClassifiedGitFailure(stagedRes, { scopeLabel: scope.label, action: "reading staged diff in unborn repo" });
      }
      const unstagedRes = await runGitStrict(cwd, ["diff", "--no-color"], execFileFn, gitOpts);
      if (!unstagedRes.ok) {
        throwClassifiedGitFailure(unstagedRes, { scopeLabel: scope.label, action: "reading unstaged diff in unborn repo" });
      }
      diffRaw = [stagedRes.stdout, unstagedRes.stdout].filter((s) => s && s.trim()).join("\n");
    } else {
      const headDiff = await runGitStrict(cwd, ["diff", "--no-color", "HEAD"], execFileFn, gitOpts);
      if (!headDiff.ok) {
        throwClassifiedGitFailure(headDiff, { scopeLabel: scope.label, action: "reading uncommitted diff against HEAD" });
      }
      diffRaw = headDiff.stdout;
    }
  }

  // 4. Collect working-tree status & untracked files
  const statusRes = await runGitStrict(
    cwd,
    ["status", "--porcelain", "-uall", "-z", "--no-renames"],
    execFileFn,
    gitOpts
  );
  if (!statusRes.ok) {
    throwClassifiedGitFailure(statusRes, { scopeLabel: scope.label, action: "reading git status" });
  }

  /** @type {string[]} */
  const statusLines = [];
  /** @type {string[]} */
  const untrackedFiles = [];
  for (const rec of statusRes.stdout.split("\0")) {
    if (!rec || rec.length < 4) continue;
    const code = rec.slice(0, 2);
    const filePath = rec.slice(3);
    statusLines.push(`${code} ${filePath}`);
    if (code === "??") {
      untrackedFiles.push(filePath);
    }
  }
  const statusText = statusLines.join("\n");

  // 5. Truncate diff safely on UTF-8 boundaries and classify coverage
  const maxBytes =
    typeof opts.maxBytes === "number" && Number.isFinite(opts.maxBytes) && opts.maxBytes > 0
      ? Math.floor(opts.maxBytes)
      : MAX_STRUCTURED_DIFF_BYTES;
  const capped = capUtf8Bytes(diffRaw, maxBytes);
  const hasTrackedDiff = diffRaw.trim().length > 0;
  const { binaryFiles, hasTextDiff } = inspectDiffBinaryCoverage(diffRaw);
  const hasUnscopedUntracked = scope.kind === "uncommitted" && untrackedFiles.length > 0;
  const untrackedPreview = untrackedFiles.slice(0, 5).join(", ");

  /** @type {"full" | "truncated" | "binary_only" | "partial_binary" | "partial_untracked" | "empty" | "untracked_only"} */
  let coverageStatus = "full";
  /** @type {string | null} */
  let warning = null;

  if (capped.truncated) {
    coverageStatus = "truncated";
    const binNote =
      binaryFiles.length > 0
        ? ` Also includes ${binaryFiles.length} binary file(s) without text diff (${binaryFiles.slice(0, 5).join(", ")}).`
        : "";
    const untrackedNote = hasUnscopedUntracked
      ? ` Also omits contents of ${untrackedFiles.length} untracked file(s) (${untrackedPreview}); stage them with \`git add\` to include them.`
      : "";
    warning = `Review diff was truncated (${capped.includedBytes} of ${capped.totalBytes} bytes sent for ${scope.label}).${binNote}${untrackedNote} Coverage is incomplete; automatic approval is blocked.`;
  } else if (binaryFiles.length > 0 && !hasTextDiff) {
    coverageStatus = "binary_only";
    const untrackedNote = hasUnscopedUntracked
      ? ` Also omits contents of ${untrackedFiles.length} untracked file(s) (${untrackedPreview}); stage them with \`git add\` to include them.`
      : "";
    warning = `Scope "${scope.label}" contains only binary file change(s) (${binaryFiles.slice(0, 5).join(", ")}) whose contents are not included in text diffs.${untrackedNote} Coverage is incomplete; automatic approval is blocked.`;
  } else if (binaryFiles.length > 0) {
    coverageStatus = "partial_binary";
    const untrackedNote = hasUnscopedUntracked
      ? ` Also omits contents of ${untrackedFiles.length} untracked file(s) (${untrackedPreview}); stage them with \`git add\` to include them.`
      : "";
    warning = `Scope "${scope.label}" includes ${binaryFiles.length} binary file(s) (${binaryFiles.slice(0, 5).join(", ")}) whose contents are omitted from text diffs.${untrackedNote} Coverage is incomplete; automatic approval is blocked.`;
  } else if (hasTrackedDiff && hasUnscopedUntracked) {
    coverageStatus = "partial_untracked";
    warning = `Scope "${scope.label}" includes tracked diff plus ${untrackedFiles.length} untracked file(s) (${untrackedPreview}) listed by filename only; their contents were not included in the diff. Stage files with \`git add\` to include them in review. Coverage is incomplete; automatic approval is blocked.`;
  } else if (hasTrackedDiff) {
    coverageStatus = "full";
  } else if (hasUnscopedUntracked) {
    coverageStatus = "untracked_only";
    warning = `Scope "${scope.label}" has no tracked diff and ${untrackedFiles.length} untracked file(s) listed by filename only (${untrackedPreview}). Stage files with \`git add\` to include their contents in the diff; automatic approval is blocked.`;
  } else {
    coverageStatus = "empty";
    warning = `Scope "${scope.label}" produced an empty diff (no file patch to review). Automatic approval is blocked.`;
  }

  const coverage = {
    scope: scope.label,
    scopeKind: scope.kind,
    status: coverageStatus,
    complete: coverageStatus === "full",
    truncated: capped.truncated,
    totalBytes: capped.totalBytes,
    includedBytes: capped.includedBytes,
    hasTrackedDiff,
    hasTextDiff,
    binaryFiles,
    untrackedFiles,
    warning,
  };

  return {
    scope: scope.label,
    scopeKind: scope.kind,
    scopeRef: scope.ref,
    unborn,
    statusText,
    diffText: capped.text,
    truncated: capped.truncated,
    totalBytes: capped.totalBytes,
    includedBytes: capped.includedBytes,
    untrackedFiles,
    coverage,
  };
}

/**
 * Strictly validate structured review JSON output against `STRUCTURED_REVIEW_SCHEMA`.
 * Rejects malformed JSON, non-objects, missing required fields, extra unknown fields,
 * illegal verdicts/riskLevels/severities, and invalid finding field types.
 *
 * @param {string} rawText
 * @returns {{ ok: true, value: Record<string, any> } | { ok: false, code: string, error: string }}
 */
function validateStructuredReviewResult(rawText) {
  const raw = typeof rawText === "string" ? rawText.trim() : "";
  if (!raw) {
    return { ok: false, code: "empty_output", error: "Structured review returned empty output instead of JSON." };
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return {
      ok: false,
      code: "invalid_json",
      error: `Structured review output is not valid JSON: ${err && /** @type {any} */ (err).message ? /** @type {any} */ (err).message : String(err)}`,
    };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      code: "invalid_type",
      error: "Structured review output must be a JSON object.",
    };
  }

  for (const key of REQUIRED_TOP_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(parsed, key)) {
      return {
        ok: false,
        code: "missing_field",
        error: `Structured review output is missing required field "${key}".`,
      };
    }
  }
  for (const key of Object.keys(parsed)) {
    if (!ALLOWED_TOP_KEYS.has(key)) {
      return {
        ok: false,
        code: "unexpected_field",
        error: `Structured review output contains unexpected field "${key}".`,
      };
    }
  }

  if (typeof parsed.verdict !== "string" || !VALID_VERDICTS.has(parsed.verdict)) {
    return {
      ok: false,
      code: "invalid_verdict",
      error: `Structured review verdict "${String(parsed.verdict)}" is invalid; expected one of: ${Array.from(VALID_VERDICTS).join(", ")}.`,
    };
  }
  if (typeof parsed.summary !== "string") {
    return {
      ok: false,
      code: "invalid_field",
      error: 'Structured review field "summary" must be a string.',
    };
  }
  if (typeof parsed.riskLevel !== "string" || !VALID_RISK_LEVELS.has(parsed.riskLevel)) {
    return {
      ok: false,
      code: "invalid_risk_level",
      error: `Structured review riskLevel "${String(parsed.riskLevel)}" is invalid; expected one of: ${Array.from(VALID_RISK_LEVELS).join(", ")}.`,
    };
  }
  if (!Array.isArray(parsed.findings)) {
    return {
      ok: false,
      code: "invalid_field",
      error: 'Structured review field "findings" must be an array.',
    };
  }

  for (let i = 0; i < parsed.findings.length; i += 1) {
    const item = parsed.findings[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return {
        ok: false,
        code: "invalid_finding",
        error: `Structured review findings[${i}] must be a JSON object.`,
      };
    }
    for (const key of REQUIRED_FINDING_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(item, key)) {
        return {
          ok: false,
          code: "invalid_finding",
          error: `Structured review findings[${i}] is missing required field "${key}".`,
        };
      }
    }
    for (const key of Object.keys(item)) {
      if (!ALLOWED_FINDING_KEYS.has(key)) {
        return {
          ok: false,
          code: "invalid_finding",
          error: `Structured review findings[${i}] contains unexpected field "${key}".`,
        };
      }
    }
    if (typeof item.severity !== "string" || !VALID_FINDING_SEVERITIES.has(item.severity)) {
      return {
        ok: false,
        code: "invalid_finding",
        error: `Structured review findings[${i}].severity "${String(item.severity)}" is invalid.`,
      };
    }
    for (const strField of ["category", "file", "title", "detail", "suggestion"]) {
      if (typeof item[strField] !== "string") {
        return {
          ok: false,
          code: "invalid_finding",
          error: `Structured review findings[${i}].${strField} must be a string.`,
        };
      }
    }
    if (item.line !== null && (typeof item.line !== "number" || !Number.isInteger(item.line))) {
      return {
        ok: false,
        code: "invalid_finding",
        error: `Structured review findings[${i}].line must be an integer or null.`,
      };
    }
  }

  return { ok: true, value: parsed };
}

/**
 * Evaluate whether a structured review passes automatic acceptance checks.
 * Requires valid structured output, complete diff coverage, and explicit `approve` verdict.
 *
 * @param {Record<string, any> | null | undefined} reviewResult
 * @param {Record<string, any> | null | undefined} reviewCoverage
 */
function evaluateReviewAcceptance(reviewResult, reviewCoverage) {
  /** @type {string[]} */
  const blockedReasons = [];
  const hasValidResult = Boolean(
    reviewResult &&
      typeof reviewResult === "object" &&
      typeof reviewResult.verdict === "string" &&
      VALID_VERDICTS.has(reviewResult.verdict)
  );
  if (!hasValidResult) {
    blockedReasons.push("No valid structured review result was produced.");
  }

  const coverageStatus =
    reviewCoverage && typeof reviewCoverage.status === "string"
      ? reviewCoverage.status
      : "unknown";
  const coverageComplete = Boolean(reviewCoverage && reviewCoverage.complete === true);
  if (!coverageComplete) {
    blockedReasons.push(
      (reviewCoverage && reviewCoverage.warning) ||
        `Review coverage is incomplete (${coverageStatus}).`
    );
  }

  const verdict = hasValidResult ? reviewResult.verdict : null;
  if (hasValidResult && verdict !== "approve") {
    blockedReasons.push(`Review verdict is "${verdict}", not "approve".`);
  }

  const eligible = hasValidResult && coverageComplete;
  const approved = eligible && verdict === "approve";
  return {
    eligible,
    approved,
    verdict,
    coverageStatus,
    blockedReasons,
  };
}

module.exports = {
  MAX_STRUCTURED_DIFF_BYTES,
  DEFAULT_GIT_TIMEOUT_MS,
  DEFAULT_GIT_MAX_BUFFER,
  ReviewError,
  runGitStrict,
  capUtf8Bytes,
  inspectDiffBinaryCoverage,
  resolveReviewScope,
  collectStructuredReviewDiff,
  validateStructuredReviewResult,
  evaluateReviewAcceptance,
};
