"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { TaskStore } = require("../src/store");

test("TaskStore persists tasks atomically, appends events, and reconciles stale running tasks", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-store-"));
  try {
    const store1 = new TaskStore({ dataDir: tmpDir });
    store1.putTask({
      taskId: "t1",
      status: "running",
      pid: 99999999,
      serverPid: 88888888,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    store1.appendEvent("t1", { kind: "thread_started", threadId: "th_1" });

    const store2 = new TaskStore({ dataDir: tmpDir });
    const reconciled = store2.reconcileStaleTasks(process.pid);
    assert.deepEqual(reconciled, ["t1"]);
    assert.equal(store2.getTask("t1").status, "interrupted");
    assert.equal(store2.readEvents("t1").length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("TaskStore clearFinished removes terminal tasks and preserves running ones", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-store-clear-"));
  try {
    const store = new TaskStore({ dataDir: tmpDir });
    store.putTask({ taskId: "run1", status: "running", createdAt: "2026-01-01T00:00:00.000Z" });
    store.putTask({ taskId: "done1", status: "completed", createdAt: "2026-01-01T00:00:01.000Z" });
    const removed = store.clearFinished();
    assert.equal(removed, 1);
    assert.ok(store.getTask("run1"));
    assert.equal(store.getTask("done1"), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("TaskStore clearTasksByProject validates blank input without trimming workspace names", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-store-project-"));
  try {
    const store = new TaskStore({ dataDir: tmpDir });
    const workspace = path.join(tmpDir, "project");
    const spacedWorkspace = `${workspace} `;
    store.putTask({ taskId: "plain", status: "completed", cwd: workspace });
    store.putTask({ taskId: "spaced", status: "completed", cwd: spacedWorkspace });
    store.putTask({ taskId: "running", status: "running", cwd: spacedWorkspace });
    store.putTask({ taskId: "current", status: "completed", cwd: process.cwd() });

    assert.equal(store.clearTasksByProject(" \t "), 0);
    assert.ok(store.getTask("current"));
    assert.equal(store.clearTasksByProject(spacedWorkspace), 1);
    assert.equal(store.getTask("spaced"), null);
    assert.ok(store.getTask("plain"));
    assert.ok(store.getTask("running"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("TaskStore persists preferredProvider and collaborationEnabled independently", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-store-prov-"));
  try {
    const store1 = new TaskStore({ dataDir: tmpDir });
    assert.equal(store1.getSettings().preferredProvider, null);
    assert.equal(store1.getSettings().collaborationEnabled, false);
    assert.equal(store1.getSettings().preferredServiceTier, null);
    assert.equal(store1.setPreferredProvider("magpie").preferredProvider, "magpie");
    assert.equal(store1.setCollaborationEnabled(true).collaborationEnabled, true);
    assert.equal(store1.setPreferredProvider("auto").preferredProvider, null);
    assert.equal(store1.getSettings().collaborationEnabled, true);

    const store2 = new TaskStore({ dataDir: tmpDir });
    assert.equal(store2.getSettings().preferredProvider, null);
    assert.equal(store2.getSettings().collaborationEnabled, true);
    assert.equal(store2.setCollaborationEnabled(false).collaborationEnabled, false);

    const updated = store2.updateSettings({
      defaultEphemeral: true,
      telemetryEnabled: false,
      hideTelemetryContent: true,
      showQuotaBanner: false,
      autoShareSession: false,
      quotaSaverMode: false,
    });
    assert.equal(updated.defaultEphemeral, true);
    assert.equal(updated.telemetryEnabled, false);
    assert.equal(updated.hideTelemetryContent, true);
    assert.equal(updated.showQuotaBanner, false);
    assert.equal(updated.autoShareSession, false);
    assert.equal(updated.quotaSaverMode, false);
    assert.equal(updated.collaborationEnabled, false);

    const modelUpdated = store2.setModelSettings({
      model: "gpt-5.3-codex",
      fastModel: "deepseek/deepseek-reasoner",
      reasoningEffort: "high",
      serviceTier: "fast",
    });
    assert.equal(modelUpdated.preferredModel, "gpt-5.3-codex");
    assert.equal(modelUpdated.fastModel, "deepseek/deepseek-reasoner");
    assert.equal(modelUpdated.preferredReasoningEffort, "high");
    assert.equal(modelUpdated.preferredServiceTier, "priority");

    const store3 = new TaskStore({ dataDir: tmpDir });
    assert.equal(store3.getSettings().defaultEphemeral, true);
    assert.equal(store3.getSettings().telemetryEnabled, false);
    assert.equal(store3.getSettings().hideTelemetryContent, true);
    assert.equal(store3.getSettings().showQuotaBanner, false);
    assert.equal(store3.getSettings().autoShareSession, false);
    assert.equal(store3.getSettings().quotaSaverMode, false);
    assert.equal(store3.getSettings().preferredModel, "gpt-5.3-codex");
    assert.equal(store3.getSettings().fastModel, "deepseek/deepseek-reasoner");
    assert.equal(store3.getSettings().preferredReasoningEffort, "high");
    assert.equal(store3.getSettings().preferredServiceTier, "priority");
    assert.throws(() => store3.updateSettings({ preferredServiceTier: "speedy" }), /Valid tiers/);

    store3.putTask({ taskId: "projA_done", status: "completed", cwd: path.join(tmpDir, "alpha"), createdAt: "2026-01-01T00:00:00Z" });
    store3.putTask({ taskId: "projB_done", status: "completed", cwd: path.join(tmpDir, "beta"), createdAt: "2026-01-01T00:00:01Z" });
    const removedProj = store3.clearTasksByProject(path.join(tmpDir, "alpha"));
    assert.equal(removedProj, 1);
    assert.equal(store3.getTask("projA_done"), null);
    assert.ok(store3.getTask("projB_done"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
