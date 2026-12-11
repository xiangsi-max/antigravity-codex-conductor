"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(__dirname, "../ui/bridge.js"), "utf8");

function mountBridge() {
  const requests = [];
  const snapshots = [];
  let onMessage;
  let poll;
  const window = {
    parent: { postMessage: (message) => requests.push(message) },
    addEventListener: (_type, listener) => { onMessage = listener; },
  };
  vm.runInNewContext(script, {
    window,
    document: { visibilityState: "visible" },
    setInterval: (fn) => { poll = fn; return 1; },
    clearInterval() {},
    setTimeout() {},
  });
  const bridge = window.CodexConductorBridge;
  bridge.onEvent((evt) => {
    if (evt.type === "snapshot") snapshots.push(evt.data.selectedTaskId);
  });
  const send = (message) => onMessage({ data: { jsonrpc: "2.0", ...message } });
  const snapshotRequests = () => requests.filter((r) => r.params.name === "codex_ui_snapshot");
  return {
    bridge,
    snapshots,
    requestedTasks: () => snapshotRequests().map((r) => r.params.arguments.taskId),
    select(taskId) {
      bridge.setSelectedTaskId(taskId);
      return bridge.refresh();
    },
    poll: () => poll(),
    hostInput: (taskId) => send({ method: "ui/notifications/tool-input", params: { arguments: { taskId } } }),
    hostResult: (taskId) => send({ method: "ui/notifications/tool-result", params: { structuredContent: { selectedTaskId: taskId } } }),
    respond(index, taskId) {
      send({ id: snapshotRequests()[index].id, result: { structuredContent: { selectedTaskId: taskId } } });
    },
  };
}

test("Bridge coalesces rapid A -> B -> C selections and poll ticks into one C refresh", async () => {
  const host = mountBridge();
  host.hostResult("A");
  const pendingA = host.bridge.refresh();
  await host.select("B");
  host.poll();
  await host.select("C");
  host.poll();
  assert.deepEqual(host.requestedTasks(), ["A"]);

  host.respond(0, "A");
  await pendingA;
  assert.deepEqual(host.requestedTasks(), ["A", "C"]);
  assert.deepEqual(host.snapshots, ["A"]);

  host.respond(1, "C");
  await new Promise(setImmediate);
  assert.deepEqual(host.snapshots, ["A", "C"]);
  assert.deepEqual(host.requestedTasks(), ["A", "C"]);
  host.poll();
  assert.deepEqual(host.requestedTasks(), ["A", "C", "C"]);
});

test("Delayed host input and result cannot reset a newer queued task selection", async () => {
  const host = mountBridge();
  host.hostInput("A");
  const pendingA = host.bridge.refresh();
  await host.select("B");
  await host.select("C");

  host.hostInput("A");
  host.hostResult("A");
  host.respond(0, "A");
  await pendingA;
  assert.deepEqual(host.requestedTasks(), ["A", "C"]);
  assert.deepEqual(host.snapshots, []);

  host.respond(1, "C");
  await new Promise(setImmediate);
  assert.deepEqual(host.snapshots, ["C"]);
  host.poll();
  assert.deepEqual(host.requestedTasks(), ["A", "C", "C"]);
});

test("Selection changes alone queue a fresh snapshot while one is pending", async () => {
  const host = mountBridge();
  const pendingA = host.select("A");
  host.bridge.setSelectedTaskId("B");
  host.bridge.setSelectedTaskId("C");

  host.respond(0, "A");
  await pendingA;
  assert.deepEqual(host.requestedTasks(), ["A", "C"]);
  assert.deepEqual(host.snapshots, []);

  host.respond(1, "C");
  await new Promise(setImmediate);
  assert.deepEqual(host.snapshots, ["C"]);
});

test("Host tool results can seed the task selection before the user selects a task", async () => {
  const host = mountBridge();
  host.bridge.setSelectedTaskId("A", { fromSnapshot: true });
  host.hostResult("B");
  const pendingB = host.bridge.refresh();
  assert.deepEqual(host.requestedTasks(), ["B"]);
  assert.deepEqual(host.snapshots, ["B"]);
  host.respond(0, "B");
  await pendingB;
  assert.deepEqual(host.snapshots, ["B", "B"]);
});
