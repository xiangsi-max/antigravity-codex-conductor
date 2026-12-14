"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { execFileSync, spawn } = require("node:child_process");

const { TaskStore } = require("../src/store");
const { SharedSessionStore } = require("../src/shared-session");
const { TelemetryStore, evaluateCostComparison } = require("../src/telemetry");
const { TaskManager } = require("../src/task-manager");

const MOCK_CODEX = path.resolve(__dirname, "fixtures", "mock-codex.mjs");
const CONSOLE_SCRIPT = fs.readFileSync(path.resolve(__dirname, "..", "ui", "console.js"), "utf8");

function cleanupDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 12, retryDelay: 80 });
  } catch {}
}

function initGitRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, windowsHide: true });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir, windowsHide: true });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir, windowsHide: true });
  fs.writeFileSync(path.join(dir, "README.md"), "init\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: dir, windowsHide: true });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir, windowsHide: true });
}

function createSessionHarness(tmpDir) {
  const dataDir = path.join(tmpDir, "data");
  const logFile = path.join(tmpDir, "invocations.jsonl");
  const store = new TaskStore({ dataDir, saveDelayMs: 0 });
  store.updateSettings({ autoShareSession: true });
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
  const spawnFn = (cmd, args, opts) =>
    spawn(cmd, args, { ...opts, env: { ...process.env, MOCK_CODEX_LOG_ARGS: logFile } });
  const manager = new TaskManager({ store, sharedSessions, telemetry, resolver, spawnFn });
  const readInvocations = () =>
    fs.existsSync(logFile)
      ? fs.readFileSync(logFile, "utf8").trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
      : [];
  return { store, sharedSessions, telemetry, manager, readInvocations };
}

function renderConsoleSnapshot(snapshotData, lang = "en") {
  let emit;
  const root = {
    markup: "",
    set innerHTML(html) { this.markup = html; },
    querySelectorAll() { return []; },
  };
  vm.runInNewContext(CONSOLE_SCRIPT, {
    window: {
      CodexConductorBridge: {
        onEvent: (fn) => { emit = fn; },
        connect() {},
        setSelectedTaskId() {},
        getModels() {},
        getQuota() {},
        refresh() {},
      },
    },
    navigator: { language: lang },
    document: { getElementById: (id) => (id === "app" ? root : null) },
  });
  emit({ type: "snapshot", data: snapshotData });
  return root.markup;
}

test("R06-A: default implementer and default refactorer start new threads on 2nd run and explain autoApprove/worktree reasons", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-r06a-"));
  const repo1 = path.join(tmpDir, "repo-imp");
  const repo2 = path.join(tmpDir, "repo-ref");
  initGitRepo(repo1);
  initGitRepo(repo2);

  try {
    // 1. Default implementer (autoApprove=true, worktree=false)
    {
      const h = createSessionHarness(path.join(tmpDir, "h1"));
      const t1 = await h.manager.dispatch({ cwd: repo1, role: "implementer", prompt: "imp-1" });
      await h.manager.waitForTasks({ taskIds: [t1.taskId], timeoutMs: 8000 });
      const t2 = await h.manager.dispatch({ cwd: repo1, role: "implementer", prompt: "imp-2" });
      await h.manager.waitForTasks({ taskIds: [t2.taskId], timeoutMs: 8000 });
      const done2 = h.store.getTask(t2.taskId);
      assert.equal(done2.reusedSession, false);
      assert.equal(done2.kind, "exec");
      assert.equal(done2.threadDecision?.reused, false);
      assert.ok(done2.threadDecision?.reasons.includes("auto_approve_enabled"));
      assert.match(done2.threadDecision?.explanation, /autoApprove/i);
    }

    // 2. Default refactorer (autoApprove=true, worktree=true)
    {
      const h = createSessionHarness(path.join(tmpDir, "h2"));
      const t1 = await h.manager.dispatch({ cwd: repo2, role: "refactorer", prompt: "ref-1" });
      await h.manager.waitForTasks({ taskIds: [t1.taskId], timeoutMs: 8000 });
      const t2 = await h.manager.dispatch({ cwd: repo2, role: "refactorer", prompt: "ref-2" });
      await h.manager.waitForTasks({ taskIds: [t2.taskId], timeoutMs: 8000 });
      const done2 = h.store.getTask(t2.taskId);
      assert.equal(done2.reusedSession, false);
      assert.equal(done2.kind, "exec");
      assert.ok(done2.threadDecision?.reasons.includes("worktree_isolation"));
      assert.ok(done2.threadDecision?.reasons.includes("auto_approve_enabled"));
      assert.match(done2.threadDecision?.explanation, /worktree/i);
    }
  } finally {
    cleanupDir(tmpDir);
  }
});

test("R06-B: read-only reviewer and autoApprove=false in-place implementer invoke resume and report success/failure", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-r06b-"));
  const repo1 = path.join(tmpDir, "repo-rev");
  const repo2 = path.join(tmpDir, "repo-imp-noauto");
  initGitRepo(repo1);
  initGitRepo(repo2);

  try {
    // 1. Read-only reviewer -> 2nd run resumes
    {
      const h = createSessionHarness(path.join(tmpDir, "h1"));
      const t1 = await h.manager.dispatch({ cwd: repo1, role: "reviewer", prompt: "rev-1" });
      await h.manager.waitForTasks({ taskIds: [t1.taskId], timeoutMs: 8000 });
      const t2 = await h.manager.dispatch({ cwd: repo1, role: "reviewer", prompt: "rev-2" });
      await h.manager.waitForTasks({ taskIds: [t2.taskId], timeoutMs: 8000 });
      const done2 = h.store.getTask(t2.taskId);
      assert.equal(done2.reusedSession, true);
      assert.equal(done2.kind, "resume");
      assert.equal(done2.threadDecision?.attempted, true);
      assert.equal(done2.threadDecision?.reused, true);
      assert.equal(done2.threadDecision?.resumeSucceeded, true);
      assert.equal(done2.threadDecision?.outcome, "reused");
      const calls = h.readInvocations();
      assert.equal(calls[1].args[1], "resume");

      // Resume failure still reports attempted=true, resumeSucceeded=false, outcome="resume_failed"
      const t3 = await h.manager.dispatch({ cwd: repo1, role: "reviewer", prompt: "FAIL_TASK rev-fail" });
      await h.manager.waitForTasks({ taskIds: [t3.taskId], timeoutMs: 8000 });
      const done3 = h.store.getTask(t3.taskId);
      assert.equal(done3.status, "failed");
      assert.equal(done3.threadDecision?.attempted, true);
      assert.equal(done3.threadDecision?.resumeSucceeded, false);
      assert.equal(done3.threadDecision?.outcome, "resume_failed");
    }

    // 2. In-place implementer with autoApprove=false -> 2nd run resumes
    {
      const h = createSessionHarness(path.join(tmpDir, "h2"));
      const t1 = await h.manager.dispatch({ cwd: repo2, role: "implementer", autoApprove: false, worktree: false, prompt: "noauto-1" });
      await h.manager.waitForTasks({ taskIds: [t1.taskId], timeoutMs: 8000 });
      const t2 = await h.manager.dispatch({ cwd: repo2, role: "implementer", autoApprove: false, worktree: false, prompt: "noauto-2" });
      await h.manager.waitForTasks({ taskIds: [t2.taskId], timeoutMs: 8000 });
      const done2 = h.store.getTask(t2.taskId);
      assert.equal(done2.reusedSession, true);
      assert.equal(done2.kind, "resume");
      assert.equal(done2.threadDecision?.resumeSucceeded, true);
      const calls = h.readInvocations();
      assert.equal(calls[1].args[1], "resume");
    }
  } finally {
    cleanupDir(tmpDir);
  }
});

test("R06-C: switching workspace, provider, sandbox, or reuseSession=false opens a new thread with explicit reasons", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-r06c-"));
  const repoA = path.join(tmpDir, "repo-a");
  const repoB = path.join(tmpDir, "repo-b");
  initGitRepo(repoA);
  initGitRepo(repoB);

  try {
    const h = createSessionHarness(tmpDir);
    // Seed a reusable read-only thread on repoA with explicit sessionKey="shared-slug"
    const t1 = await h.manager.dispatch({
      cwd: repoA,
      sessionKey: "shared-slug",
      role: "reviewer",
      provider: "prov-a",
      prompt: "seed",
    });
    await h.manager.waitForTasks({ taskIds: [t1.taskId], timeoutMs: 8000 });

    // 1. Workspace change (same explicit key, different cwd -> workspace_mismatch, never reuses)
    const tWs = await h.manager.dispatch({
      cwd: repoB,
      sessionKey: "shared-slug",
      role: "reviewer",
      provider: "prov-a",
      prompt: "other-ws",
    });
    await h.manager.waitForTasks({ taskIds: [tWs.taskId], timeoutMs: 8000 });
    assert.equal(h.store.getTask(tWs.taskId).reusedSession, false);
    assert.ok(h.store.getTask(tWs.taskId).threadDecision?.reasons.includes("workspace_mismatch"));

    // 2. Provider change -> provider_mismatch
    const tProv = await h.manager.dispatch({
      cwd: repoA,
      sessionKey: "shared-slug",
      role: "reviewer",
      provider: "prov-b",
      prompt: "other-prov",
    });
    await h.manager.waitForTasks({ taskIds: [tProv.taskId], timeoutMs: 8000 });
    assert.equal(h.store.getTask(tProv.taskId).reusedSession, false);
    assert.ok(h.store.getTask(tProv.taskId).threadDecision?.reasons.includes("provider_mismatch"));

    // 3. Sandbox change -> sandbox_mismatch (switching from read-only to workspace-write autoApprove=false)
    const tSb = await h.manager.dispatch({
      cwd: repoA,
      sessionKey: "shared-slug",
      role: "implementer",
      autoApprove: false,
      worktree: false,
      provider: "prov-a",
      prompt: "other-sandbox",
    });
    await h.manager.waitForTasks({ taskIds: [tSb.taskId], timeoutMs: 8000 });
    assert.equal(h.store.getTask(tSb.taskId).reusedSession, false);
    assert.ok(h.store.getTask(tSb.taskId).threadDecision?.reasons.includes("sandbox_mismatch"));

    // 4. Explicit opt-out reuseSession=false -> reuse_disabled_by_caller
    const tNoReuse = await h.manager.dispatch({
      cwd: repoA,
      sessionKey: "shared-slug",
      role: "reviewer",
      provider: "prov-a",
      reuseSession: false,
      prompt: "opt-out",
    });
    await h.manager.waitForTasks({ taskIds: [tNoReuse.taskId], timeoutMs: 8000 });
    assert.equal(h.store.getTask(tNoReuse.taskId).reusedSession, false);
    assert.ok(h.store.getTask(tNoReuse.taskId).threadDecision?.reasons.includes("reuse_disabled_by_caller"));
  } finally {
    cleanupDir(tmpDir);
  }
});

test("R06-D: telemetry & console separate provider cache ratio (60%), compaction (800 chars / ~200 tok est), unknown usage, and zero input", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-r06d-"));
  const fixedNow = Date.parse("2026-12-13T12:00:00.000Z");

  try {
    // Case 1: Provider reports 1,000 input / 600 cached + 800 chars compacted
    const tel1 = new TelemetryStore({ dataDir: path.join(tmpDir, "d1"), now: () => fixedNow });
    tel1.record({
      taskId: "t1",
      status: "completed",
      role: "reviewer",
      briefShared: true,
      reusedSession: true,
      compactMode: true,
      savedHandoffChars: 800,
      usage: { inputTokens: 1000, cachedInputTokens: 600, outputTokens: 100 },
    });
    const sum1 = tel1.summarize({ days: 7, now: fixedNow });
    assert.equal(sum1.providerUsage.available, true);
    assert.equal(sum1.providerUsage.cacheHitRate, 60);
    assert.equal(sum1.handoffCompression.savedChars, 800);
    assert.equal(sum1.handoffCompression.estimatedTokensAvoided, 200);
    assert.equal(sum1.sessionContinuity.briefSharedRuns, 1);
    assert.equal(sum1.sessionContinuity.reusedThreadRuns, 1);
    // Legacy compatibility fields remain intact
    assert.equal(sum1.cacheHitRate, 60);
    assert.equal(sum1.estimatedTokensSaved, 800);

    // Console UI must show 60%, 800 chars, ~200 tok estimate, and NEVER claim ~800 saved!
    const htmlZh = renderConsoleSnapshot({ telemetry: sum1, tasks: [], stats: { running: 0, total: 1 } }, "zh-CN");
    assert.match(htmlZh, /60%/);
    assert.match(htmlZh, /压缩 800 字符/);
    assert.match(htmlZh, /估算少传约 200 tok/);
    assert.ok(!htmlZh.includes("~800 saved"), "UI must not sum cached tokens + local compaction into ~800 saved");

    const htmlEn = renderConsoleSnapshot({ telemetry: sum1, tasks: [], stats: { running: 0, total: 1 } }, "en");
    assert.match(htmlEn, /60%/);
    assert.match(htmlEn, /800 chars compacted/);
    assert.match(htmlEn, /~200 tok est\. \(local\)/);
    assert.ok(!htmlEn.includes("~800 saved"));

    // Case 2: Missing provider usage -> shows Unknown / 未知, cacheHitRate is null
    const tel2 = new TelemetryStore({ dataDir: path.join(tmpDir, "d2"), now: () => fixedNow });
    tel2.record({ taskId: "t_nousage", status: "completed", role: "reviewer", usage: null });
    const sum2 = tel2.summarize({ days: 7, now: fixedNow });
    assert.equal(sum2.providerUsage.available, false);
    assert.equal(sum2.providerUsage.cacheHitRate, null);
    const htmlMissingZh = renderConsoleSnapshot({ telemetry: sum2, tasks: [], stats: { running: 0, total: 1 } }, "zh-CN");
    assert.match(htmlMissingZh, /未知/);
    const htmlMissingEn = renderConsoleSnapshot({ telemetry: sum2, tasks: [], stats: { running: 0, total: 1 } }, "en");
    assert.match(htmlMissingEn, /Unknown/);

    // Case 3: Zero input tokens -> does NOT compute a percentage ratio (null -> "—")
    const tel3 = new TelemetryStore({ dataDir: path.join(tmpDir, "d3"), now: () => fixedNow });
    tel3.record({ taskId: "t_zero", status: "completed", role: "reviewer", usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 50 } });
    const sum3 = tel3.summarize({ days: 7, now: fixedNow });
    assert.equal(sum3.providerUsage.available, true);
    assert.equal(sum3.providerUsage.cacheHitRate, null);
    const htmlZero = renderConsoleSnapshot({ telemetry: sum3, tasks: [], stats: { running: 0, total: 1 } }, "en");
    assert.match(htmlZero, /class="cc-kpi-value"[^>]*>—</);
  } finally {
    cleanupDir(tmpDir);
  }
});

test("R06-E: evaluateCostComparison includes failed-sample costs across all stages and blocks savings claims on 0 passes or incomplete billing", () => {
  const baseline = {
    repoStartRef: "be6e1a6",
    taskSpec: "Fix R01-R03",
    model: "gpt-6.3-astra",
    reasoningEffort: "high",
    acceptanceCriteria: "26 acceptance cases pass",
    pricingBasis: "Provider official invoice USD/1M tokens 2026-12",
  };

  // 1. Valid controlled comparison including failed samples and all stages
  const ok = evaluateCostComparison({
    baseline,
    direct: [
      { passed: true, billingComplete: true, durationMs: 30000, costs: { worker: 1.2, retry: 0.4 } },
      { passed: false, billingComplete: true, durationMs: 20000, costs: { worker: 0.8 } },
    ],
    conductor: [
      { passed: true, billingComplete: true, durationMs: 25000, costs: { conductor: 0.2, worker: 0.6, review: 0.15, rework: 0.25 } },
      { passed: true, billingComplete: true, durationMs: 18000, costs: { conductor: 0.15, worker: 0.45, review: 0.1 } },
    ],
  });
  assert.equal(ok.reportable, true);
  assert.equal(ok.direct.sampleCount, 2);
  assert.equal(ok.direct.passRate, 50);
  // Direct total cost = 1.6 + 0.8 (failed included!) = 2.4; cost per passed = 2.4 / 1 = 2.4
  assert.equal(ok.direct.totalCost, 2.4);
  assert.equal(ok.direct.costPerPassedTask, 2.4);
  // Conductor total cost = 1.2 + 0.7 = 1.9; cost per passed = 1.9 / 2 = 0.95
  assert.equal(ok.conductor.totalCost, 1.9);
  assert.equal(ok.conductor.costPerPassedTask, 0.95);
  assert.equal(ok.savingsPercent, 60.4);

  // 2. Passed count === 0 -> savingsPercent MUST be null and reportable=false
  const zeroPass = evaluateCostComparison({
    baseline,
    direct: [{ passed: false, billingComplete: true, durationMs: 10000, costs: { worker: 1.0 } }],
    conductor: [{ passed: true, billingComplete: true, durationMs: 10000, costs: { conductor: 0.2, worker: 0.5 } }],
  });
  assert.equal(zeroPass.reportable, false);
  assert.equal(zeroPass.savingsPercent, null);
  assert.ok(zeroPass.blockedReasons.some((r) => /0 passed/i.test(r)));

  // 3. Incomplete billing -> savingsPercent MUST be null and reportable=false
  const incomplete = evaluateCostComparison({
    baseline,
    direct: [{ passed: true, billingComplete: true, durationMs: 10000, costs: { worker: 1.0 } }],
    conductor: [{ passed: true, billingComplete: false, durationMs: 10000, costs: { conductor: 0.2 } }],
  });
  assert.equal(incomplete.reportable, false);
  assert.equal(incomplete.savingsPercent, null);
  assert.ok(incomplete.blockedReasons.some((r) => /billing/i.test(r)));

  // 4. E6: Empty costs {} or unknown-only keys or invalid values MUST block savings claims
  const emptyCosts = evaluateCostComparison({
    baseline,
    direct: [{ passed: true, durationMs: 1000, costs: { worker: 1.0 } }],
    conductor: [{ passed: true, durationMs: 1000, costs: {} }],
  });
  assert.equal(emptyCosts.reportable, false);
  assert.equal(emptyCosts.savingsPercent, null);
  assert.equal(emptyCosts.conductor.billingComplete, false);

  const unknownOnly = evaluateCostComparison({
    baseline,
    direct: [{ passed: true, durationMs: 1000, costs: { worker: 1.0 } }],
    conductor: [{ passed: true, durationMs: 1000, costs: { unknownStage: 0.5 } }],
  });
  assert.equal(unknownOnly.reportable, false);
  assert.equal(unknownOnly.savingsPercent, null);
  assert.equal(unknownOnly.conductor.billingComplete, false);

  const failedMissingCost = evaluateCostComparison({
    baseline,
    direct: [{ passed: true, durationMs: 1000, costs: { worker: 1.0 } }],
    conductor: [
      { passed: true, durationMs: 1000, costs: { worker: 0.2 } },
      { passed: false, durationMs: 1000, costs: {} },
    ],
  });
  assert.equal(failedMissingCost.reportable, false);
  assert.equal(failedMissingCost.savingsPercent, null);
  assert.equal(failedMissingCost.conductor.billingComplete, false);

  // Explicit documented zero cost remains valid
  const explicitZero = evaluateCostComparison({
    baseline,
    direct: [{ passed: true, billingComplete: true, durationMs: 1000, costs: { worker: 1.0 } }],
    conductor: [{ passed: true, billingComplete: true, durationMs: 1000, costs: { worker: 0 } }],
  });
  assert.equal(explicitZero.reportable, true);
  assert.equal(explicitZero.savingsPercent, 100);
});

test("P0-1: implementer(autoApprove=true) does not clobber warm read-only thread, and (sandbox, provider) lanes coexist", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-p01-lanes-"));
  const repo = path.join(tmpDir, "repo");
  initGitRepo(repo);

  try {
    const h = createSessionHarness(tmpDir);

    // 1. First read-only codex_ask seeds the (read-only, default) warm lane
    const ask1 = await h.manager.ask({ cwd: repo, prompt: "THREAD_ID:th-ro-1 ask-1", syncWaitMs: 8000 });
    assert.equal(ask1.settled, true);
    assert.equal(ask1.task.reusedSession, false);
    const ask1ThreadId = ask1.task.codexThreadId;
    assert.equal(ask1ThreadId, "th-ro-1");

    // 2. Default implementer (autoApprove=true, workspace-write) runs fresh and MUST NOT pollute the warm read-only lane
    const impAuto = await h.manager.dispatch({ cwd: repo, role: "implementer", prompt: "THREAD_ID:th-imp-auto imp-auto" });
    await h.manager.waitForTasks({ taskIds: [impAuto.taskId], timeoutMs: 8000 });
    const doneImpAuto = h.store.getTask(impAuto.taskId);
    assert.equal(doneImpAuto.reusedSession, false);
    assert.equal(doneImpAuto.codexThreadId, "th-imp-auto");
    assert.ok(doneImpAuto.threadDecision?.reasons.includes("auto_approve_enabled"));

    // 3. Second codex_ask MUST reuse the warm read-only thread without previous_thread_auto_approve or sandbox_mismatch
    const ask2 = await h.manager.ask({ cwd: repo, prompt: "ask-2", syncWaitMs: 8000 });
    assert.equal(ask2.settled, true);
    assert.equal(ask2.task.reusedSession, true);
    assert.equal(ask2.task.threadDecision?.reused, true);
    assert.equal(ask2.task.threadDecision?.sourceThreadId, "th-ro-1");

    // 4. Separate (workspace-write, default) lane with autoApprove=false coexists without evicting read-only lane
    const ww1 = await h.manager.dispatch({
      cwd: repo,
      role: "implementer",
      autoApprove: false,
      worktree: false,
      prompt: "THREAD_ID:th-ww-1 ww-1",
    });
    await h.manager.waitForTasks({ taskIds: [ww1.taskId], timeoutMs: 8000 });
    const doneWw1 = h.store.getTask(ww1.taskId);
    assert.equal(doneWw1.reusedSession, false);
    assert.ok(doneWw1.threadDecision?.reasons.includes("sandbox_mismatch"));
    const ww1ThreadId = doneWw1.codexThreadId;
    assert.equal(ww1ThreadId, "th-ww-1");

    // Read-only ask STILL reuses th-ro-1, and workspace-write reuses th-ww-1!
    const ask3 = await h.manager.ask({ cwd: repo, prompt: "ask-3", syncWaitMs: 8000 });
    assert.equal(ask3.task.reusedSession, true);
    assert.equal(ask3.task.threadDecision?.sourceThreadId, "th-ro-1");

    const ww2 = await h.manager.dispatch({
      cwd: repo,
      role: "implementer",
      autoApprove: false,
      worktree: false,
      prompt: "ww-2",
    });
    await h.manager.waitForTasks({ taskIds: [ww2.taskId], timeoutMs: 8000 });
    const doneWw2 = h.store.getTask(ww2.taskId);
    assert.equal(doneWw2.reusedSession, true);
    assert.equal(doneWw2.threadDecision?.sourceThreadId, "th-ww-1");
  } finally {
    cleanupDir(tmpDir);
  }
});
