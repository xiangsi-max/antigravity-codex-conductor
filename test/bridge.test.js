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
  const docEl = {
    dataset: {},
    style: {
      colorScheme: "",
      vars: {},
      setProperty(k, v) { this.vars[k] = v; },
    },
  };
  vm.runInNewContext(script, {
    window,
    document: { visibilityState: "visible", documentElement: docEl },
    setInterval: (fn) => { poll = fn; return 1; },
    clearInterval() {},
    setTimeout() {},
  });
  const bridge = window.CodexConductorBridge;
  bridge.onEvent((evt) => {
    if (evt.type === "snapshot") snapshots.push(evt.data.selectedTaskId);
  });
  const send = (message, source = window.parent) =>
    onMessage({ source, data: { jsonrpc: "2.0", ...message } });
  const snapshotRequests = () => requests.filter((r) => r.params && r.params.name === "codex_ui_snapshot");
  return {
    bridge,
    docEl,
    requests,
    snapshots,
    sendRawEvent: (evt) => onMessage(evt),
    requestedTasks: () => snapshotRequests().map((r) => r.params.arguments.taskId),
    select(taskId) {
      bridge.setSelectedTaskId(taskId);
      return bridge.refresh();
    },
    poll: () => poll(),
    hostInput: (taskId) => send({ method: "ui/notifications/tool-input", params: { arguments: { taskId } } }),
    hostResult: (taskId) => send({ method: "ui/notifications/tool-result", params: { structuredContent: { selectedTaskId: taskId } } }),
    hostContext: (ctx) => send({ method: "ui/notifications/host-context-changed", params: ctx }),
    respond(index, taskId) {
      send({ id: snapshotRequests()[index].id, result: { structuredContent: { selectedTaskId: taskId } } });
    },
    respondId(id, result) {
      send({ id, result });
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

test("Bridge rejects postMessage events whose source is not window.parent, syncs colorScheme, and routes ui/open-link", async () => {
  const host = mountBridge();

  // Spoofed/foreign message source must be ignored
  host.sendRawEvent({
    source: { postMessage() {} },
    data: { jsonrpc: "2.0", method: "ui/notifications/tool-result", params: { structuredContent: { selectedTaskId: "spoofed" } } },
  });
  host.sendRawEvent({
    data: { jsonrpc: "2.0", method: "ui/notifications/tool-result", params: { structuredContent: { selectedTaskId: "missing-source" } } },
  });
  assert.deepEqual(host.snapshots, []);

  // Host theme updates both dataset.theme and style.colorScheme
  host.hostContext({ theme: "dark" });
  assert.equal(host.docEl.dataset.theme, "dark");
  assert.equal(host.docEl.style.colorScheme, "dark");
  host.hostContext({ theme: "light" });
  assert.equal(host.docEl.dataset.theme, "light");
  assert.equal(host.docEl.style.colorScheme, "light");

  // ui/initialize advertises openLinks capability -> openExternalLink sends ui/open-link RPC for https URLs only
  const connectPromise = host.bridge.connect();
  const initReq = host.requests.find((r) => r.method === "ui/initialize");
  assert.ok(initReq);
  host.respondId(initReq.id, {
    hostCapabilities: { openLinks: true },
    hostContext: { theme: "dark" },
  });
  await new Promise(setImmediate);
  const snapReq = host.requests.find((r) => r.method === "tools/call" && r.params.name === "codex_ui_snapshot");
  assert.ok(snapReq);
  host.respondId(snapReq.id, { structuredContent: { selectedTaskId: "t1", stats: { running: 0 } } });
  await connectPromise;
  assert.equal(host.docEl.style.colorScheme, "dark");

  assert.equal(await host.bridge.openExternalLink("javascript:alert(1)"), false);
  const openPromise = host.bridge.openExternalLink("https://github.com/xiangsi-max/antigravity-codex-conductor/releases");
  const openReq = host.requests.find((r) => r.method === "ui/open-link");
  assert.ok(openReq);
  assert.equal(openReq.params.url, "https://github.com/xiangsi-max/antigravity-codex-conductor/releases");
  host.respondId(openReq.id, {});
  assert.equal(await openPromise, true);
});
