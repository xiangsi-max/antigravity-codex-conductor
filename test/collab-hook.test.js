"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { evaluatePreInvocationHook, readConductorSettings } = require("../hooks/collab-mode-hook");
const { TaskStore } = require("../src/store");

test("PreInvocation hook injects Solo/Collab state on invocationNum=0, debounces, and reacts to toggle", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-hook-"));
  const dataDir = path.join(tmpDir, "data");
  const artifactDir = path.join(tmpDir, "artifacts");

  try {
    const store = new TaskStore({ dataDir });
    assert.equal(store.getSettings().collaborationEnabled, false);

    // 1. First turn with default OFF -> injects Solo Mode
    const offRes = evaluatePreInvocationHook(
      {
        conversationId: "conv-1",
        invocationNum: 0,
        artifactDirectoryPath: artifactDir,
      },
      { pluginDataDir: dataDir }
    );
    assert.equal(offRes.injectSteps.length, 1);
    assert.match(offRes.injectSteps[0].systemMessage.systemMessage, /Collaboration Mode is OFF/);

    // 2. Unchanged second turn -> debounced to {}
    const debounced = evaluatePreInvocationHook(
      {
        conversationId: "conv-1",
        invocationNum: 0,
        artifactDirectoryPath: artifactDir,
      },
      { pluginDataDir: dataDir }
    );
    assert.deepEqual(debounced, {});

    // 3. Flip toggle ON -> next turn immediately injects ON message with provider & MANDATORY WORKFLOW
    store.setPreferredProvider("magpie");
    store.setModelSettings({ model: "gpt-5.3-codex", fastModel: "deepseek/deepseek-reasoner" });
    store.setCollaborationEnabled(true);
    const onRes = evaluatePreInvocationHook(
      {
        conversationId: "conv-1",
        invocationNum: 0,
        artifactDirectoryPath: artifactDir,
      },
      { pluginDataDir: dataDir }
    );
    assert.equal(onRes.injectSteps.length, 1);
    const onMsg = onRes.injectSteps[0].systemMessage.systemMessage;
    assert.match(onMsg, /Collaboration Mode is ON/);
    assert.match(onMsg, /MANDATORY WORKFLOW/);
    assert.match(onMsg, /codex_dispatch/);
    assert.match(onMsg, /codex_review/);
    assert.match(onMsg, /magpie/);
    assert.match(onMsg, /gpt-5\.3-codex/);
    assert.match(onMsg, /fastAsk: deepseek\/deepseek-reasoner/);
    assert.match(onMsg, /sharedSession: ON/);
    assert.match(onMsg, /quotaSaver: ON/);
    assert.match(onMsg, /multi-file changes/);
    assert.match(onMsg, /batch scripts/);
    assert.match(onMsg, /multi-document\/deliverable audits and fixes/);
    assert.match(onMsg, /explicit user re-check requests/);
    assert.match(onMsg, /Do NOT silently complete multi-file\/deliverable work solo/);

    // 3b. Unchanged ON user turn -> emits compact heartbeat retaining ALL mandatory gates
    const onHeartbeat = evaluatePreInvocationHook(
      {
        conversationId: "conv-1",
        invocationNum: 0,
        artifactDirectoryPath: artifactDir,
      },
      { pluginDataDir: dataDir }
    );
    assert.equal(onHeartbeat.injectSteps.length, 1);
    const hbMsg = onHeartbeat.injectSteps[0].systemMessage.systemMessage;
    assert.match(hbMsg, /Collaboration ON/);
    assert.match(hbMsg, /codex_sync_context/);
    assert.match(hbMsg, /codex_dispatch/);
    assert.match(hbMsg, /worktree: true/);
    assert.match(hbMsg, /debugging/);
    assert.match(hbMsg, /codex_review/);
    assert.match(hbMsg, /multi-file\/script\/deliverable edits/);
    assert.match(hbMsg, /explicit re-checks/);
    for (const message of [onMsg, hbMsg]) {
      assert.match(message, /codex_sync_context\/sessionContext/);
      assert.match(message, /edits via codex_dispatch \(worktree: true only for parallel Git edits\)/);
      assert.match(message, /read-only audits via codex_ask/);
      assert.match(message, /Outside Git[^.]*trusted[^.]*cwd[^.]*skipGitRepoCheck: true[^.]*codex_ask[^.]*codex_dispatch[^.]*codex_resume/);
      assert.match(message, /Outside Git[^.]*codex_dispatch \(worktree: false for serial edits\)/);
      assert.match(message, /re-check[^.]*codex_review for tracked text Git diffs \(check reviewCoverage\.complete\)/);
      assert.match(message, /read-only codex_ask with explicit files outside Git/);
      assert.match(message, /codex_ask[^.]*standalone[^.]*unchanged[^.]*untracked[^.]*binary[^.]*truncated deliverables even in Git/);
      assert.match(message, /no codex_\* tool.*state why in 1 line.*Fast-Path.*Codex self-repair/);
      assert.match(message, /never silently skip/i);
    }

    // 3c. First set default model to Auto (consuming the model change), then change ONLY fastModel
    store.setModelSettings({ model: "" });
    evaluatePreInvocationHook(
      { conversationId: "conv-1", invocationNum: 0, artifactDirectoryPath: artifactDir },
      { pluginDataDir: dataDir }
    );
    store.setModelSettings({ fastModel: "o3-mini" });
    const fastOnlyChanged = evaluatePreInvocationHook(
      {
        conversationId: "conv-1",
        invocationNum: 0,
        artifactDirectoryPath: artifactDir,
      },
      { pluginDataDir: dataDir }
    );
    assert.equal(fastOnlyChanged.injectSteps.length, 1);
    assert.match(fastOnlyChanged.injectSteps[0].systemMessage.systemMessage, /MANDATORY WORKFLOW/);
    assert.match(fastOnlyChanged.injectSteps[0].systemMessage.systemMessage, /model: auto, fastAsk: o3-mini/);

    // 4. Intermediate invocationNum > 0 -> always {}
    const midTurn = evaluatePreInvocationHook(
      {
        conversationId: "conv-1",
        invocationNum: 1,
        artifactDirectoryPath: artifactDir,
      },
      { pluginDataDir: dataDir }
    );
    assert.deepEqual(midTurn, {});
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("missing state defaults to OFF, corrupt state warns once per conversation, and valid state recovers", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-hook-state-"));
  const statePath = path.join(tmpDir, "state.json");
  const turn = (conversationId = "conv-1") => evaluatePreInvocationHook(
    { conversationId, invocationNum: 0, artifactDirectoryPath: tmpDir },
    { pluginDataDir: tmpDir }
  );

  try {
    assert.equal(readConductorSettings(statePath).stateReadError, false);
    assert.match(turn().injectSteps[0].systemMessage.systemMessage, /Collaboration Mode is OFF/);

    fs.writeFileSync(statePath, '{"settings":', "utf8");
    assert.equal(readConductorSettings(statePath).stateReadError, true);
    const warning = turn().injectSteps[0].systemMessage.systemMessage;
    assert.match(warning, /Warning: could not read Conductor state\.json.*codex_doctor/);
    assert.doesNotMatch(warning, /Collaboration Mode is OFF/);
    assert.deepEqual(turn(), {});
    assert.equal(turn("conv-2").injectSteps[0].systemMessage.systemMessage, warning);

    fs.writeFileSync(statePath, JSON.stringify({ settings: { collaborationEnabled: true } }), "utf8");
    assert.equal(readConductorSettings(statePath).stateReadError, false);
    assert.match(turn().injectSteps[0].systemMessage.systemMessage, /Collaboration Mode is ON/);
    assert.match(turn().injectSteps[0].systemMessage.systemMessage, /Collaboration ON/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

function assertDefaultOrWarning(dataDir, expectError) {
  const settings = readConductorSettings(path.join(dataDir, "state.json"));
  assert.equal(settings.stateReadError, expectError);
  assert.equal(settings.collaborationEnabled, false);
  const result = evaluatePreInvocationHook({ invocationNum: 0 }, { pluginDataDir: dataDir });
  const message = result.injectSteps[0].systemMessage.systemMessage;
  if (expectError) {
    assert.match(message, /Warning: could not read Conductor state\.json.*codex_doctor/);
    assert.doesNotMatch(message, /Collaboration Mode is (?:OFF|ON)|Collaboration ON/);
  } else {
    assert.match(message, /Collaboration Mode is OFF/);
    assert.doesNotMatch(message, /Warning/);
  }
}

for (const [state, expectError] of [
  [null, true],
  [[], true],
  [1, true],
  [{ settings: null }, true],
  [{ settings: [] }, true],
  [{ settings: { collaborationEnabled: true }, tasks: [] }, true],
  [{ tasks: { t1: "bad" } }, true],
  [{ tasks: { t1: {}, t2: [] } }, true],
  [{ deletedTasks: null }, true],
  [{ settingsFieldVersions: [] }, true],
  [{}, false],
  [{ tasks: { t1: {} }, deletedTasks: {}, settingsFieldVersions: {} }, false],
]) {
  const raw = JSON.stringify(state);
  test(`state.json ${raw} ${expectError ? "warns" : "defaults to OFF"}`, (t) => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-hook-shape-"));
    t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
    fs.writeFileSync(path.join(dataDir, "state.json"), raw, "utf8");
    assertDefaultOrWarning(dataDir, expectError);
  });
}

for (const [thrown, expectError] of [
  [null, true],
  [undefined, true],
  ["boom", true],
  [Object.assign(new Error("EACCES"), { code: "EACCES" }), true],
  [Object.assign(new Error("ENOENT"), { code: "ENOENT" }), false],
]) {
  test(`state.json read throwing ${thrown} ${expectError ? "warns" : "defaults to OFF"}`, (t) => {
    const dataDir = path.join(os.tmpdir(), "cc-hook-mock");
    const readFileSync = fs.readFileSync;
    t.mock.method(fs, "readFileSync", (file, ...args) => {
      if (file === path.join(dataDir, "state.json")) throw thrown;
      return readFileSync(file, ...args);
    });
    assertDefaultOrWarning(dataDir, expectError);
  });
}

test("collab-mode-hook CLI reads stdin JSON and outputs strict JSON", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-hook-cli-"));
  const dataDir = path.join(tmpDir, "data");
  const artifactDir = path.join(tmpDir, "artifacts");
  const hookScript = path.resolve(__dirname, "..", "hooks", "collab-mode-hook.js");

  try {
    const store = new TaskStore({ dataDir });
    store.setCollaborationEnabled(true);

    const run = spawnSync(process.execPath, [hookScript], {
      input: JSON.stringify({
        conversationId: "conv-cli",
        invocationNum: 0,
        artifactDirectoryPath: artifactDir,
      }),
      env: { ...process.env, PLUGIN_DATA: dataDir },
      encoding: "utf8",
      windowsHide: true,
    });
    assert.equal(run.status, 0);
    const out = JSON.parse(run.stdout.trim());
    assert.equal(out.injectSteps.length, 1);
    assert.match(out.injectSteps[0].systemMessage.systemMessage, /Collaboration Mode is ON/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
