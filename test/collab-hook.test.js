"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { evaluatePreInvocationHook } = require("../hooks/collab-mode-hook");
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

    // 3. Flip toggle ON -> next turn immediately injects ON message with provider & v0.7 hints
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
    assert.match(onMsg, /magpie/);
    assert.match(onMsg, /gpt-5\.3-codex/);
    assert.match(onMsg, /sharedSession: ON/);
    assert.match(onMsg, /quotaSaver: ON/);

    // 3b. Changing default model invalidates debounce and immediately re-injects
    store.setModelSettings({ model: "o3" });
    const modelChanged = evaluatePreInvocationHook(
      {
        conversationId: "conv-1",
        invocationNum: 0,
        artifactDirectoryPath: artifactDir,
      },
      { pluginDataDir: dataDir }
    );
    assert.equal(modelChanged.injectSteps.length, 1);
    assert.match(modelChanged.injectSteps[0].systemMessage.systemMessage, /model: o3/);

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
