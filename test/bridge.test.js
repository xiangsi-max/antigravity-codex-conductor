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
    hostInput: (taskId, diffSource) => send({ method: "ui/notifications/tool-input", params: { arguments: { taskId, diffSource } } }),
    hostResult: (taskId, data = {}) => send({ method: "ui/notifications/tool-result", params: { structuredContent: { selectedTaskId: taskId, ...data } } }),
    hostContext: (ctx) => send({ method: "ui/notifications/host-context-changed", params: ctx }),
    respond(index, taskId) {
      send({ id: snapshotRequests()[index].id, result: { structuredContent: { selectedTaskId: taskId } } });
    },
    respondId(id, result) {
      send({ id, result });
    },
  };
}

test("Bridge preserves the requested diff after a mutation and respects later local changes", async () => {
  const host = mountBridge();
  host.hostInput("A", "snapshot");
  host.hostResult("A", { selectedDiff: { source: "snapshot" }, settings: {}, health: { store: { settingsVersion: 3 } } });
  const pending = host.bridge.updateSettings({ quotaSaverMode: true });
  const patch = host.requests.at(-1);
  assert.equal(patch.params.arguments.expectedSettingsVersion, 3);
  host.respondId(patch.id, { structuredContent: { selectedTaskId: "B", selectedDiff: { source: "live" } } });
  await pending;
  assert.deepEqual(host.snapshots, ["A"]);
  assert.equal(host.requests.at(-1).params.arguments.diffSource, "snapshot");
  host.bridge.setDiffSource("live");
  host.hostResult("A", { selectedDiff: { source: "snapshot" } });
  host.respond(0, "A");
  await new Promise(setImmediate);
  assert.equal(host.requests.at(-1).params.arguments.diffSource, undefined);
  host.respond(1, "A");
  await new Promise(setImmediate);
  assert.deepEqual(host.snapshots, ["A", "A"]);
});

test("Quick settings use the displayed revision and a late reply cannot restore an older revision", async () => {
  const host = mountBridge();
  const snapshot = (settingsVersion) => ({ selectedTaskId: "A", settings: {}, health: { store: { settingsVersion } } });
  host.hostResult("A", snapshot(0));
  const actions = [host.bridge.setModel({ model: "old" }), host.bridge.setProvider("auto"), host.bridge.setCollabMode(true)];
  const requests = host.requests.slice();
  assert.deepEqual(requests.map((r) => r.params.arguments.expectedSettingsVersion), [0, 0, 0]);
  host.respondId(requests[2].id, { structuredContent: snapshot(3) });
  await actions[2];
  host.respondId(requests[1].id, { structuredContent: snapshot(2) });
  host.respondId(requests[0].id, { structuredContent: snapshot(1) });
  await Promise.all(actions);
  assert.deepEqual(host.snapshots, ["A", "A"]);
  const next = host.bridge.setModel({ model: "new" });
  const req = host.requests.at(-1);
  assert.equal(req.params.arguments.expectedSettingsVersion, 3);
  host.respondId(req.id, { structuredContent: snapshot(4) });
  await next;
});

test("Bridge queues actions at capacity, keeps error envelopes and never publishes them as snapshots", async () => {
  const host = mountBridge();
  const events = [];
  host.bridge.onEvent((evt) => events.push(evt));
  host.hostResult("A");
  const polls = Array.from({ length: 4 }, () => host.bridge.getModels());
  const action = host.bridge.cancelTask("A");
  assert.equal(host.requests.length, 4);
  for (const req of host.requests) host.respondId(req.id, { structuredContent: { models: [] } });
  await Promise.all(polls);
  const cancel = host.requests.at(-1);
  assert.equal(cancel.params.name, "codex_ui_cancel_task");
  const failure = { isError: true, content: [{ text: "Use the owner" }], structuredContent: { code: "OWNER" } };
  host.respondId(cancel.id, failure);
  assert.equal(await action, failure);
  assert.deepEqual(host.snapshots, ["A"]);
  assert.equal(events.at(-1).message, "Use the owner");
  const refresh = host.bridge.refresh();
  host.respondId(host.requests.at(-1).id, failure);
  await refresh;
  assert.deepEqual(host.snapshots, ["A"]);
});

test("Bridge ignores model, quota and thread replies from an earlier provider", async () => {
  const host = mountBridge();
  const events = [];
  host.bridge.onEvent((evt) => events.push(evt.type));
  host.hostResult("A", { settings: { preferredProvider: "one" } });
  const pending = [host.bridge.getModels(), host.bridge.getQuota(), host.bridge.manageThreads()];
  host.hostResult("A", { settings: { preferredProvider: "two" } });
  for (const req of host.requests) host.respondId(req.id, { structuredContent: { quota: {}, models: [], threads: [] } });
  await Promise.all(pending);
  assert.deepEqual(events, ["snapshot", "snapshot"]);
});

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

test("toFileUri emits RFC 8089 UNC URIs while preserving Windows drive and POSIX encoding", async () => {
  const host = mountBridge();
  const cases = [
    ["\\\\server\\share\\dir #1\\file.md", "C:\\other", "file://server/share/dir%20%231/file.md"],
    ["//server/share/dir #1/file.md", "/other", "file://server/share/dir%20%231/file.md"],
    ["dir #1\\file.md", "\\\\server\\share", "file://server/share/dir%20%231/file.md"],
    ["C:\\foo#1\\bar.md", "\\\\server\\share", "file:///C:/foo%231/bar.md"],
    ["/tmp/a#1.md", "C:\\other", "file:///tmp/a%231.md"],
  ];
  for (const [filePath, cwd, expectedUri] of cases) {
    const pending = host.bridge.openFileInAntigravity(filePath, cwd);
    const rpc = host.requests.at(-1);
    assert.equal(rpc.method, "com.google.antigravity/toggle-aux-pane");
    assert.equal(rpc.params.tabType, "fileView");
    assert.equal(rpc.params.uri, expectedUri);
    host.respondId(rpc.id, {});
    assert.equal(await pending, true);
  }
});

test("openFileInAntigravity reports explicit false and error responses as failure", async () => {
  const host = mountBridge();
  const cases = [
    [false, false],
    [{ error: "denied" }, false],
    [{ isError: true }, false],
    [{}, true],
  ];
  for (const [result, expected] of cases) {
    const pending = host.bridge.openFileInAntigravity("/tmp/a.md");
    const rpc = host.requests.at(-1);
    host.respondId(rpc.id, result);
    assert.equal(await pending, expected);
  }
});
