// @ts-check
"use strict";

const { StringDecoder } = require("node:string_decoder");

const MAX_PREVIEW_CHARS = 2000;

/**
 * Truncate string cleanly to keep timeline records compact.
 * @param {unknown} value
 * @param {number} [limit]
 * @returns {string}
 */
function truncateText(value, limit = MAX_PREVIEW_CHARS) {
  const str = String(value ?? "");
  if (str.length <= limit) return str;
  let end = Math.max(0, Math.trunc(limit));
  const last = str.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${str.slice(0, end)}… [truncated ${str.length - end} chars]`;
}

/**
 * Extract thread/session ID from any Codex JSONL event structure.
 * @param {Record<string, any>} obj
 * @returns {string}
 */
function extractThreadId(obj) {
  if (!obj || typeof obj !== "object") return "";
  if (typeof obj.thread_id === "string" && obj.thread_id) return obj.thread_id;
  if (typeof obj.session_id === "string" && obj.session_id) return obj.session_id;
  if (obj.thread && typeof obj.thread === "object" && typeof obj.thread.id === "string") {
    return obj.thread.id;
  }
  if (obj.session && typeof obj.session === "object" && typeof obj.session.id === "string") {
    return obj.session.id;
  }
  return "";
}

/**
 * Extract normalized usage counters if present.
 * @param {Record<string, any>} obj
 */
function extractUsage(obj) {
  const u = obj?.usage || obj?.turn?.usage || obj?.response?.usage;
  if (!u || typeof u !== "object") return null;
  const input = Number(u.input_tokens ?? u.inputTokens ?? 0);
  const cached = Number(u.cached_input_tokens ?? u.cachedInputTokens ?? 0);
  const output = Number(u.output_tokens ?? u.outputTokens ?? 0);
  if (!Number.isFinite(input) && !Number.isFinite(output)) return null;
  return {
    inputTokens: Number.isFinite(input) ? input : 0,
    cachedInputTokens: Number.isFinite(cached) ? cached : 0,
    outputTokens: Number.isFinite(output) ? output : 0,
  };
}

/**
 * Normalize a single Codex `--json` JSONL line (or plain text fallback).
 * @param {string} rawLine
 * @returns {{
 *   kind: string,
 *   rawType?: string,
 *   threadId?: string,
 *   text?: string,
 *   command?: string,
 *   exitCode?: number | null,
 *   status?: string,
 *   files?: Array<{ path: string, kind: string }>,
 *   usage?: { inputTokens: number, cachedInputTokens: number, outputTokens: number } | null,
 *   worktreePath?: string,
 * } | null}
 */
function parseCodexJsonlLine(rawLine) {
  const line = String(rawLine || "").trim();
  if (!line) return null;

  let obj;
  try {
    obj = JSON.parse(line);
  } catch {
    return {
      kind: "raw_log",
      text: truncateText(line),
    };
  }

  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return {
      kind: "raw_log",
      text: truncateText(line),
    };
  }

  const rawType = String(obj.type || obj.event || "");
  const threadId = extractThreadId(obj);
  const usage = extractUsage(obj);
  const worktreePath = typeof obj.worktree_path === "string"
    ? obj.worktree_path
    : (typeof obj.cwd === "string" && /worktree/i.test(obj.cwd) ? obj.cwd : "");

  // Thread / Session start
  if (rawType === "thread.started" || rawType === "session.started" || rawType === "session.configured") {
    return {
      kind: "thread_started",
      rawType,
      threadId: threadId || undefined,
      worktreePath: worktreePath || undefined,
    };
  }

  // Turn lifecycle
  if (rawType === "turn.started") {
    return { kind: "turn_started", rawType, threadId: threadId || undefined };
  }
  if (rawType === "turn.completed") {
    return {
      kind: "turn_completed",
      rawType,
      threadId: threadId || undefined,
      usage,
    };
  }
  if (rawType === "turn.failed" || rawType === "error") {
    const errMsg = obj.error?.message || obj.message || obj.detail || JSON.stringify(obj);
    return {
      kind: "error",
      rawType,
      threadId: threadId || undefined,
      text: truncateText(errMsg),
    };
  }

  // Codex item events: item.started / item.updated / item.completed
  const item = obj.item && typeof obj.item === "object" ? obj.item : null;
  if (item) {
    const itemType = String(item.type || "");
    if (itemType === "command_execution" || itemType === "shell_call" || itemType === "exec_command") {
      return {
        kind: "command_execution",
        rawType: `${rawType}:${itemType}`,
        command: truncateText(item.command || item.cmd || "", 500),
        exitCode: typeof item.exit_code === "number" ? item.exit_code : null,
        status: String(item.status || (rawType === "item.completed" ? "completed" : "running")),
        text: item.aggregated_output ? truncateText(item.aggregated_output) : undefined,
      };
    }

    if (itemType === "file_change" || itemType === "apply_patch") {
      const changes = Array.isArray(item.changes) ? item.changes : [];
      const files = changes
        .filter((c) => c && typeof c === "object" && c.path)
        .map((c) => ({
          path: String(c.path),
          kind: String(c.kind || c.action || "update"),
        }));
      return {
        kind: "file_change",
        rawType: `${rawType}:${itemType}`,
        status: String(item.status || (rawType === "item.completed" ? "completed" : "in_progress")),
        files,
      };
    }

    if (itemType === "agent_message" || itemType === "assistant_message" || itemType === "message") {
      const text = item.text || (Array.isArray(item.content)
        ? item.content.map((c) => typeof c === "string" ? c : c?.text).filter(Boolean).join("\n")
        : "");
      return {
        kind: "agent_message",
        rawType: `${rawType}:${itemType}`,
        text: truncateText(text),
      };
    }

    if (itemType === "reasoning") {
      return {
        kind: "reasoning",
        rawType: `${rawType}:${itemType}`,
        text: truncateText(item.text || item.summary || "", 600),
      };
    }

    if (itemType === "error") {
      return {
        kind: "error",
        rawType: `${rawType}:${itemType}`,
        text: truncateText(item.message || item.text || JSON.stringify(item)),
      };
    }
  }

  // Direct message fallback
  if (typeof obj.message === "string" || typeof obj.text === "string") {
    return {
      kind: rawType === "agent_message" ? "agent_message" : "raw_log",
      rawType: rawType || undefined,
      threadId: threadId || undefined,
      text: truncateText(obj.message || obj.text),
    };
  }

  return {
    kind: "raw_log",
    rawType: rawType || undefined,
    threadId: threadId || undefined,
    usage: usage || undefined,
    text: truncateText(line, 600),
  };
}

/**
 * Create a streaming line splitter + parser for stdout chunks.
 * @param {(event: ReturnType<typeof parseCodexJsonlLine>) => void} onEvent
 */
function createStreamParser(onEvent) {
  const decoder = new StringDecoder("utf8");
  let buffer = "";

  return {
    push(chunk) {
      buffer += Buffer.isBuffer(chunk) ? decoder.write(chunk) : decoder.end() + String(chunk || "");
      let idx;
      while ((idx = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 1);
        const parsed = parseCodexJsonlLine(line);
        if (parsed) onEvent(parsed);
      }
    },
    flush() {
      buffer += decoder.end();
      if (buffer.trim()) {
        const parsed = parseCodexJsonlLine(buffer);
        if (parsed) onEvent(parsed);
      }
      buffer = "";
    },
  };
}

module.exports = {
  MAX_PREVIEW_CHARS,
  truncateText,
  parseCodexJsonlLine,
  createStreamParser,
};
