"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { parseCodexJsonlLine, createStreamParser, truncateText } = require("../src/event-parser");

test("worker JSONL preserves split UTF-8, mixed content and the last unterminated event", () => {
  const events = [];
  const parser = createStreamParser((event) => events.push(event));
  const input = [
    { type: "item.completed", item: { type: "file_change", changes: [{ path: "文档/🚀.md" }] } },
    { type: "item.completed", item: { type: "message", content: [null, { text: "完成" }, "🚀"] } },
  ].map((item) => JSON.stringify(item)).join("\r\n");
  for (const byte of Buffer.from(input)) parser.push(Buffer.from([byte]));
  parser.flush();
  parser.flush();
  assert.equal(events.length, 2);
  assert.equal(events[0].files[0].path, "文档/🚀.md");
  assert.equal(events[1].text, "完成\n🚀");
  assert.equal(truncateText("好🚀", 2), "好… [truncated 2 chars]");
});

test("parseCodexJsonlLine extracts thread_id, commands, file changes, messages, and usage", () => {
  const t = parseCodexJsonlLine('{"type":"thread.started","thread_id":"th_123"}');
  assert.equal(t.kind, "thread_started");
  assert.equal(t.threadId, "th_123");

  const cmd = parseCodexJsonlLine(
    JSON.stringify({
      type: "item.completed",
      item: { type: "command_execution", command: "npm test", exit_code: 0, status: "completed" },
    })
  );
  assert.equal(cmd.kind, "command_execution");
  assert.equal(cmd.command, "npm test");
  assert.equal(cmd.exitCode, 0);

  const fc = parseCodexJsonlLine(
    JSON.stringify({
      type: "item.completed",
      item: { type: "file_change", changes: [{ path: "src/a.js", kind: "update" }] },
    })
  );
  assert.equal(fc.kind, "file_change");
  assert.deepEqual(fc.files, [{ path: "src/a.js", kind: "update" }]);

  const msg = parseCodexJsonlLine(
    JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "Done!" } })
  );
  assert.equal(msg.kind, "agent_message");
  assert.equal(msg.text, "Done!");

  const done = parseCodexJsonlLine(
    JSON.stringify({ type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 4, output_tokens: 5 } })
  );
  assert.equal(done.kind, "turn_completed");
  assert.deepEqual(done.usage, { inputTokens: 10, cachedInputTokens: 4, outputTokens: 5 });
});

test("createStreamParser handles fragmented CRLF chunks and malformed lines", () => {
  const events = [];
  const parser = createStreamParser((e) => events.push(e));

  parser.push('{"type":"thread.started","th');
  parser.push('read_id":"th_abc"}\r\nnot json line\r\n{"type":"turn.started"}');
  parser.flush();

  assert.equal(events.length, 3);
  assert.equal(events[0].threadId, "th_abc");
  assert.equal(events[1].kind, "raw_log");
  assert.equal(events[1].text, "not json line");
  assert.equal(events[2].kind, "turn_started");
});

test("parseCodexJsonlLine normalizes item.completed with item.type === 'error'", () => {
  const evt = parseCodexJsonlLine(
    JSON.stringify({
      type: "item.completed",
      item: { id: "item_0", type: "error", message: "Unrecognized setting ignored" },
    })
  );
  assert.equal(evt.kind, "error");
  assert.equal(evt.text, "Unrecognized setting ignored");
});
