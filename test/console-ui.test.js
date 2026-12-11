"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(__dirname, "../ui/console.js"), "utf8");

function mountConsole() {
  const controls = new Map();
  const tabs = new Map();
  const taskCards = new Map();
  let main;
  let emit;
  let save = async () => null;
  let refreshes = 0;
  const root = {
    set innerHTML(markup) {
      controls.clear();
      tabs.clear();
      taskCards.clear();
      for (const [, id, attrs] of markup.matchAll(/<(?:input|button)\b[^>]*\sid="([^"]+)"([^>]*)>/g)) {
        controls.set(id, { value: attrs.match(/\bvalue="([^"]*)"/)?.[1] ?? "" });
      }
      for (const [, tab] of markup.matchAll(/ data-tab="([^"]+)"/g)) {
        tabs.set(tab, {
          getAttribute: () => tab,
          addEventListener(_type, handler) { this.click = handler; },
        });
      }
      for (const [, taskId] of markup.matchAll(/ data-task-id="([^"]+)"/g)) {
        taskCards.set(taskId, {
          getAttribute: () => taskId,
          addEventListener(_type, handler) { this.click = handler; },
        });
      }
      this.markup = markup;
      main = { scrollTop: 0, scrollLeft: 0 };
    },
    querySelectorAll(selector) {
      if (selector === ".cc-main") return [main];
      if (selector === "[data-tab]") return [...tabs.values()];
      if (selector === "[data-task-id]") return [...taskCards.values()];
      return [];
    },
  };
  const bridge = {
    onEvent: (fn) => { emit = fn; },
    connect() {},
    setSelectedTaskId() {},
    getModels() {},
    getQuota() {},
    manageProviders: (args) => save(args),
    refresh: () => { refreshes += 1; },
  };
  vm.runInNewContext(script, {
    window: { CodexConductorBridge: bridge },
    navigator: { language: "en" },
    document: { getElementById: (id) => id === "app" ? root : controls.get(id) || null },
  });
  return {
    get main() { return main; },
    get markup() { return root.markup; },
    get refreshes() { return refreshes; },
    tab: (name) => tabs.get(name).click(),
    selectTask: (taskId) => taskCards.get(taskId).click(),
    control: (id) => controls.get(id),
    click: (id) => controls.get(id).onclick(),
    input(id, value) {
      controls.get(id).value = value;
      controls.get(id).oninput();
    },
    snapshot: (data) => emit({ type: "snapshot", data }),
    setSave: (fn) => { save = fn; },
  };
}

test("Console keeps per-tab scroll and renders Worker polls with a hidden provider draft", () => {
  const ui = mountConsole();
  ui.tab("providers");
  ui.click("cc-toggle-add-prov");
  ui.input("f-prov-key", "test-key");
  const keyInput = ui.control("f-prov-key");
  ui.main.scrollTop = 160;
  ui.main.scrollLeft = 12;
  ui.snapshot({ tasks: [] });
  assert.equal(ui.control("f-prov-key"), keyInput);

  ui.tab("workers");
  assert.deepEqual(ui.main, { scrollTop: 0, scrollLeft: 0 });
  ui.main.scrollTop = 42;
  ui.main.scrollLeft = 5;
  ui.snapshot({ tasks: [{ taskId: "worker-1", title: "New worker from poll", status: "running" }] });
  assert.match(ui.markup, /New worker from poll/);
  assert.deepEqual(ui.main, { scrollTop: 42, scrollLeft: 5 });

  ui.tab("providers");
  assert.deepEqual(ui.main, { scrollTop: 160, scrollLeft: 12 });
  assert.equal(ui.control("f-prov-key").value, "test-key");
  ui.tab("workers");
  assert.deepEqual(ui.main, { scrollTop: 42, scrollLeft: 5 });
});

test("Console hides the previous worker's diff until the selected worker's snapshot arrives", () => {
  const ui = mountConsole();
  const tasks = ["A", "B", "C"].map((taskId) => ({ taskId, title: `Worker ${taskId}` }));
  const snapshotFor = (task, stat) => ({
    tasks,
    selectedTaskId: task.taskId,
    selectedTask: task,
    selectedDiff: { available: true, stat },
  });
  ui.tab("workers");
  ui.snapshot(snapshotFor(tasks[0], "Worker A diff"));
  assert.match(ui.markup, /Worker A diff/);

  ui.selectTask("B");
  ui.selectTask("C");
  assert.doesNotMatch(ui.markup, /Worker A diff/);
  ui.snapshot(snapshotFor(tasks[2], "Worker C diff"));
  assert.match(ui.markup, /Worker C diff/);
});

test("Console preserves a provider draft on errors and clears it after confirmation or Cancel", async () => {
  const ui = mountConsole();
  ui.tab("providers");
  ui.click("cc-toggle-add-prov");
  ui.input("f-prov-name", "Draft Provider");
  ui.input("f-prov-key", "test-key");

  for (const save of [async () => null, async () => ({ isError: true }), async () => { throw new Error("Timeout"); }]) {
    ui.setSave(save);
    await ui.click("cc-save-prov");
    assert.match(ui.markup, /role="alert"/);
    assert.equal(ui.control("f-prov-key").value, "test-key");
    assert.equal(ui.control("f-prov-name").value, "Draft Provider");
    assert.equal(ui.refreshes, 0);
  }

  ui.setSave(async ({ id, apiKey }) => {
    assert.equal(apiKey, "test-key");
    return { action: "upsert", actionResult: { id } };
  });
  await ui.click("cc-save-prov");
  assert.equal(ui.control("f-prov-key"), undefined);
  assert.equal(ui.refreshes, 1);
  ui.click("cc-toggle-add-prov");
  assert.equal(ui.control("f-prov-key").value, "");
  assert.equal(ui.control("f-prov-name").value, "DeepSeek");

  ui.input("f-prov-key", "cancelled-key");
  ui.input("f-prov-name", "Cancelled Provider");
  ui.click("cc-toggle-add-prov");
  ui.click("cc-toggle-add-prov");
  assert.equal(ui.control("f-prov-key").value, "");
  assert.equal(ui.control("f-prov-name").value, "DeepSeek");
});

test("A provider save response cannot close a draft opened after Cancel", async () => {
  const ui = mountConsole();
  ui.tab("providers");
  ui.click("cc-toggle-add-prov");
  ui.input("f-prov-key", "old-key");
  let confirmSave;
  ui.setSave(() => new Promise((resolve) => { confirmSave = resolve; }));
  const pending = ui.click("cc-save-prov");
  assert.equal(ui.control("f-prov-key").disabled, true);

  ui.click("cc-toggle-add-prov");
  ui.click("cc-toggle-add-prov");
  ui.input("f-prov-key", "new-key");
  confirmSave({ action: "upsert", actionResult: { id: "deepseek" } });
  await pending;
  assert.equal(ui.control("f-prov-key").value, "new-key");
  assert.equal(ui.refreshes, 1);
});
