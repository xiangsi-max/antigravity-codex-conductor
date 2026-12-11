"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const { TaskStore } = require("../src/store");
const { TelemetryStore } = require("../src/telemetry");
const { SharedSessionStore } = require("../src/shared-session");
const { ExternalProviderStore } = require("../src/external-providers");
const { TaskManager, mergeLocalNoProxy } = require("../src/task-manager");
const { resolveRoleOptions } = require("../src/roles");

const MOCK_CODEX = path.resolve(__dirname, "fixtures", "mock-codex.mjs");

function createTestManager(tmpDir, extraEnv = {}) {
  const store = new TaskStore({ dataDir: path.join(tmpDir, "data") });
  const logFile = path.join(tmpDir, "args.jsonl");
  const resolver = () => ({
    ok: true,
    executable: process.execPath,
    spawnCommand: process.execPath,
    spawnPrefixArgs: [MOCK_CODEX],
    needsShellFallback: false,
    source: "test-mock",
  });
  const { spawn } = require("node:child_process");
  const spawnFn = (cmd, args, opts) =>
    spawn(cmd, args, {
      ...opts,
      env: { ...process.env, MOCK_CODEX_LOG_ARGS: logFile, ...extraEnv },
    });
  const manager = new TaskManager({ store, resolver, spawnFn });
  return { store, manager, logFile };
}

test("resolveRoleOptions enforces read-only never receives autoApprove=true", () => {
  const rev = resolveRoleOptions("reviewer", { autoApprove: true });
  assert.equal(rev.sandbox, "read-only");
  assert.equal(rev.autoApprove, false);

  const imp = resolveRoleOptions("implementer");
  assert.equal(imp.sandbox, "workspace-write");
  assert.equal(imp.autoApprove, true);
});

test("TaskManager native review rejects custom criteria and launches plain scope flags", async () => {
  const manager = new TaskManager({
    store: { reconcileStaleTasks() {}, ensureTaskDir: () => ".", getSettings: () => ({}) },
  });
  manager._spawnTask = async (cfg) => cfg;

  for (const [mode, scope, flags] of [
    ["uncommitted", {}, ["--uncommitted"]],
    ["base", { baseBranch: "main" }, ["--base", "main"]],
    ["commit", { commitSha: "abc123" }, ["--commit", "abc123"]],
  ]) {
    await assert.rejects(manager.review({ mode, ...scope, prompt: "Look for regressions" }),
      /cannot accept custom review criteria.*mode='structured'/);

    const cfg = await manager.review({ mode, ...scope, prompt: " \t " });
    assert.deepEqual(cfg.cliArgs.slice(0, 4), ["exec", "review", "--json", "-o"]);
    assert.deepEqual(cfg.cliArgs.slice(5), flags);
    assert.equal(cfg.stdinText, "");
  }
});

test("TaskManager dispatch, wait, resume, fork, and structured review end-to-end", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-tm-"));
  const repoDir = path.join(tmpDir, "repo");
  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync("git", ["init"], { cwd: repoDir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoDir, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: repoDir, stdio: "ignore" });
  fs.writeFileSync(path.join(repoDir, "app.js"), "console.log('v1');\n", "utf8");
  fs.writeFileSync(path.join(repoDir, "preexisting.txt"), "clean\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: repoDir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir, stdio: "ignore" });
  // Pre-existing dirty file before task starts must NOT leak into task's scoped diff
  fs.writeFileSync(path.join(repoDir, "preexisting.txt"), "dirty-before-task\n", "utf8");

  try {
    const { manager, logFile } = createTestManager(tmpDir);

    const t1 = await manager.dispatch({
      prompt: "Build feature X\nTOUCH_FILE:app.js=console.log('v2');",
      cwd: repoDir,
      role: "implementer",
      worktree: true,
    });
    const w1 = await manager.waitForTasks({ taskIds: [t1.taskId], mode: "all", timeoutMs: 8000 });
    assert.equal(w1.settled, true);
    assert.equal(w1.tasks[0].status, "completed");
    assert.equal(w1.tasks[0].codexThreadId, "thread-exec-001");
    assert.equal(w1.tasks[0].commandsRunCount, 1);
    assert.ok(w1.tasks[0].gitDelta.allTouchedFiles.includes("app.js"));
    assert.ok(!w1.tasks[0].gitDelta.allTouchedFiles.includes("preexisting.txt"));

    const t2 = await manager.resume({ taskId: t1.taskId, prompt: "Fix test failure" });
    const w2 = await manager.waitForTasks({ taskIds: [t2.taskId], mode: "all", timeoutMs: 8000 });
    assert.equal(w2.tasks[0].status, "completed");
    assert.equal(w2.tasks[0].parentThreadId, "thread-exec-001");

    const t3 = await manager.fork({ taskId: t1.taskId, prompt: "Explore plan B" });
    const w3 = await manager.waitForTasks({ taskIds: [t3.taskId], mode: "all", timeoutMs: 8000 });
    assert.equal(w3.tasks[0].status, "completed");
    assert.equal(w3.tasks[0].codexThreadId, "thread-forked-002");

    const rev = await manager.review({ cwd: repoDir, mode: "structured", prompt: "Check error handling" });
    const wRev = await manager.waitForTasks({ taskIds: [rev.taskId], mode: "all", timeoutMs: 8000 });
    assert.equal(wRev.tasks[0].status, "completed");
    assert.equal(wRev.tasks[0].reviewResult.verdict, "approve");

    const diff = await manager.getTaskDiff(t1.taskId);
    assert.equal(diff.available, true);
    assert.equal(diff.scoped, true);
    assert.match(diff.patch, /console\.log\('v2'\)/);
    assert.ok(!/dirty-before-task/.test(diff.patch));

    // Verify CLI flags: resume & fork must NOT include -C or -s or --approve-for-me
    const invocations = fs
      .readFileSync(logFile, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    const resumeCall = invocations.find((c) => c.args[1] === "resume");
    const forkCall = invocations.find((c) => c.args[1] === "fork");
    const reviewCall = invocations.find((c) => c.args.includes("--output-schema"));
    assert.match(reviewCall.stdinPrompt, /\[Focus Instructions\]\nCheck error handling/);
    assert.ok(resumeCall && !resumeCall.args.includes("-C") && !resumeCall.args.includes("-s"));
    assert.ok(forkCall && !forkCall.args.includes("-C") && !forkCall.args.includes("-s"));
  } finally {
    await new Promise((r) => setTimeout(r, 80));
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 }); } catch {}
  }
});

test("TaskManager cancelTask terminates slow worker cleanly", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-cancel-"));
  try {
    const { manager } = createTestManager(tmpDir);
    const slow = await manager.dispatch({
      prompt: "SLOW_TASK stay busy",
      cwd: tmpDir,
      role: "reviewer",
    });
    await new Promise((r) => setTimeout(r, 250));
    const res = await manager.cancelTask(slow.taskId, "test abort");
    assert.equal(res.cancelled, true);
    assert.equal(res.task.status, "cancelled");
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 }); } catch {}
  }
});

test("mergeLocalNoProxy preserves existing entries and adds loopback bypasses", () => {
  const merged = mergeLocalNoProxy({ NO_PROXY: "internal.corp,127.0.0.1", HTTP_PROXY: "http://127.0.0.1:57921" });
  assert.equal(merged.HTTP_PROXY, "http://127.0.0.1:57921");
  assert.equal(merged.NO_PROXY, "internal.corp,127.0.0.1,localhost,::1");
  assert.equal(merged.no_proxy, merged.NO_PROXY);
});

test("TaskManager dispatch passes -c model_provider when provider is specified", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-prov-"));
  try {
    const { manager, logFile } = createTestManager(tmpDir);
    const t = await manager.dispatch({
      prompt: "Check provider arg",
      cwd: tmpDir,
      role: "reviewer",
      provider: "custom",
    });
    await manager.waitForTasks({ taskIds: [t.taskId], mode: "all", timeoutMs: 5000 });
    const invocations = fs
      .readFileSync(logFile, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    const idx = invocations[0].args.indexOf('model_provider="custom"');
    assert.ok(idx > 0 && invocations[0].args[idx - 1] === "-c");
  } finally {
    await new Promise((r) => setTimeout(r, 80));
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 }); } catch {}
  }
});

test("TaskManager uses store preferredProvider unless overridden explicitly", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-pref-prov-"));
  try {
    const { store, manager, logFile } = createTestManager(tmpDir);
    store.setPreferredProvider("magpie");

    const t1 = await manager.dispatch({ prompt: "Use default preferred", cwd: tmpDir, role: "reviewer" });
    await manager.waitForTasks({ taskIds: [t1.taskId], mode: "all", timeoutMs: 5000 });
    assert.equal(t1.provider, "magpie");

    const t2 = await manager.dispatch({
      prompt: "Override explicitly",
      cwd: tmpDir,
      role: "reviewer",
      provider: "custom",
    });
    await manager.waitForTasks({ taskIds: [t2.taskId], mode: "all", timeoutMs: 5000 });
    assert.equal(t2.provider, "custom");

    const invocations = fs
      .readFileSync(logFile, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    assert.ok(invocations[0].args.includes('model_provider="magpie"'));
    assert.ok(invocations[1].args.includes('model_provider="custom"'));
  } finally {
    await new Promise((r) => setTimeout(r, 80));
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 }); } catch {}
  }
});

test("TaskManager serializes same-repo non-worktree writes via write lock while worktree tasks run concurrently", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-lock-"));
  const repoDir = path.join(tmpDir, "repo");
  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync("git", ["init"], { cwd: repoDir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoDir, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: repoDir, stdio: "ignore" });
  fs.writeFileSync(path.join(repoDir, "base.txt"), "base\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: repoDir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir, stdio: "ignore" });

  try {
    const { manager, logFile } = createTestManager(tmpDir);

    // Unisolated concurrent workspace-write tasks must run sequentially (no interval overlap)
    const [s1, s2] = await Promise.all([
      manager.dispatch({ prompt: "Seq 1\nDELAY_MS:260", cwd: repoDir, role: "implementer", worktree: false }),
      manager.dispatch({ prompt: "Seq 2\nDELAY_MS:260", cwd: repoDir, role: "implementer", worktree: false }),
    ]);
    await manager.waitForTasks({ taskIds: [s1.taskId, s2.taskId], mode: "all", timeoutMs: 10000 });

    const seqCalls = fs
      .readFileSync(logFile, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    assert.equal(seqCalls.length, 2);
    const seqNoOverlap =
      seqCalls[0].finishedAtMs <= seqCalls[1].startedAtMs + 25 ||
      seqCalls[1].finishedAtMs <= seqCalls[0].startedAtMs + 25;
    assert.ok(seqNoOverlap, "Unisolated workspace-write workers must serialize on write lock");

    // Worktree-isolated tasks must run concurrently (intervals overlap)
    const [w1, w2] = await Promise.all([
      manager.dispatch({ prompt: "Wt 1\nDELAY_MS:500", cwd: repoDir, role: "implementer", worktree: true }),
      manager.dispatch({ prompt: "Wt 2\nDELAY_MS:500", cwd: repoDir, role: "implementer", worktree: true }),
    ]);
    await manager.waitForTasks({ taskIds: [w1.taskId, w2.taskId], mode: "all", timeoutMs: 10000 });

    const allCalls = fs
      .readFileSync(logFile, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    const wtCalls = allCalls.slice(2);
    assert.equal(wtCalls.length, 2);
    const wtOverlap =
      wtCalls[0].startedAtMs < wtCalls[1].finishedAtMs &&
      wtCalls[1].startedAtMs < wtCalls[0].finishedAtMs;
    assert.ok(wtOverlap, "Worktree-isolated workers must execute concurrently");
  } finally {
    await new Promise((r) => setTimeout(r, 80));
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 }); } catch {}
  }
});

test("TaskManager resets idle timeout on activity, kills silent stalls, and respects --ephemeral + ask()", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-idle-ask-"));
  try {
    const { store, manager, logFile } = createTestManager(tmpDir);

    // 1. Heartbeat task emits 4 events ~120ms apart (~480ms total) and survives idleTimeoutMs: 360
    const hb = await manager.dispatch({
      prompt: "HEARTBEAT_TASK keep alive",
      cwd: tmpDir,
      role: "reviewer",
      idleTimeoutMs: 360,
    });
    const hbWait = await manager.waitForTasks({ taskIds: [hb.taskId], mode: "all", timeoutMs: 8000 });
    assert.equal(hbWait.tasks[0].status, "completed");

    // 2. Silent SLOW_TASK exceeds idleTimeoutMs: 280 and fails with inactivity message
    const stalled = await manager.dispatch({
      prompt: "SLOW_TASK silent",
      cwd: tmpDir,
      role: "reviewer",
      idleTimeoutMs: 280,
    });
    const stallWait = await manager.waitForTasks({ taskIds: [stalled.taskId], mode: "all", timeoutMs: 8000 });
    assert.equal(stallWait.tasks[0].status, "failed");
    assert.match(stallWait.tasks[0].error, /inactivity/i);

    // 3. --ephemeral flag honored from per-task arg and global store setting
    const ephTask = await manager.dispatch({
      prompt: "Ephemeral one-off",
      cwd: tmpDir,
      role: "reviewer",
      ephemeral: true,
    });
    await manager.waitForTasks({ taskIds: [ephTask.taskId], mode: "all", timeoutMs: 5000 });

    store.updateSettings({ defaultEphemeral: true });
    const askFast = await manager.ask({
      prompt: "Fast sync question",
      cwd: tmpDir,
      syncWaitMs: 5000,
    });
    assert.equal(askFast.settled, true);
    assert.equal(askFast.timedOut, false);
    assert.equal(askFast.task.status, "completed");

    // 4. Slow ask() hands back active taskId when syncWaitMs expires, then settles
    const askSlow = await manager.ask({
      prompt: "Slow async fallback\nDELAY_MS:600",
      cwd: tmpDir,
      syncWaitMs: 120,
    });
    assert.equal(askSlow.settled, false);
    assert.equal(askSlow.timedOut, true);
    assert.ok(askSlow.task.taskId);
    const settledAfter = await manager.waitForTasks({
      taskIds: [askSlow.task.taskId],
      mode: "all",
      timeoutMs: 8000,
    });
    assert.equal(settledAfter.tasks[0].status, "completed");

    const calls = fs
      .readFileSync(logFile, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    const ephCall = calls.find((c) => c.stdinPrompt.includes("Ephemeral one-off"));
    const askCall = calls.find((c) => c.stdinPrompt.includes("Fast sync question"));
    assert.ok(ephCall && ephCall.args.includes("--ephemeral"));
    assert.ok(askCall && askCall.args.includes("--ephemeral"));
  } finally {
    await new Promise((r) => setTimeout(r, 80));
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 }); } catch {}
  }
});

test("TaskManager ask() routes <provider>/<model> to enabled external provider with file snippets & telemetry", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-ext-ask-"));
  const dataDir = path.join(tmpDir, "data");
  const sampleFile = path.join(tmpDir, "auth.js");
  fs.writeFileSync(sampleFile, "export function verifyToken(t) { return Boolean(t); }\n", "utf8");

  let capturedPrompt = "";
  const mockFetch = async () => ({
    ok: true,
    status: 200,
    statusText: "OK",
    json: async () => ({
      model: "deepseek-reasoner",
      choices: [{ message: { content: "Add HMAC signature verification in auth.js." } }],
      usage: { prompt_tokens: 90, prompt_tokens_details: { cached_tokens: 10 }, completion_tokens: 25 },
    }),
  });

  try {
    const store = new TaskStore({ dataDir });
    const telemetry = new TelemetryStore({ dataDir });
    const externalProviders = new ExternalProviderStore({
      dataDir,
      fetchFn: async (_url, init) => {
        const body = JSON.parse(init.body);
        capturedPrompt = body.messages[body.messages.length - 1].content;
        return mockFetch();
      },
    });
    externalProviders.upsert({
      id: "deepseek",
      name: "DeepSeek",
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: "sk-test-123456",
      defaultModel: "deepseek-reasoner",
    });

    const manager = new TaskManager({ store, telemetry, externalProviders });
    const res = await manager.ask({
      prompt: "Audit auth.js for token spoofing",
      cwd: tmpDir,
      model: "deepseek/deepseek-reasoner",
      files: ["auth.js"],
      syncWaitMs: 5000,
    });

    assert.equal(res.settled, true);
    assert.equal(res.task.kind, "external_ask");
    assert.equal(res.task.provider, "deepseek");
    assert.equal(res.task.status, "completed");
    assert.match(res.task.lastMessage, /HMAC signature/);
    assert.match(capturedPrompt, /verifyToken/);

    const tel = telemetry.summarize({ days: 7 });
    assert.equal(tel.totalRuns, 1);
    assert.equal(tel.totalTokens, 115);
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch {}
  }
});

test("TaskManager honors preferredModel/effort, fastModel on ask(), and shared session context + warm thread reuse", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-v07-session-"));
  const dataDir = path.join(tmpDir, "data");
  const wsDir = path.join(tmpDir, "workspace");
  fs.mkdirSync(wsDir, { recursive: true });
  const logFile = path.join(tmpDir, "args.jsonl");

  const store = new TaskStore({ dataDir });
  const sharedSessions = new SharedSessionStore({ dataDir });
  const telemetry = new TelemetryStore({ dataDir });

  const resolver = () => ({
    ok: true,
    executable: process.execPath,
    spawnCommand: process.execPath,
    spawnPrefixArgs: [MOCK_CODEX],
    needsShellFallback: false,
    source: "test-mock",
  });
  const { spawn } = require("node:child_process");
  const spawnFn = (cmd, args, opts) =>
    spawn(cmd, args, {
      ...opts,
      env: { ...process.env, MOCK_CODEX_LOG_ARGS: logFile },
    });

  try {
    store.setModelSettings({
      model: "gpt-5.3-codex",
      fastModel: "gpt-5.3-codex-mini",
      reasoningEffort: "high",
    });

    const manager = new TaskManager({ store, telemetry, sharedSessions, resolver, spawnFn });

    // 1. Dispatch with shared session context (fresh thread) -> injects [Shared Antigravity × Codex Session Context] & -m gpt-5.3-codex
    const t1 = await manager.dispatch({
      prompt: "Analyze token bucket",
      cwd: wsDir,
      role: "reviewer",
      sessionContext: {
        goal: "Protect payment webhooks",
        decisions: ["Use sliding window limiter"],
      },
    });
    const w1 = await manager.waitForTasks({ taskIds: [t1.taskId], mode: "all", timeoutMs: 8000 });
    assert.equal(w1.tasks[0].status, "completed");
    assert.equal(w1.tasks[0].model, "gpt-5.3-codex");
    assert.equal(w1.tasks[0].reasoningEffort, "high");

    // 2. Compatible ask() with quotaSaverMode + autoShareSession -> picks fastModel AND auto-resumes warm thread
    const ask1 = await manager.ask({
      prompt: "Follow-up edge check",
      cwd: wsDir,
      syncWaitMs: 6000,
    });
    assert.equal(ask1.settled, true);
    assert.equal(ask1.task.status, "completed");
    assert.equal(ask1.task.model, "gpt-5.3-codex-mini");
    assert.equal(ask1.task.reusedSession, true);
    assert.equal(ask1.task.parentThreadId, "thread-exec-001");

    const invocations = fs
      .readFileSync(logFile, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    assert.equal(invocations.length, 2);

    // First call passes -m gpt-5.3-codex, reasoning effort, and Shared Session Context header
    assert.ok(invocations[0].args.includes("-m") && invocations[0].args.includes("gpt-5.3-codex"));
    assert.ok(invocations[0].args.includes('model_reasoning_effort="high"'));
    assert.match(invocations[0].stdinPrompt, /\[Shared Antigravity × Codex Session Context\]/);
    assert.match(invocations[0].stdinPrompt, /Protect payment webhooks/);

    // Second call uses `codex exec resume` without `-C` or `-s` and routes to fastModel
    assert.equal(invocations[1].args[1], "resume");
    assert.ok(!invocations[1].args.includes("-C") && !invocations[1].args.includes("-s"));
    assert.ok(invocations[1].args.includes("gpt-5.3-codex-mini"));

    const tel = telemetry.summarize({ days: 7 });
    assert.equal(tel.reusedSessionRuns, 1);
  } finally {
    await new Promise((r) => setTimeout(r, 80));
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch {}
  }
});

test("TaskManager honors autoShareSession opt-out, workspace CWD checks on explicit keys, revised brief injection, dispatch profile/autoApprove options, worktree isolation, and external default safety", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-v071-hardening-"));
  const dataDir = path.join(tmpDir, "data");
  const wsOne = path.join(tmpDir, "repo-one");
  const wsTwo = path.join(tmpDir, "repo-two");
  fs.mkdirSync(wsOne, { recursive: true });
  fs.mkdirSync(wsTwo, { recursive: true });
  const logFile = path.join(tmpDir, "args.jsonl");

  const store = new TaskStore({ dataDir });
  const sharedSessions = new SharedSessionStore({ dataDir });
  const extPayloads = [];
  const externalProviders = new ExternalProviderStore({
    dataDir,
    fetchFn: async (_url, init) => {
      extPayloads.push(JSON.parse(init.body));
      return {
        ok: true,
        status: 200,
        statusText: "OK",
        json: async () => ({
          model: "deepseek-reasoner",
          choices: [{ message: { content: "External mock reply" } }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        }),
      };
    },
  });
  externalProviders.upsert({
    id: "deepseek",
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    apiKey: "sk-test-123456",
    defaultModel: "deepseek-reasoner",
  });

  const resolver = () => ({
    ok: true,
    executable: process.execPath,
    spawnCommand: process.execPath,
    spawnPrefixArgs: [MOCK_CODEX],
    needsShellFallback: false,
    source: "test-mock",
  });
  const { spawn } = require("node:child_process");
  const spawnFn = (cmd, args, opts) =>
    spawn(cmd, args, {
      ...opts,
      env: { ...process.env, MOCK_CODEX_LOG_ARGS: logFile },
    });

  try {
    const manager = new TaskManager({ store, sharedSessions, externalProviders, resolver, spawnFn });

    // 1. Seed session in wsOne, edit brief, clear goal -> authoritative replacement delivered on warm resume
    sharedSessions.upsertBrief("shared-key", { cwd: wsOne, goal: "Goal v1", constraints: ["No deps"] });
    const d1 = await manager.dispatch({ prompt: "Turn 1", cwd: wsOne, role: "reviewer", sessionKey: "shared-key" });
    await manager.waitForTasks({ taskIds: [d1.taskId], mode: "all", timeoutMs: 8000 });

    sharedSessions.upsertBrief("shared-key", { goal: "Goal v2 updated" });
    const d2 = await manager.dispatch({ prompt: "Turn 2 warm resume", cwd: wsOne, role: "reviewer", sessionKey: "shared-key" });
    await manager.waitForTasks({ taskIds: [d2.taskId], mode: "all", timeoutMs: 8000 });
    assert.equal(d2.reusedSession, true);

    sharedSessions.upsertBrief("shared-key", { goal: "", constraints: [] });
    const dCleared = await manager.dispatch({ prompt: "Turn 3 cleared", cwd: wsOne, role: "reviewer", sessionKey: "shared-key" });
    await manager.waitForTasks({ taskIds: [dCleared.taskId], mode: "all", timeoutMs: 8000 });
    assert.equal(dCleared.reusedSession, true);

    // 2. Same explicit sessionKey in a DIFFERENT workspace (wsTwo) must be isolated from wsOne's brief AND thread
    const dOther = await manager.dispatch({ prompt: "Turn in wsTwo", cwd: wsTwo, role: "reviewer", sessionKey: "shared-key" });
    await manager.waitForTasks({ taskIds: [dOther.taskId], mode: "all", timeoutMs: 8000 });
    assert.equal(dOther.reusedSession, false);
    assert.notEqual(dOther.sessionKey, "shared-key");

    // 3. Explicit profile skips warm resume AND is not bound; autoApprove: true starts fresh even after read-only/unapproved thread
    const dProf = await manager.dispatch({ prompt: "Turn with profile", cwd: wsTwo, role: "reviewer", profile: "custom-prof" });
    await manager.waitForTasks({ taskIds: [dProf.taskId], mode: "all", timeoutMs: 8000 });
    assert.equal(dProf.reusedSession, false);

    const dAuto = await manager.dispatch({ prompt: "Turn with autoApprove", cwd: wsTwo, role: "implementer", autoApprove: true });
    await manager.waitForTasks({ taskIds: [dAuto.taskId], mode: "all", timeoutMs: 8000 });
    assert.equal(dAuto.reusedSession, false);

    // 4. Explicit fork must record turn in wsTwo session history while NOT overwriting wsTwo activeThreadId
    const beforeForkThread = sharedSessions.getSession(wsTwo).activeThreadId;
    const beforeForkTurns = sharedSessions.getSession(wsTwo).turnCount;
    const f1 = await manager.fork({ taskId: dOther.taskId, cwd: wsTwo, prompt: "Fork branch", worktree: false });
    await manager.waitForTasks({ taskIds: [f1.taskId], mode: "all", timeoutMs: 8000 });
    assert.equal(sharedSessions.getSession(wsTwo).activeThreadId, beforeForkThread);
    assert.equal(sharedSessions.getSession(wsTwo).turnCount, beforeForkTurns + 1);

    // 5. External preferredModel never breaks CLI dispatch (even when external provider is disabled!)
    externalProviders.setEnabled("deepseek", false);
    store.setModelSettings({ model: "deepseek/deepseek-reasoner" });
    const dExtSafe = await manager.dispatch({ prompt: "CLI fallback check", cwd: wsTwo, role: "reviewer", reuseSession: false });
    await manager.waitForTasks({ taskIds: [dExtSafe.taskId], mode: "all", timeoutMs: 8000 });
    assert.equal(dExtSafe.model, null);
    await assert.rejects(
      () => manager.dispatch({ prompt: "Explicit ext disallowed", cwd: wsTwo, role: "reviewer", model: "deepseek/deepseek-reasoner" }),
      /only supported for codex_ask/i
    );
    externalProviders.setEnabled("deepseek", true);

    // 6. autoShareSession: false prevents stored brief injection AND prevents turnCount mutation on both paths
    sharedSessions.upsertBrief("shared-key", { goal: "Goal v2 updated" });
    store.updateSettings({ autoShareSession: false });
    const prevTurns = sharedSessions.getSession("shared-key").turnCount;
    const dOff = await manager.dispatch({ prompt: "No share CLI", cwd: wsOne, role: "reviewer", sessionKey: "shared-key" });
    await manager.waitForTasks({ taskIds: [dOff.taskId], mode: "all", timeoutMs: 8000 });
    assert.equal(dOff.reusedSession, false);

    const askExtOff = await manager.ask({ prompt: "No share external", cwd: wsOne, model: "deepseek/deepseek-reasoner", sessionKey: "shared-key", syncWaitMs: 5000 });
    assert.equal(askExtOff.settled, true);
    assert.equal(sharedSessions.getSession("shared-key").turnCount, prevTurns);
    assert.ok(!/Goal v2 updated/.test(extPayloads[0].messages[extPayloads[0].messages.length - 1].content));

    const calls = fs.readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.match(calls[1].stdinPrompt, /Goal v2 updated/);
    assert.match(calls[2].stdinPrompt, /Authoritative Replacement/);
    assert.match(calls[2].stdinPrompt, /discard previous goal/);
    const wsTwoCall = calls.find((c) => c.stdinPrompt.includes("Turn in wsTwo"));
    assert.ok(wsTwoCall && !/Goal v2 updated/.test(wsTwoCall.stdinPrompt));
    const profCall = calls.find((c) => c.stdinPrompt.includes("Turn with profile"));
    assert.ok(profCall && profCall.args.includes("-p") && profCall.args.includes("custom-prof"));
    const autoCall = calls.find((c) => c.stdinPrompt.includes("Turn with autoApprove"));
    assert.ok(autoCall && autoCall.args.includes("--approve-for-me"));
    assert.ok(!autoCall.args.includes("-s") && !autoCall.args.includes("--sandbox"));
    const profileCall = calls.find((c) => c.stdinPrompt.includes("Turn with profile"));
    assert.ok(profileCall && profileCall.args.includes("-s"));
    assert.equal(profileCall.args[profileCall.args.indexOf("-s") + 1], "read-only");
    const offCall = calls.find((c) => c.stdinPrompt.includes("No share CLI"));
    assert.ok(offCall && !/Goal v2 updated/.test(offCall.stdinPrompt));
  } finally {
    await new Promise((r) => setTimeout(r, 80));
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 }); } catch {}
  }
});

test("TaskManager keeps workspace-write sandbox when auto approval is disabled", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-sandbox-flags-"));
  try {
    const { manager, logFile } = createTestManager(tmpDir);
    const task = await manager.dispatch({
      prompt: "Workspace write without auto approval",
      cwd: tmpDir,
      role: "implementer",
      autoApprove: false,
      reuseSession: false,
    });
    await manager.waitForTasks({ taskIds: [task.taskId], mode: "all", timeoutMs: 8000 });
    const invocation = fs.readFileSync(logFile, "utf8").trim().split("\n").map((line) => JSON.parse(line))[0];
    assert.ok(invocation.args.includes("-s"));
    assert.equal(invocation.args[invocation.args.indexOf("-s") + 1], "workspace-write");
    assert.ok(!invocation.args.includes("--approve-for-me"));
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 }); } catch {}
  }
});

test("mock Codex rejects incompatible approval and sandbox flags like the real CLI", () => {
  const { spawnSync } = require("node:child_process");
  const result = spawnSync(process.execPath, [MOCK_CODEX, "exec", "-s", "workspace-write", "--approve-for-me", "-"], {
    encoding: "utf8",
    input: "test prompt",
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--sandbox <SANDBOX_MODE>.*cannot be used with '--approve-for-me'/);
});
