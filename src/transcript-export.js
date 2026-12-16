"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { atomicWriteFileSync } = require("./file-lock");

const MAX_INVOCATION_TEXT_CHARS = 65536;
const MAX_EXPORT_EVENTS = 500;
const MAX_EXPORT_EVENTS_BYTES = 512 * 1024;
const VALID_SOURCE_TOOLS = Object.freeze([
  "codex_ask", "codex_dispatch", "codex_resume", "codex_fork",
  "codex_review", "codex_rework", "codex_ui_rework",
]);
const WRITE_OPTIONS = { mode: 0o600, allowCopyFallback: false };
const ciChar = ch => {
  const upper = ch.toUpperCase();
  const lower = ch.toLowerCase();
  return upper === lower ? upper : `[${upper}${lower}]`;
};
const ciWord = word => [...word].map(ciChar).join("");
const secretTermSource = parts => {
  const sepTerm = parts.map(ciWord).join("[_-]?");
  const camelTerm = `[${parts[0][0].toUpperCase()}]${ciWord(parts[0].slice(1))}${parts.slice(1).map(ciWord).join("")}`;
  return `(?:(?:[A-Za-z0-9_-]*[_\\-])?${sepTerm}|[A-Za-z0-9_-]*[a-z0-9]${camelTerm})`;
};
const SECRET_KEY_SOURCE = [
  ...["token", "auth", "authorization", "secret", "password", "passwd"].map(term => secretTermSource([term])),
  ...["api", "private", "secret"].map(prefix => secretTermSource([prefix, "key"])),
  ...[["secret", "access", "key"], ["encryption", "key"], ["signing", "key"], ["master", "key"], ["hmac", "key"]]
    .map(parts => secretTermSource(parts)),
].join("|");
const SECRET_FIELD = new RegExp(`^(?:${SECRET_KEY_SOURCE})$`);
const STANDALONE_EQUALS_SOURCE = String.raw`(?<![=!<>])=(?![=>])`;
const ASSIGNMENT_DELIMITER_SOURCE = `(?::|${STANDALONE_EQUALS_SOURCE})`;
const QUERY_PARAM_RE = new RegExp(
  `([?&])([A-Za-z0-9_.%~-]+?)((?:${STANDALONE_EQUALS_SOURCE})|%3[dD])([^&#\\s"']*)`,
  "g"
);
const ESCAPED_DQUOTE = String.raw`\\"`;
const DQUOTED_CONTENT_SOURCE = String.raw`(?:\\[\s\S]|[^"\\])`;
const SQUOTED_CONTENT_SOURCE = String.raw`(?:\\[\s\S]|[^'\\])`;
const ESCAPED_DQUOTED_CONTENT_SOURCE = String.raw`(?:\\\\(?:\\\\|\\"|[^"\\])|[^"\\])`;
const ESCAPED_JSON_SECRET_RE = new RegExp(
  `((?<![A-Za-z0-9_-])(?:${SECRET_KEY_SOURCE})${ESCAPED_DQUOTE}[ \\t]*:[ \\t]*${ESCAPED_DQUOTE})` +
  `(${ESCAPED_DQUOTED_CONTENT_SOURCE}*)` +
  `(${ESCAPED_DQUOTE})`,
  "g"
);
const ESCAPED_QUOTE_TEXT = '\\"';
const HEADER_VALUE_SOURCE =
  `(?:${ESCAPED_DQUOTE}(${ESCAPED_DQUOTED_CONTENT_SOURCE}*)${ESCAPED_DQUOTE}` +
  `|"(${DQUOTED_CONTENT_SOURCE}*)"|'(${SQUOTED_CONTENT_SOURCE}*)'|([^\\r\\n]+))`;
const HEADER_QUERY_VALUE_SOURCE =
  `(?:${ESCAPED_DQUOTE}(${ESCAPED_DQUOTED_CONTENT_SOURCE}*)${ESCAPED_DQUOTE}` +
  `|"(${DQUOTED_CONTENT_SOURCE}*)"|'(${SQUOTED_CONTENT_SOURCE}*)'|([^\\r\\n&]+))`;
const AUTH_HEADER_NAME_SOURCE = "(?:Proxy-)?Authorization";
const COOKIE_HEADER_NAME_SOURCE = "(?:Set-Cookie|Cookie)";
const AUTH_COLON_HEADER_RE = new RegExp(
  `((?<![A-Za-z0-9_-])${AUTH_HEADER_NAME_SOURCE}(?:\\\\?["'])?[ \\t]*:[ \\t]*)${HEADER_VALUE_SOURCE}`,
  "gi"
);
const AUTH_EQUALS_HEADER_RE = new RegExp(
  `((?<![?&])(?<![A-Za-z0-9_-])${AUTH_HEADER_NAME_SOURCE}(?:\\\\?["'])?[ \\t]*${STANDALONE_EQUALS_SOURCE}[ \\t]*)${HEADER_VALUE_SOURCE}`,
  "gi"
);
const AUTH_QUERY_EQUALS_HEADER_RE = new RegExp(
  `((?<=[?&])${AUTH_HEADER_NAME_SOURCE}(?:\\\\?["'])?[ \\t]*${STANDALONE_EQUALS_SOURCE}[ \\t]*)${HEADER_QUERY_VALUE_SOURCE}`,
  "gi"
);
const COOKIE_COLON_HEADER_RE = new RegExp(
  `((?<![A-Za-z0-9_-])${COOKIE_HEADER_NAME_SOURCE}(?:\\\\?["'])?[ \\t]*:[ \\t]*)${HEADER_VALUE_SOURCE}`,
  "gi"
);
const COOKIE_EQUALS_HEADER_RE = new RegExp(
  `((?<![?&])(?<![A-Za-z0-9_-])${COOKIE_HEADER_NAME_SOURCE}(?:\\\\?["'])?[ \\t]*${STANDALONE_EQUALS_SOURCE}[ \\t]*)${HEADER_VALUE_SOURCE}`,
  "gi"
);
const COOKIE_QUERY_EQUALS_HEADER_RE = new RegExp(
  `((?<=[?&])${COOKIE_HEADER_NAME_SOURCE}(?:\\\\?["'])?[ \\t]*${STANDALONE_EQUALS_SOURCE}[ \\t]*)${HEADER_QUERY_VALUE_SOURCE}`,
  "gi"
);
const AUTH_HEADER_RES = [AUTH_COLON_HEADER_RE, AUTH_EQUALS_HEADER_RE, AUTH_QUERY_EQUALS_HEADER_RE];
const COOKIE_HEADER_RES = [COOKIE_COLON_HEADER_RE, COOKIE_EQUALS_HEADER_RE, COOKIE_QUERY_EQUALS_HEADER_RE];
const TOKEN_FAMILY_RE = /(?<![A-Za-z0-9])(?:sk-(?:proj-|ant-)?[A-Za-z0-9_-]{16,}|gh[po]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z_-]{30,}|AKIA[0-9A-Z]{16})/g;
const PLAIN_BEARER_RE = /(\bBearer[ \t]+)[a-z0-9._~+/-]{16,}=*/gi;
const ASSIGNMENT_SECRET_RE = new RegExp(
  `((?<![A-Za-z0-9_-])(?:${SECRET_KEY_SOURCE})["']?\\s*${ASSIGNMENT_DELIMITER_SOURCE}\\s*)` +
  `(?:"(${DQUOTED_CONTENT_SOURCE}+)"|'(${SQUOTED_CONTENT_SOURCE}+)'|([^\\s"'&,;]{1,}))`,
  "g"
);
const SKIP_ASSIGNMENT_VALUES = new Set(["true", "false", "null", "undefined", "[redacted]", "bearer"]);
const CODE_CALL_RE = /^[A-Za-z_$][\w$]*(?:(?:\??\.)[A-Za-z_$][\w$]*)*\??\([^)]*\)$/;
const CODE_MEMBER_RE = /^[A-Za-z_$][\w$]*(?:(?:\??\.)[A-Za-z_$][\w$]*|\[[^\]]+\])+$/;
const MAX_INVOCATION_ARG_STRING_CHARS = 16384;
const MAX_INVOCATION_ARG_ARRAY_ITEMS = 50;
const MAX_INVOCATION_ARG_OBJECT_KEYS = 40;
const MAX_INVOCATION_ARG_DEPTH = 5;

function safeSlice(str, maxUnits) {
  if (str.length <= maxUnits) return str;
  if (maxUnits <= 0) return "";
  const code = str.charCodeAt(maxUnits - 1);
  if (code >= 0xd800 && code <= 0xdbff) return str.slice(0, maxUnits - 1);
  return str.slice(0, maxUnits);
}

function redactPrivateKeyBlocks(text) {
  const BEGIN = "-----BEGIN ";
  const END = "-----END ";
  const DASHES = "-----";
  const isPrivateKeyLabel = label => /^[A-Z0-9 ]*PRIVATE KEY$/.test(label);
  let output = "";
  let pos = 0;
  while (pos < text.length) {
    const beginStart = text.indexOf(BEGIN, pos);
    if (beginStart === -1) break;
    const labelStart = beginStart + BEGIN.length;
    const labelEnd = text.indexOf(DASHES, labelStart);
    if (labelEnd === -1) break;
    if (!isPrivateKeyLabel(text.slice(labelStart, labelEnd))) {
      output += text.slice(pos, beginStart + BEGIN.length);
      pos = beginStart + BEGIN.length;
      continue;
    }
    let search = labelEnd + DASHES.length;
    let endAfter = -1;
    while (search < text.length) {
      const endStart = text.indexOf(END, search);
      if (endStart === -1) break;
      const endLabelStart = endStart + END.length;
      const endLabelEnd = text.indexOf(DASHES, endLabelStart);
      if (endLabelEnd === -1) break;
      if (isPrivateKeyLabel(text.slice(endLabelStart, endLabelEnd))) {
        endAfter = endLabelEnd + DASHES.length;
        break;
      }
      search = endLabelEnd + DASHES.length;
    }
    if (endAfter === -1) break;
    output += text.slice(pos, beginStart) + "[REDACTED]";
    pos = endAfter;
  }
  return output + text.slice(pos);
}

function redactCompositeHeader(prefix, quote, value, isAuthorization) {
  if (!value) return prefix + quote + value + quote;
  if (isAuthorization) {
    const bearerLead = value.match(/^Bearer[ \t]+/i);
    if (bearerLead) {
      const rest = value.slice(bearerLead[0].length);
      if (!rest || rest === "[REDACTED]") return prefix + quote + value + quote;
      return prefix + quote + bearerLead[0] + "[REDACTED]" + quote;
    }
  }
  return prefix + quote + (value === "[REDACTED]" ? value : "[REDACTED]") + quote;
}

function redactHeaderMatch(prefix, escaped, doubleQuoted, singleQuoted, bare, isAuthorization) {
  if (escaped != null) return redactCompositeHeader(prefix, ESCAPED_QUOTE_TEXT, escaped, isAuthorization);
  if (doubleQuoted != null) return redactCompositeHeader(prefix, '"', doubleQuoted, isAuthorization);
  if (singleQuoted != null) return redactCompositeHeader(prefix, "'", singleQuoted, isAuthorization);
  return redactCompositeHeader(prefix, "", bare, isAuthorization);
}

function isCodeAssignment(fullText, offset, unquoted) {
  const trimmed = unquoted.replace(/}+$/, "");
  if (CODE_CALL_RE.test(unquoted) || CODE_MEMBER_RE.test(unquoted)
    || CODE_CALL_RE.test(trimmed) || CODE_MEMBER_RE.test(trimmed)) return true;
  const before = fullText.slice(Math.max(0, offset - 40), offset);
  return /(?:^|[^\w$])(?:const|let|var)\s+$/.test(before);
}

function redactTranscriptText(text) {
  if (text == null) return "";
  let output = redactPrivateKeyBlocks(String(text));
  const lower = output.toLowerCase();
  if (output.includes('\\"')) {
    output = output.replace(ESCAPED_JSON_SECRET_RE, (match, prefix, value, suffix) =>
      prefix + (value && value !== "[REDACTED]" ? "[REDACTED]" : value) + suffix);
  }
  if (lower.includes("authorization")) {
    for (const re of AUTH_HEADER_RES) {
      output = output.replace(re, (match, prefix, escaped, doubleQuoted, singleQuoted, bare) =>
        redactHeaderMatch(prefix, escaped, doubleQuoted, singleQuoted, bare, true));
    }
  }
  if (lower.includes("cookie")) {
    for (const re of COOKIE_HEADER_RES) {
      output = output.replace(re, (match, prefix, escaped, doubleQuoted, singleQuoted, bare) =>
        redactHeaderMatch(prefix, escaped, doubleQuoted, singleQuoted, bare, false));
    }
  }
  if (output.includes("?") || output.includes("&")) {
    output = output.replace(QUERY_PARAM_RE, (match, lead, rawKey, separator) => {
      let key = rawKey;
      try {
        key = decodeURIComponent(rawKey);
      } catch {}
      return SECRET_FIELD.test(key) ? lead + rawKey + separator + "[REDACTED]" : match;
    });
  }
  if (output.includes("sk-") || output.includes("ghp_") || output.includes("gho_")
    || output.includes("github_pat_") || output.includes("AIza") || output.includes("AKIA")) {
    output = output.replace(TOKEN_FAMILY_RE, "[REDACTED]");
  }
  if ((output.includes("=") || output.includes(":"))
    && (lower.includes("token") || lower.includes("auth") || lower.includes("secret")
      || lower.includes("password") || lower.includes("passwd") || lower.includes("key"))) {
    output = output.replace(ASSIGNMENT_SECRET_RE,
      (match, prefix, double, single, unquoted, offset, fullText) => {
        if (double == null && single == null) {
          if (SKIP_ASSIGNMENT_VALUES.has(unquoted.toLowerCase())) return match;
          if (isCodeAssignment(fullText, offset, unquoted)) return match;
          return prefix + "[REDACTED]";
        }
        const quote = double != null ? '"' : single != null ? "'" : "";
        const body = double != null ? double : single;
        return prefix + quote + (body === "[REDACTED]" ? body : "[REDACTED]") + quote;
      });
  }
  if (lower.includes("bearer")) {
    output = output.replace(PLAIN_BEARER_RE, "$1[REDACTED]");
  }
  return output;
}

function isRedactableSecretKey(key, value) {
  return SECRET_FIELD.test(key) && value !== null && value !== undefined && value !== "" && typeof value !== "boolean";
}

// Redact before serialization so quotes, multiline keys and nested event data survive JSON encoding.
function redactValue(value, key = "") {
  if (isRedactableSecretKey(key, value)) return "[REDACTED]";
  if (typeof value === "string") {
    return redactTranscriptText(value);
  }
  if (Array.isArray(value)) return value.map(item => redactValue(item));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([name, item]) =>
      [redactTranscriptText(name), redactValue(item, name)]));
  }
  return value;
}

function sanitizeInvocationArg(value, key = "", depth = 0) {
  if (isRedactableSecretKey(key, value)) return "[REDACTED]";
  if (typeof value === "string") {
    return safeSlice(redactTranscriptText(value), MAX_INVOCATION_ARG_STRING_CHARS);
  }
  if (value == null || typeof value === "number" || typeof value === "boolean") return value;
  if (depth >= MAX_INVOCATION_ARG_DEPTH) return null;
  if (Array.isArray(value)) {
    return value.slice(0, MAX_INVOCATION_ARG_ARRAY_ITEMS)
      .map(item => sanitizeInvocationArg(item, "", depth + 1));
  }
  if (typeof value === "object") {
    return Object.fromEntries(Object.entries(value).slice(0, MAX_INVOCATION_ARG_OBJECT_KEYS).map(([name, item]) => [
      safeSlice(redactTranscriptText(name), 128),
      sanitizeInvocationArg(item, name, depth + 1),
    ]));
  }
  return null;
}

function normalizeFiles(files) {
  const unique = new Set();
  for (const file of Array.isArray(files) ? files : []) {
    if (typeof file !== "string" || !file.trim()) continue;
    unique.add(safeSlice(redactTranscriptText(file.trim()), 500));
    if (unique.size === 50) break;
  }
  return [...unique];
}

const MAX_INVOCATION_BYTES = 1536 * 1024;

const SHARED_FIELDS = ["role", "model", "provider", "sandbox", "reasoningEffort", "cwd", "sessionKey", "parentTaskId", "parentThreadId", "serviceTier"];
const INVOCATION_ARG_KEYS = Object.freeze([
  "prompt", "customInstructions", "feedback", "findings", "reviewTaskId", "files", "acceptanceCriteria", "extraContext",
  "cwd", "role", "model", "provider", "sandbox", "reasoningEffort", "serviceTier", "worktree",
  "reuseSession", "sessionKey", "parentTaskId", "parentThreadId", "baseBranch", "commitSha",
  "mode", "ephemeral", "title",
]);

function buildInvocationRecord(input = {}) {
  const optional = (value, limit) => typeof value === "string" ? safeSlice(redactTranscriptText(value), limit) || null : null;
  const raw = redactTranscriptText(input.rawPrompt);
  const assembled = redactTranscriptText(input.assembledPrompt);
  const record = {
    version: 1,
    capturedAt: optional(input.capturedAt, 100) || new Date().toISOString(),
    sourceTool: VALID_SOURCE_TOOLS.includes(input.sourceTool) ? input.sourceTool : "unknown",
    title: optional(input.title, 400) || "",
    rawPrompt: safeSlice(raw, MAX_INVOCATION_TEXT_CHARS),
    rawPromptTruncated: raw.length > MAX_INVOCATION_TEXT_CHARS,
    assembledPrompt: safeSlice(assembled, MAX_INVOCATION_TEXT_CHARS),
    assembledPromptTruncated: assembled.length > MAX_INVOCATION_TEXT_CHARS,
    args: (() => {
      const sourceArgs = input.args && typeof input.args === "object" && !Array.isArray(input.args) ? input.args : {};
      const args = Object.fromEntries(INVOCATION_ARG_KEYS.filter(key => sourceArgs[key] !== undefined)
        .map(key => [key, key === "files" ? normalizeFiles(sourceArgs[key]) : sanitizeInvocationArg(sourceArgs[key], key)]));
      return Object.keys(args).length ? redactValue(args) : undefined;
    })(),
    files: normalizeFiles(input.files),
    acceptanceCriteria: optional(input.acceptanceCriteria, 8192),
    feedback: optional(input.feedback, 16384),
    extraContext: optional(input.extraContext, 16384),
    worktree: Boolean(input.worktree),
    reuseSession: typeof input.reuseSession === "boolean" ? input.reuseSession : null,
  };
  for (const key of [...SHARED_FIELDS, "reviewScope"]) {
    record[key] = optional(input[key], 4096);
  }
  if (record.args === undefined) delete record.args;
  enforceInvocationRecordBudget(record);
  return record;
}

function enforceInvocationRecordBudget(record) {
  const size = () => Buffer.byteLength(JSON.stringify(record));
  if (size() <= MAX_INVOCATION_BYTES) return;
  if (record.args !== undefined) {
    delete record.args;
    if (size() <= MAX_INVOCATION_BYTES) return;
  }
  for (const key of ["extraContext", "feedback", "acceptanceCriteria"]) {
    if (record[key]) {
      record[key] = null;
      if (size() <= MAX_INVOCATION_BYTES) return;
    }
  }
  const raw = record.rawPrompt;
  const assembled = record.assembledPrompt;
  const rawFlag = record.rawPromptTruncated;
  const assembledFlag = record.assembledPromptTruncated;
  const applyPromptCap = limit => {
    record.rawPrompt = safeSlice(raw, limit);
    record.assembledPrompt = safeSlice(assembled, limit);
    record.rawPromptTruncated = rawFlag || record.rawPrompt.length < raw.length;
    record.assembledPromptTruncated = assembledFlag || record.assembledPrompt.length < assembled.length;
  };
  applyPromptCap(0);
  if (size() <= MAX_INVOCATION_BYTES) {
    let low = 0;
    let high = Math.max(raw.length, assembled.length);
    let best = 0;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      applyPromptCap(mid);
      if (size() <= MAX_INVOCATION_BYTES) {
        best = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    applyPromptCap(best);
    if (size() <= MAX_INVOCATION_BYTES) return;
  }
  record.files = [];
  record.title = "";
  record.reviewScope = null;
  for (const key of SHARED_FIELDS) record[key] = null;
  if (size() <= MAX_INVOCATION_BYTES) return;
  record.worktree = false;
  record.reuseSession = null;
  record.capturedAt = "";
  record.sourceTool = "unknown";
}

function ensureDirectory(dir, anchorRoot) {
  assertNoSymlinkPath(dir, anchorRoot);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  assertNoSymlinkPath(dir, anchorRoot);
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory()) throw new Error("Refusing non-directory path");
  if (process.platform !== "win32") fs.chmodSync(dir, 0o700);
}

function assertNoSymlinkPath(targetPath, anchorRoot) {
  const target = path.resolve(targetPath);
  const anchor = anchorRoot ? path.resolve(anchorRoot) : path.dirname(target);
  const relative = path.relative(anchor, target);
  if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) throw new Error("Path escapes safety anchor");
  let cursor = anchor;
  for (const component of relative.split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, component);
    const stat = fs.lstatSync(cursor, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) throw new Error("Refusing symlink path");
  }
}

function writePrivateFile(file, content) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat && (stat.isSymbolicLink() || !stat.isFile())) throw new Error("Refusing symlink or non-file target");
  atomicWriteFileSync(file, content, WRITE_OPTIONS);
}

function readBounded(dir, name, limit, anchorRoot) {
  assertNoSymlinkPath(dir, anchorRoot);
  if (!fs.lstatSync(dir).isDirectory()) return null;
  const file = path.join(dir, name);
  const stat = fs.lstatSync(file);
  if (!stat.isFile()) return null;
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || stat.ino !== opened.ino || stat.dev !== opened.dev) return null;
    const buffer = Buffer.alloc(Math.min(opened.size, limit));
    let n = 0;
    while (n < buffer.length) {
      const count = fs.readSync(fd, buffer, n, buffer.length - n, null);
      if (!count) break;
      n += count;
    }
    return { text: buffer.toString("utf8", 0, n), truncated: n < opened.size };
  } finally {
    fs.closeSync(fd);
  }
}

// Allow for UTF-8 and JSON escaping of both prompts and all optional fields.
function writeTaskInvocation(taskDir, record, anchorRoot) {
  const content = JSON.stringify(redactValue(record));
  if (Buffer.byteLength(content) > MAX_INVOCATION_BYTES) throw new Error("Invocation too large");
  ensureDirectory(taskDir, anchorRoot);
  writePrivateFile(path.join(taskDir, "invocation.json"), content);
}

function readTaskInvocation(taskDir, anchorRoot) {
  try {
    assertNoSymlinkPath(taskDir, anchorRoot);
    const data = readBounded(taskDir, "invocation.json", MAX_INVOCATION_BYTES, anchorRoot);
    if (!data || data.truncated) return null;
    const record = JSON.parse(data.text);
    if (record?.version !== 1 || typeof record.rawPrompt !== "string" || typeof record.sourceTool !== "string") return null;
    const clean = redactValue(record);
    clean.files = Array.isArray(clean.files) ? normalizeFiles(clean.files) : [];
    return clean;
  } catch {
    return null;
  }
}

function boundedInt(value, fallback, min, max) {
  const number = Number(value ?? fallback);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, Math.trunc(number))) : fallback;
}

function readTaskFullEvents(taskDir, options = {}, anchorRootArg) {
  const {
    maxEvents = MAX_EXPORT_EVENTS, maxBytes = MAX_EXPORT_EVENTS_BYTES, anchorRoot = anchorRootArg,
  } = options || {};
  const result = { events: [], truncated: false, totalLines: 0 };
  const limit = boundedInt(maxEvents, MAX_EXPORT_EVENTS, 0, MAX_EXPORT_EVENTS);
  let data;
  try {
    assertNoSymlinkPath(taskDir, anchorRoot);
    data = readBounded(taskDir, "events.jsonl", boundedInt(maxBytes, MAX_EXPORT_EVENTS_BYTES, 0, MAX_EXPORT_EVENTS_BYTES), anchorRoot);
  } catch {
    return result;
  }
  if (!data) return result;
  result.truncated = data.truncated;
  // Only count complete nonempty lines in the bounded prefix. Never parse a partial last line.
  const text = data.truncated ? data.text.slice(0, data.text.lastIndexOf("\n") + 1) : data.text;
  let parsed = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    result.totalLines++;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      // A damaged line should not hide subsequent events.
      continue;
    }
    if (!event || typeof event !== "object" || Array.isArray(event)) continue;
    if (result.events.length >= limit || parsed >= MAX_EXPORT_EVENTS) {
      result.truncated = true;
      continue;
    }
    parsed++;
    result.events.push(redactValue(event));
  }
  return result;
}

function inferSourceTool(task) {
  if (task.sourceTool) return task.sourceTool;
  if (task.executionMode === "external_api" || task.kind === "external_ask" || task.kind === "ask") return "codex_ask";
  if (task.kind === "fork" || task.forkedFromTaskId) return "codex_fork";
  if (task.kind === "resume" || task.resumedFromTaskId) {
    if (task.threadDecision?.mode === "auto_reuse" || task.reusedSession) {
      return task.ephemeral && task.role === "second_opinion" ? "codex_ask" : "codex_dispatch";
    }
    return "codex_resume";
  }
  if (task.kind === "rework") return "codex_rework";
  if (task.role === "second_opinion" && task.ephemeral) return "codex_ask";
  if (task.kind === "review" || task.reviewResult || task.role === "reviewer") return "codex_review";
  return "codex_dispatch";
}

function buildTaskTranscript(task, store, {
  includeAssembledPrompt = true, includeEvents = true, maxEvents = MAX_EXPORT_EVENTS,
} = {}) {
  const validId = typeof task.taskId === "string" && /^[A-Za-z0-9_-]+$/.test(task.taskId);
  const dir = validId && typeof store?.getTaskDir === "function" ? store.getTaskDir(task.taskId) : null;
  const invocation = (dir && readTaskInvocation(dir, store?.dataDir)) || {
    legacyFallback: true, sourceTool: inferSourceTool(task), rawPrompt: task.promptSummary || "",
    assembledPrompt: null, files: normalizeFiles(task.invocationFiles),
  };
  const timeline = includeEvents && dir ? readTaskFullEvents(dir, { maxEvents, anchorRoot: store?.dataDir }) : null;
  const transcript = {
    taskId: task.taskId, title: task.title || "", status: task.status || "unknown", phase: task.phase || null,
    sourceTool: invocation.sourceTool, hasFullInvocation: !invocation.legacyFallback,
    legacyFallback: Boolean(invocation.legacyFallback), codexThreadId: task.codexThreadId || null,
    createdAt: task.createdAt || null, startedAt: task.startedAt || null, completedAt: task.completedAt || task.finishedAt || null,
    durationMs: task.durationMs ?? null, usage: task.usage || null,
    invocation: includeAssembledPrompt ? invocation : {
      ...invocation, assembledPrompt: null, assembledPromptOmitted: Boolean(invocation.assembledPrompt),
    },
    output: {
      lastMessage: task.lastMessage || "", error: task.error ? String(task.error) : null,
      reviewResult: task.reviewResult || null,
    },
    events: timeline?.events || [], eventsTruncated: timeline?.truncated || false,
  };
  for (const key of SHARED_FIELDS) transcript[key] = task[key] || invocation[key] || null;
  return redactValue(transcript);
}

function selectTasksForExport(tasks, filters = {}, options = {}) {
  const requested = filters.taskId ? [filters.taskId] : Array.isArray(filters.taskIds) ? [...new Set(filters.taskIds)] : [];
  const explicit = requested.length > 0;
  const limit = boundedInt(filters.limit, explicit ? Math.min(50, Math.max(20, requested.length)) : 20, 1, 50);
  const applyLimit = selected => options.ignoreLimit === true ? selected : selected.slice(0, limit);
  const query = String(filters.query || "").trim().toLowerCase();
  const matches = tasks.filter(task => {
    if (explicit && !requested.includes(task.taskId)) return false;
    if (filters.sessionKey && task.sessionKey !== filters.sessionKey) return false;
    const source = inferSourceTool(task);
    if (!explicit && filters.sourceTool && source !== filters.sourceTool) return false;
    return explicit || !query || [task.taskId, task.title, task.promptSummary, source, task.role, task.model, task.provider, task.codexThreadId,
      task.cwd, task.invocationFiles, task.lastMessage].join("\n").toLowerCase().includes(query);
  });
  if (explicit) {
    const byId = new Map(matches.map(task => [task.taskId, task]));
    return applyLimit(requested.map(id => byId.get(id)).filter(Boolean));
  }
  const timestamp = task => Date.parse(task.createdAt) || 0;
  return applyLimit(matches.sort((a, b) => timestamp(b) - timestamp(a)));
}

function fenced(text) {
  const value = String(text || "");
  let length = 3;
  for (const match of value.matchAll(/`{3,}/g)) length = Math.max(length, match[0].length + 1);
  const fence = "`".repeat(length);
  return [fence, value, fence].join("\n");
}

function inline(value) {
  return String(value ?? "—").replace(/[\r\n]+/g, " ").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/([\\`|*\[\]~])/g, "\\$1");
}

function formatTranscriptMarkdown(transcripts, meta = {}) {
  const info = redactValue(meta);
  const lines = ["# Codex Transcript Export", "",
    "- Exported at: " + inline(info.exportedAt || new Date().toISOString()),
    "- Workspace: " + inline(info.workspace || info.cwd || "All"),
    "- Filters: " + inline(JSON.stringify(info.filters || {})),
    "- Tasks: " + transcripts.length, ""];
  transcripts.forEach((item, index) => {
    const task = redactValue(item);
    const { invocation: inv, output } = task;
    lines.push("## " + (index + 1) + ". " + inline(task.title || task.taskId) + " (" + inline(task.sourceTool) + ")", "");
    const fields = [
      ["Task ID", task.taskId], ["Source Tool", task.sourceTool], ["Status", task.status], ["Role", task.role],
      ["Model / Provider", [task.model, task.provider].filter(Boolean).join(" / ") || null],
      ["Sandbox", task.sandbox], ["Thread ID", task.codexThreadId], ["CWD", task.cwd],
      ["Created", task.createdAt], ["Duration", task.durationMs == null ? null : task.durationMs + " ms"],
    ];
    if (task.parentTaskId) fields.push(["Parent Task", task.parentTaskId]);
    if (Array.isArray(inv.files) && inv.files.length) fields.push(["Files referenced", inv.files.join(", ")]);
    for (const [label, value] of fields) lines.push("- " + label + ": " + inline(value));
    lines.push("", "### Antigravity 调用提示词 / Invocation Prompt (Keywords)", "");
    if (task.legacyFallback) lines.push("> Legacy task. Only the 300-character promptSummary is available.", "");
    if (inv.rawPromptTruncated) lines.push("> Raw prompt truncated.", "");
    lines.push(fenced(inv.rawPrompt), "");
    for (const [label, value] of [["Acceptance Criteria", inv.acceptanceCriteria], ["Feedback", inv.feedback],
      ["Extra Context", inv.extraContext], ["Review Scope", inv.reviewScope]]) {
      if (value) lines.push("#### " + label, "", fenced(value), "");
    }
    if (inv.assembledPrompt) {
      lines.push("<details><summary>Full Assembled Prompt Sent to Codex</summary>", "");
      if (inv.assembledPromptTruncated) lines.push("> Assembled prompt truncated.", "");
      lines.push(fenced(inv.assembledPrompt), "", "</details>", "");
    }
    lines.push("### Codex Output", "", fenced(output.lastMessage), "");
    if (output.error) lines.push("#### Error", "", fenced(output.error), "");
    const review = output.reviewResult;
    if (review) lines.push("**Review Verdict** " + inline(review.verdict || review.summary || JSON.stringify(review)).slice(0, 500), "");
    if (task.events?.length || task.eventsTruncated) {
      lines.push("### Timeline Events", "");
      for (const event of task.events || []) {
        const detail = event.text || event.message || event.command || event.output || "";
        lines.push("- " + [event.ts || event.timestamp, event.kind || event.type || "event", detail]
          .filter(Boolean).map(inline).join(" · ").slice(0, 500));
      }
      if (task.eventsTruncated) lines.push("- Timeline truncated.");
      lines.push("");
    }
  });
  return lines.join("\n");
}

function formatTranscriptJson(transcripts, meta = {}) {
  return JSON.stringify(redactValue({
    schemaVersion: 1, exportedAt: meta.exportedAt || new Date().toISOString(),
    count: transcripts.length, meta, transcripts,
  }), null, 2);
}

function saveExportFile(dataDir, { format = "markdown", content, filenameHint = "" }) {
  if (format !== "markdown" && format !== "json") throw new Error("Unsupported export format");
  if (typeof content !== "string") throw new TypeError("Expected string content");
  // Preserve the caller's JSON formatting when no additional redaction was needed.
  if (format === "json") {
    const parsed = JSON.parse(content);
    const clean = redactValue(parsed);
    if (JSON.stringify(parsed) !== JSON.stringify(clean)) content = JSON.stringify(clean, null, 2);
  } else {
    content = redactTranscriptText(content);
  }
  const dir = path.resolve(dataDir, "exports");
  ensureDirectory(dir, dataDir);
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
  const hint = redactTranscriptText(filenameHint).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) || "tasks";
  const ext = format === "json" ? ".json" : ".md";
  let filename, filePath;
  do {
    filename = ["codex-transcript", stamp, hint, randomBytes(2).toString("hex")].join("-") + ext;
    filePath = path.resolve(dir, filename);
    if (path.dirname(filePath) !== dir) throw new Error("Invalid export path");
  } while (fs.lstatSync(filePath, { throwIfNoEntry: false }));
  writePrivateFile(filePath, content);
  return { filePath, filename, format, bytes: Buffer.byteLength(content) };
}

module.exports = {
  MAX_INVOCATION_TEXT_CHARS, MAX_INVOCATION_BYTES, MAX_EXPORT_EVENTS, MAX_EXPORT_EVENTS_BYTES, VALID_SOURCE_TOOLS,
  safeSlice, inferSourceTool, redactTranscriptText, redactValue, sanitizeInvocationArg, buildInvocationRecord, writeTaskInvocation, readTaskInvocation, readTaskFullEvents,
  buildTaskTranscript, selectTasksForExport, formatTranscriptMarkdown, formatTranscriptJson, saveExportFile,
};
