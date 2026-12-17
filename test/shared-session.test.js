"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  SharedSessionStore,
  normalizeSessionKey,
  buildSharedContextBlock,
} = require("../src/shared-session");

test("live readers refresh briefs, warm threads and cleared sessions without losing revision checks", (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-live-session-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const a = new SharedSessionStore({ dataDir });
  const b = new SharedSessionStore({ dataDir });
  a.upsertBrief("demo", { goal: "first" });
  assert.equal(b.getSession("demo").goal, "first");
  a.upsertBrief("demo", { goal: "other" });
  assert.throws(() => b.upsertBrief("demo", { goal: "stale" }), /conflict/i);
  assert.equal(b.listSessions()[0].goal, "other");
  b.recordTurn("demo", { taskId: "task", role: "reviewer", threadId: "thread", bindThread: true });
  assert.equal(a.getSession("demo").activeThreadId, "thread");
  b.clearSession("demo");
  assert.equal(a.getSession("demo"), null);
});

test("SharedSessionStore normalizes keys, persists briefs, caps block length, and clears cleanly", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-shared-sess-"));
  const wsDir = path.join(tmpDir, "payments-api");
  fs.mkdirSync(wsDir, { recursive: true });

  try {
    const key = normalizeSessionKey(wsDir);
    assert.ok(key.length > 0);
    if (process.platform === "win32") {
      assert.equal(normalizeSessionKey(wsDir.toUpperCase()), key);
    }

    const store1 = new SharedSessionStore({ dataDir: tmpDir });
    const brief = store1.upsertBrief(wsDir, {
      cwd: wsDir,
      goal: "Add idempotency lock without latency regressions",
      decisions: ["Use Redis Lua atomic EVAL", "Reuse warm thread for reviews"],
      constraints: ["Zero external npm deps"],
    });
    assert.equal(brief.goal, "Add idempotency lock without latency regressions");
    assert.equal(brief.decisions.length, 2);

    store1.recordTurn(wsDir, {
      taskId: "t_1",
      cwd: wsDir,
      role: "reviewer",
      threadId: "th_shared_01",
      sandbox: "read-only",
      provider: "magpie",
      bindThread: true,
      briefRevision: brief.briefRevision,
      summary: "Verified mutex check and zero new runtime dependencies.",
    });

    const store2 = new SharedSessionStore({ dataDir: tmpDir });
    const loaded = store2.getSession(wsDir);
    assert.ok(loaded);
    assert.equal(loaded.activeThreadId, "th_shared_01");
    assert.equal(loaded.turnCount, 1);
    assert.equal(loaded.recentHandoffs.length, 1);

    // Omitting bindThread must NOT bind thread
    store2.recordTurn(wsDir, {
      taskId: "t_no_bind",
      cwd: wsDir,
      role: "second_opinion",
      threadId: "th_should_not_bind",
      summary: "Unbound opinion",
    });
    assert.equal(store2.getSession(wsDir).activeThreadId, "th_shared_01");

    // Editing goal increments briefRevision
    const edited = store2.upsertBrief(wsDir, { goal: "Updated webhook locking criteria" });
    assert.equal(edited.briefRevision, 2);

    // Reserved prototype keys normalize safely away from Object.prototype
    assert.equal(normalizeSessionKey("__proto__"), "default");
    assert.equal(normalizeSessionKey("constructor"), "default");
    assert.equal(store2.getSession("toString"), null);

    const block = buildSharedContextBlock(edited, { compact: true });
    assert.match(block, /\[Shared Antigravity × Codex Session Context\]/);
    assert.match(block, /Updated webhook locking/);
    assert.match(block, /Redis Lua/);
    assert.ok(block.length <= 1850, `Expected capped context block, got ${block.length}`);

    // Authoritative replacement explicitly instructs Codex to discard cleared fields
    const clearedBrief = store2.upsertBrief(wsDir, { goal: "", constraints: [] });
    const authBlock = buildSharedContextBlock(clearedBrief, null, { authoritativeUpdate: true });
    assert.match(authBlock, /Authoritative Replacement/);
    assert.match(authBlock, /discard previous goal/);
    assert.match(authBlock, /discard previous constraints/);

    assert.equal(store2.clearSession(wsDir), true);
    assert.equal(store2.getSession(wsDir), null);
    assert.equal(store2.clearSession(wsDir), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
