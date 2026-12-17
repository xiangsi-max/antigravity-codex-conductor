"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(__dirname, "../ui/console.js"), "utf8");

function mountConsole({ clipboardAvailable = true, enableDshBridge = false, locale = "en" } = {}) {
  const controls = new Map();
  const tabs = new Map();
  const taskCards = new Map();
  const dataControls = new Map();
  let main, sidebar, activeElement;
  let emit;
  let save = async () => null;
  let setModelCalls = [];
  let setModelHandler = (patch) => { setModelCalls.push(patch); return Promise.resolve(null); };
  let updateSettingsCalls = [];
  let updateSettingsHandler = (patch) => { updateSettingsCalls.push({ ...patch }); return Promise.resolve(null); };
  let checkUpdatesCalls = [];
  let checkUpdatesHandler = (force) => { checkUpdatesCalls.push(Boolean(force)); return Promise.resolve(null); };
  let dshSetupCalls = [];
  let dshSetupHandler = (args) => { dshSetupCalls.push({ ...args }); return Promise.resolve(null); };
  let getModelsCalls = [];
  let reworkHandler = async () => null;
  let refreshes = 0;
  let clipboardText = "";
  let focusCalls = [];
  let renderCount = 0;
  const root = {
    set innerHTML(markup) {
      renderCount += 1;
      controls.clear();
      tabs.clear();
      taskCards.clear();
      dataControls.clear();
      for (const [, tag, id, attrs, inner] of markup.matchAll(/<(input|button|select|textarea)\b[^>]*\sid="([^"]+)"([^>]*)>(?:([\s\S]*?)<\/\1>)?/g)) {
        let value = attrs.match(/\bvalue="([^"]*)"/)?.[1] ?? "";
        if (tag === "textarea" && inner !== undefined) {
          value = inner.replace(/&quot;/g, '"').replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&");
        } else if (tag === "select" && inner !== undefined) {
          const selOpt = inner.match(/<option\b[^>]*\bvalue="([^"]*)"[^>]*\bselected\b/);
          value = selOpt ? selOpt[1] : "";
        }
        const control = {
          id,
          matches: () => true,
          closest: () => null,
          value,
          focus() { activeElement = control; focusCalls.push(`focus:${id}`); },
          select() { focusCalls.push(`select:${id}`); },
          setSelectionRange() {},
          checked: /\bchecked\b/.test(attrs),
          disabled: /\bdisabled\b/.test(attrs),
        };
        controls.set(id, control);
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
      for (const [, attrs] of markup.matchAll(/<button\b([^>]*)>/g)) {
        const attributes = new Map([...attrs.matchAll(/(data-[a-z-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
        const node = {
          getAttribute: (name) => attributes.get(name) ?? null,
          addEventListener(_type, handler) { this.click = handler; },
        };
        for (const attribute of [
          "data-set-default-model", "data-edit-ext", "data-toggle-ext-cli",
          "data-status-filter", "data-export-session-md", "data-save-session-md",
          "data-retry-no-events",
        ]) {
          if (!attributes.has(attribute)) continue;
          if (!dataControls.has(attribute)) dataControls.set(attribute, new Map());
          dataControls.get(attribute).set(attributes.get(attribute), node);
        }
      }
      this.markup = markup;
      sidebar = { scrollTop: 0, scrollLeft: 0 };
      main = { scrollTop: 0, scrollLeft: 0 };
    },
    contains: el => controls.get(el.id) === el,
    querySelectorAll(selector) {
      if (selector === ".cc-sidebar") return [sidebar];
      if (selector === ".cc-main") return [main];
      if (selector === "[data-tab]") return [...tabs.values()];
      if (selector === "[data-task-id]") return [...taskCards.values()];
      const attribute = selector.match(/^\[(data-[a-z-]+)\]$/)?.[1];
      if (attribute && dataControls.has(attribute)) return [...dataControls.get(attribute).values()];
      return [];
    },
  };
  const bridge = {
    onEvent: (fn) => { emit = fn; },
    connect() {},
    setSelectedTaskId() {},
    getModels: (force) => { getModelsCalls.push(Boolean(force)); },
    getQuota() {},
    setModel: (patch) => setModelHandler(patch),
    updateSettings: (patch) => updateSettingsHandler(patch),
    checkUpdates: (force) => checkUpdatesHandler(force),
    reworkTask: (args) => reworkHandler(args),
    manageProviders: (args) => save(args),
    manageThreads: () => {},
    ...(enableDshBridge ? { dshSetup: (args) => dshSetupHandler(args) } : {}),
    refresh: () => { refreshes += 1; },
  };
  vm.runInNewContext(script, {
    window: { CodexConductorBridge: bridge },
    navigator: { language: locale, ...(clipboardAvailable ? { clipboard: { writeText: async (value) => { clipboardText = value; } } } : {}) },
    document: { get activeElement() { return activeElement; }, getElementById: (id) => id === "app" ? root : controls.get(id) || null },
  });
  return {
    bridge,
    focus(id) { activeElement = controls.get(id); },
    get sidebar() { return sidebar; },
    get main() { return main; },
    get markup() { return root.markup; },
    get activeElement() { return activeElement; },
    get focusCalls() { return focusCalls; },
    clearFocusCalls() { focusCalls = []; },
    get renders() { return renderCount; },
    get refreshes() { return refreshes; },
    get setModelCalls() { return setModelCalls; },
    get updateSettingsCalls() { return updateSettingsCalls; },
    get checkUpdatesCalls() { return checkUpdatesCalls; },
    get dshSetupCalls() { return dshSetupCalls; },
    get getModelsCalls() { return getModelsCalls; },
    get clipboardText() { return clipboardText; },
    tab: (name) => tabs.get(name).click(),
    selectTask: (taskId) => taskCards.get(taskId).click(),
    control: (id) => controls.get(id),
    click: (id) => controls.get(id).onclick(),
    clickData: (attribute, value) => dataControls.get(attribute).get(value).click(),
    check(id, checked) {
      controls.get(id).checked = checked;
      return controls.get(id).onchange();
    },
    input(id, value) {
      controls.get(id).value = value;
      controls.get(id).oninput();
    },
    change(id, value) {
      controls.get(id).value = value;
      return controls.get(id).onchange();
    },
    snapshot: (data) => emit({ type: "snapshot", data }),
    models: (data) => emit({ type: "models", data }),
    setSave: (fn) => { save = fn; },
    setRework: (fn) => { reworkHandler = fn; },
    setModelHandler: (fn) => { setModelHandler = (patch) => { setModelCalls.push(patch); return fn(patch); }; },
    setUpdateSettingsHandler: (fn) => { updateSettingsHandler = (patch) => { updateSettingsCalls.push({ ...patch }); return fn(patch); }; },
    setCheckUpdatesHandler: (fn) => { checkUpdatesHandler = (force) => { checkUpdatesCalls.push(Boolean(force)); return fn(force); }; },
    setDshSetupHandler: (fn) => { dshSetupHandler = (args) => { dshSetupCalls.push({ ...args }); return fn(args); }; },
    dshEvent: (data) => emit({ type: "dsh", data }),
  };
}

test("Console warns about unlisted models and clears just the affected settings at the displayed revision", () => {
  const ui = mountConsole({ locale: "zh-CN" });
  const settings = { preferredModel: "good", fastModel: "old/fast", preferredServiceTier: "priority" };
  const health = { unlistedModels: { fastModel: "old/fast" }, store: { settingsVersion: 7 } };
  ui.snapshot({ tasks: [], settings, health });
  assert.match(ui.markup, /当前 Codex 模型列表中没有 old\/fast/);
  assert.equal(ui.updateSettingsCalls.length, 0);
  ui.click("cc-reset-unlisted");
  assert.deepEqual(ui.updateSettingsCalls, [{ fastModel: "", expectedSettingsVersion: 7 }]);
  ui.snapshot({ tasks: [], settings: { ...settings, fastModel: "new" }, health });
  assert.equal(ui.control("cc-reset-unlisted"), undefined);
});

test("Console keeps the original brief revision and draft after a conflicting edit", async () => {
  const ui = mountConsole();
  const session = { key: "demo", goal: "start", briefRevision: 2 };
  ui.snapshot({ tasks: [], sessions: [session] });
  ui.click("cc-edit-session");
  ui.input("f-sess-goal", "my local draft");
  ui.snapshot({ tasks: [], sessions: [{ ...session, goal: "peer", briefRevision: 3 }] });
  let sent;
  ui.bridge.manageSession = async (args) => {
    sent = args;
    return { isError: true, content: [{ text: "Conflict <demo>" }] };
  };
  await ui.click("cc-save-session");
  assert.equal(sent.expectedBriefRevision, 2);
  assert.equal(sent.goal, "my local draft");
  assert.match(ui.markup, /Conflict &lt;demo&gt;/);
  assert.equal(ui.control("f-sess-goal").value, "my local draft");
  ui.click("cc-dismiss-error");
  assert.doesNotMatch(ui.markup, /Conflict/);
  ui.click("cc-cancel-session");
  ui.click("cc-edit-session");
  assert.equal(ui.control("f-sess-goal").value, "peer");
});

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

test("Console displays dismissible update banner and model-aware speed tier selector", async () => {
  const ui = mountConsole();
  ui.models({
    ok: true,
    models: [
      { id: "o3", source: "codex", serviceTiers: [] },
      { id: "gpt-5.3-codex", source: "codex", serviceTiers: [{ id: "priority", name: "Fast" }, { id: "ultrafast", name: "Ultrafast" }] },
    ],
  });
  ui.snapshot({
    version: "1.2.3",
    updateCheck: {
      currentVersion: "1.2.3",
      latestVersion: "1.3.0",
      updateAvailable: true,
      releaseUrl: "https://github.com/xiangsi-max/antigravity-codex-conductor/releases/tag/v1.3.0",
    },
    settings: { preferredModel: "o3", preferredServiceTier: "ultrafast" },
    tasks: [],
  });
  assert.match(ui.markup, /v1\.3\.0/);
  assert.match(ui.markup, /unsupported/);

  ui.click("cc-dismiss-update");
  assert.doesNotMatch(ui.markup, /cc-update-bar/);
  ui.snapshot({
    version: "1.2.3",
    updateCheck: { currentVersion: "1.2.3", latestVersion: "1.3.0", updateAvailable: true, releaseUrl: "https://github.com/xiangsi-max/antigravity-codex-conductor/releases/tag/v1.3.0" },
    settings: { preferredModel: "gpt-5.3-codex", preferredServiceTier: "priority" },
    tasks: [],
  });
  assert.doesNotMatch(ui.markup, /cc-update-bar/);

  ui.change("cc-tier-select", "ultrafast");
  assert.deepEqual({ ...ui.setModelCalls.at(-1) }, { serviceTier: "ultrafast" });

  // Non-persistable discovered tiers (e.g. "turbo") are filtered from saved picker; Auto model falls back to isDefault model; save errors surface cleanly
  ui.models({
    ok: true,
    models: [
      { id: "default-m", isDefault: true, source: "codex", serviceTiers: [{ id: "priority", name: "Fast" }, { id: "turbo", name: "Turbo" }] },
    ],
  });
  ui.snapshot({ version: "1.2.3", settings: { preferredModel: "", preferredServiceTier: "" }, tasks: [] });
  assert.match(ui.markup, /<option value="priority"/);
  assert.doesNotMatch(ui.markup, /<option value="turbo"/);
  ui.setModelHandler(async () => ({ isError: true, content: [{ type: "text", text: "Error: Invalid service tier" }] }));
  await ui.change("cc-tier-select", "priority");
  assert.match(ui.markup, /Invalid service tier/);
});

test("Console rework drawer prefills review findings, targets completed worker, survives polls, and submits", async () => {
  const ui = mountConsole();
  const implTask = {
    taskId: "t_impl",
    title: "Implement parser",
    role: "implementer",
    status: "completed",
    cwd: "D:\\repo",
    codexThreadId: "th_impl_1",
    serviceTier: "standard",
    serviceTierDegraded: true,
    serviceTierWarning: "Default tier degraded to standard.",
    reworkHistory: [{ round: 1, taskId: "t_rw_old", status: "completed", feedback: "First pass" }],
  };
  const reviewTask = {
    taskId: "t_rev",
    title: "Structured Review",
    role: "reviewer",
    kind: "review",
    status: "completed",
    cwd: "D:\\repo",
    codexThreadId: "th_rev_1",
    reviewResult: {
      verdict: "request_changes",
      riskLevel: "medium",
      summary: "Handle empty inputs.",
      findings: [{ severity: "high", file: "src/parser.js", line: 42, title: "Null crash", detail: "Throws on null", suggestion: "Add guard" }],
    },
  };
  ui.tab("workers");
  ui.snapshot({
    tasks: [reviewTask, implTask],
    selectedTaskId: "t_rev",
    selectedTask: reviewTask,
  });

  ui.click("cc-rework-from-review");
  assert.equal(ui.control("f-rework-target").value, "t_impl");
  assert.match(ui.control("f-rework-feedback").value, /Null crash/);

  // Poll snapshot while drawer is open must NOT overwrite edited feedback
  ui.input("f-rework-feedback", "Fix Null crash and add unit test");
  ui.snapshot({ tasks: [reviewTask, implTask], selectedTaskId: "t_rev", selectedTask: reviewTask });
  assert.equal(ui.control("f-rework-feedback").value, "Fix Null crash and add unit test");

  // Error keeps drawer open with alert
  ui.setRework(async () => ({ isError: true, content: [{ type: "text", text: "Error: Collab OFF" }] }));
  await ui.click("cc-submit-rework");
  assert.match(ui.markup, /Collab OFF/);
  assert.equal(ui.control("f-rework-feedback").value, "Fix Null crash and add unit test");

  // Success sends edited feedback with findings:[] + reviewTaskId and closes drawer
  let received = null;
  ui.setRework(async (args) => {
    received = args;
    return { selectedTaskId: "t_rw_2", tasks: [reviewTask, implTask] };
  });
  await ui.click("cc-submit-rework");
  assert.deepEqual({ ...received, findings: Array.from(received.findings) }, {
    taskId: "t_impl",
    feedback: "Fix Null crash and add unit test",
    findings: [],
    reviewTaskId: "t_rev",
    serviceTier: undefined,
  });
  assert.equal(ui.control("f-rework-feedback"), undefined);

  // Degraded warning and rework history render on implTask
  ui.snapshot({ tasks: [implTask], selectedTaskId: "t_impl", selectedTask: implTask });
  assert.match(ui.markup, /Default tier degraded to standard/);
  assert.match(ui.markup, /Rework History/);

  // Review in a different workspace must NOT auto-select an implementation task from another repo
  const otherRepoReview = {
    taskId: "t_rev_other",
    title: "Other Repo Review",
    role: "reviewer",
    kind: "review",
    status: "completed",
    cwd: "D:\\repo-other",
    codexThreadId: "th_rev_other",
    reviewResult: { verdict: "request_changes", riskLevel: "low", summary: "Fix typo", findings: [] },
  };
  ui.snapshot({
    tasks: [otherRepoReview, implTask],
    selectedTaskId: "t_rev_other",
    selectedTask: otherRepoReview,
  });
  ui.selectTask("t_rev_other");
  ui.snapshot({
    tasks: [otherRepoReview, implTask],
    selectedTaskId: "t_rev_other",
    selectedTask: otherRepoReview,
  });
  ui.click("cc-rework-from-review");
  assert.equal(ui.control("f-rework-target").value, "");
  let submitted = false;
  ui.setRework(async () => { submitted = true; return null; });
  await ui.click("cc-submit-rework");
  assert.equal(submitted, false);
  assert.match(ui.markup, /role="alert"/);

  // Ephemeral and read-only ask tasks are excluded from auto-selection, and late rework responses cannot clobber a newer draft
  ui.click("cc-cancel-rework");
  const askTask = { taskId: "t_ask", title: "Read-only Ask", role: "second_opinion", sandbox: "read-only", status: "completed", cwd: "D:\\repo", codexThreadId: "th_ask" };
  const ephTask = { taskId: "t_eph", title: "Ephemeral Impl", role: "implementer", sandbox: "workspace-write", ephemeral: true, status: "completed", cwd: "D:\\repo", codexThreadId: "th_eph" };
  ui.snapshot({ tasks: [reviewTask, askTask, ephTask], selectedTaskId: "t_rev", selectedTask: reviewTask });
  ui.selectTask("t_rev");
  ui.snapshot({ tasks: [reviewTask, askTask, ephTask], selectedTaskId: "t_rev", selectedTask: reviewTask });
  ui.click("cc-rework-from-review");
  assert.equal(ui.control("f-rework-target").value, "");
  assert.doesNotMatch(ui.markup, /<option value="t_eph"/);

  // Late response from cancelled draft cannot close a newly opened draft
  ui.click("cc-cancel-rework");
  ui.snapshot({ tasks: [reviewTask, implTask], selectedTaskId: "t_rev", selectedTask: reviewTask });
  ui.click("cc-rework-from-review");
  let resolveLate;
  ui.setRework(() => new Promise((resolve) => { resolveLate = resolve; }));
  const pendingRw = ui.click("cc-submit-rework");
  ui.click("cc-cancel-rework");
  ui.click("cc-rework-from-review");
  ui.input("f-rework-feedback", "Newer draft feedback");
  resolveLate({ selectedTaskId: "t_old_rw", tasks: [reviewTask, implTask] });
  await pendingRw;
  assert.equal(ui.control("f-rework-feedback").value, "Newer draft feedback");

  // Switching provider invalidates cached models and triggers refresh
  ui.click("cc-cancel-rework");
  const beforeModelsCalls = ui.getModelsCalls.length;
  ui.snapshot({ settings: { preferredProvider: "prov-a" }, models: { models: [{ id: "m1", serviceTiers: [] }] }, tasks: [] });
  ui.snapshot({ settings: { preferredProvider: "prov-b" }, models: null, tasks: [] });
  assert.equal(ui.getModelsCalls.at(-1), true);
  assert.ok(ui.getModelsCalls.length > beforeModelsCalls);

  // Review target auto-selection uses effective worktreePath || cwd and excludes unresolved worktree workers
  const wtImpl = {
    taskId: "t_wt_impl",
    title: "Worktree Impl",
    role: "implementer",
    sandbox: "workspace-write",
    status: "completed",
    cwd: "D:\\repo",
    worktree: true,
    worktreePath: "D:\\repo-wt-1",
    codexThreadId: "th_wt_1",
  };
  const unresolvedWtImpl = {
    taskId: "t_wt_unresolved",
    title: "Unresolved Worktree Impl",
    role: "implementer",
    sandbox: "workspace-write",
    status: "completed",
    cwd: "D:\\repo",
    worktree: true,
    worktreePath: null,
    codexThreadId: "th_wt_u",
  };
  const wtReview = {
    taskId: "t_wt_rev",
    title: "Worktree Review",
    role: "reviewer",
    kind: "review",
    status: "completed",
    cwd: "D:\\repo-wt-1",
    codexThreadId: "th_wt_rev",
    reviewResult: { verdict: "request_changes", riskLevel: "low", summary: "Fix wt bug", findings: [] },
  };
  // Main checkout review must NOT auto-select isolated worktree workers
  ui.snapshot({ tasks: [reviewTask, wtImpl, unresolvedWtImpl], selectedTaskId: "t_rev", selectedTask: reviewTask });
  ui.selectTask("t_rev");
  ui.snapshot({ tasks: [reviewTask, wtImpl, unresolvedWtImpl], selectedTaskId: "t_rev", selectedTask: reviewTask });
  ui.click("cc-rework-from-review");
  assert.equal(ui.control("f-rework-target").value, "");
  ui.click("cc-cancel-rework");
  // Worktree review DOES auto-select the matching worktree worker
  ui.snapshot({ tasks: [wtReview, wtImpl], selectedTaskId: "t_wt_rev", selectedTask: wtReview });
  ui.selectTask("t_wt_rev");
  ui.snapshot({ tasks: [wtReview, wtImpl], selectedTaskId: "t_wt_rev", selectedTask: wtReview });
  ui.click("cc-rework-from-review");
  assert.equal(ui.control("f-rework-target").value, "t_wt_impl");
});

test("Bridge ignores stale reworkTask selection updates after user switches selected task", async () => {
  const bridgeScript = fs.readFileSync(path.join(__dirname, "../ui/bridge.js"), "utf8");
  const listeners = [];
  const posted = [];
  const events = [];
  const win = {
    parent: { postMessage: (msg) => posted.push(msg) },
    addEventListener: (type, fn) => { if (type === "message") listeners.push(fn); },
  };
  vm.runInNewContext(bridgeScript, {
    window: win,
    document: { visibilityState: "visible", documentElement: { dataset: {}, style: { setProperty() {} } } },
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval() {},
  });
  const bridge = win.CodexConductorBridge;
  bridge.onEvent((e) => events.push(e));
  bridge.setSelectedTaskId("task_A");

  // Launch rework while task_A is selected
  const pendingRework = bridge.reworkTask({ taskId: "task_A", feedback: "Fix" });
  const reworkRpc = posted.find((m) => m.method === "tools/call" && m.params.name === "codex_ui_rework");
  assert.ok(reworkRpc);

  // User switches to task_B before rework response arrives
  bridge.setSelectedTaskId("task_B");

  // Late response for task_A's rework arrives
  for (const fn of listeners) {
    fn({
      source: win.parent,
      data: {
        jsonrpc: "2.0",
        id: reworkRpc.id,
        result: {
          structuredContent: {
            selectedTaskId: "task_A_rework",
            tasks: [{ taskId: "task_A_rework" }, { taskId: "task_B" }],
          },
        },
      },
    });
  }
  await pendingRework;

  // Bridge must NOT emit the stale task_A_rework snapshot, and must request snapshot for task_B
  assert.equal(events.some((e) => e.type === "snapshot" && e.data?.selectedTaskId === "task_A_rework"), false);
  const snapRpc = posted.find((m) => m.method === "tools/call" && m.params.name === "codex_ui_snapshot");
  assert.ok(snapRpc);
  assert.equal(snapRpc.params.arguments.taskId, "task_B");
  for (const fn of listeners) {
    fn({ source: win.parent, data: {
      jsonrpc: "2.0", id: snapRpc.id, result: { structuredContent: { selectedTaskId: "task_B" } },
    } });
  }
  await new Promise(setImmediate);
  assert.equal(events.at(-1).data.selectedTaskId, "task_B");
});

test("Console and Sidebar CSS explicitly set dark/light color-scheme and opaque option contrast for native selects", () => {
  const { buildConsoleHtml, buildSidebarHtml } = require("../src/ui-builder");
  assert.match(buildConsoleHtml(), /<meta name="color-scheme" content="dark light"\s*\/>/);
  assert.match(buildSidebarHtml(), /<meta name="color-scheme" content="dark light"\s*\/>/);
  const consoleCss = fs.readFileSync(path.join(__dirname, "../ui/console.css"), "utf8");
  const sidebarCss = fs.readFileSync(path.join(__dirname, "../ui/sidebar.css"), "utf8");
  for (const [label, css] of [["console.css", consoleCss], ["sidebar.css", sidebarCss]]) {
    assert.match(css, /:root\s*\{[\s\S]*?color-scheme:\s*dark;/, `${label} must set color-scheme: dark on :root`);
    assert.match(css, /html\[data-theme="light"\]\s*\{[\s\S]*?color-scheme:\s*light;/, `${label} must set color-scheme: light`);
    assert.match(css, /html\[data-theme="light"\]\s+\.(cc|cs)-select\s*\{\s*color-scheme:\s*light;\s*\}/, `${label} must explicitly switch select color-scheme in light theme`);
    assert.match(css, /--cc-select-menu-bg:\s*#151b26;/, `${label} must define opaque dark select popup bg`);
    assert.match(css, /--cc-select-menu-bg:\s*#ffffff;/, `${label} must define opaque light select popup bg`);
    assert.match(css, /\.(cc|cs)-select option,\s*\n\.(cc|cs)-select optgroup\s*\{[\s\S]*?background-color:\s*var\(--cc-select-menu-bg\);[\s\S]*?color:\s*var\(--cc-select-menu-text\);/, `${label} must style select option/optgroup contrast`);
  }
  assert.match(consoleCss, /\.cc-tabs\s*\{[\s\S]*?overflow-x:\s*auto;[\s\S]*?scrollbar-width:\s*thin;/, "console tabs must expose horizontal scrolling in narrow panes");
});

test("Console provider auto label resolves the Codex CLI provider and DSH setup tab is usable", async () => {
  const ui = mountConsole();
  assert.match(ui.markup, /Auto → openai/);
  ui.snapshot({ settings: {}, tasks: [] });
  assert.match(ui.markup, /<option value="openai" >OpenAI \(official\)<\/option>/);
  ui.snapshot({
    settings: { preferredProvider: "removed" },
    tasks: [],
    health: { auth: { customProvider: { activeProvider: "relay", providers: [{ name: "relay", endpointType: "remote" }] } } },
  });
  assert.match(
    ui.markup,
    /<option value="removed" selected>removed \(missing from config\.toml\)<\/option>/,
    "a stale saved provider must stay visible instead of silently showing Auto"
  );
  ui.tab("dsh");
  assert.match(ui.markup, /Use Codex Conductor from DeepSeek Harness/);
  assert.match(ui.markup, /@deepseek-ai\/dsh-mcp-client/);
  assert.match(ui.markup, /@deepseek-ai\/dsh-mcp-client@&lt;dsh-version&gt;/);
  assert.match(ui.markup, /startupTimeoutMs: 120000/);
  assert.ok(ui.markup.includes("args: [-y, antigravity-codex-conductor]"));
  assert.ok(ui.markup.includes("cwd: ."));
  assert.match(ui.markup, /Match the MCP client package version to dsh --version/);
  assert.match(ui.markup, /MCP server starts in DSH's current directory/);
  assert.match(ui.markup, /so settings, collaboration mode, and task history/);
  assert.match(ui.markup, /keep the whole --data-dir=... value as one argument/);
  assert.match(ui.markup, /starts its own local MCP server instance/);
  assert.match(ui.markup, /mcp__codex_conductor__codex_dispatch/);
  assert.match(ui.markup, /The DSH profile does not display Antigravity/);
  await ui.click("cc-copy-dsh-config");
  assert.match(ui.clipboardText, /serverName: codex_conductor/);
  assert.match(ui.clipboardText, /cwd: \./);
  assert.match(ui.clipboardText, /toolCallTimeoutMs: 600000/);
  assert.match(ui.clipboardText, /startupTimeoutMs: 120000/);
  assert.match(ui.markup, /Copied/);
});

test("Console explains when DSH setup cannot access the clipboard", async () => {
  const ui = mountConsole({ clipboardAvailable: false });
  ui.snapshot({ settings: {}, tasks: [] });
  ui.tab("dsh");
  await ui.click("cc-copy-dsh-config");
  assert.match(ui.markup, /Clipboard access is unavailable/);
});

test("Console copies the active Conductor data directory into the DSH configuration", async () => {
  const ui = mountConsole();
  const dataDir = "C:\\Users\\Ada\\App Data\\codex-conductor-data";
  ui.snapshot({ settings: {}, tasks: [], health: { store: { dataDir } } });
  ui.tab("dsh");
  await ui.click("cc-copy-dsh-config");
  assert.ok(
    ui.clipboardText.includes(`args: [-y, antigravity-codex-conductor, ${JSON.stringify("--data-dir=" + dataDir)}]`),
    "DSH config should quote and escape the actual Windows data path as one YAML argument"
  );
  assert.match(ui.markup, /active Conductor data directory/);
});


test("Console external CLI opt-in unlocks Use Default and the top model selector while preserving Ask-only", async () => {
  const ui = mountConsole();
  const cliModel = "catee/gpt-6.3-astra";
  const askModel = "askrelay/o3";
  ui.models({ ok: true, models: [
    { id: "o3", source: "codex", serviceTiers: [] },
    { id: askModel, source: "external", allowCodexCli: false, serviceTiers: [] },
    { id: cliModel, source: "external", allowCodexCli: true, serviceTiers: [] },
  ] });
  ui.tab("providers");
  const rows = ui.markup.match(/<tr>[\s\S]*?<\/tr>/g);
  const askRow = rows.find((row) => row.includes(askModel));
  const cliRow = rows.find((row) => row.includes(cliModel));
  assert.match(askRow, /Ask-only/);
  assert.doesNotMatch(askRow, /data-set-default-model=/);
  assert.match(cliRow, /external \u00b7 CLI/);
  assert.match(cliRow, /data-set-default-model="catee\/gpt-6\.3-astra"[^>]*>Use Default/);
  const select = ui.markup.match(/<select\b[^>]*id="cc-model-select"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.match(select, /<option value="catee\/gpt-6\.3-astra"/);
  assert.doesNotMatch(select, /askrelay\/o3/);
  await ui.clickData("data-set-default-model", cliModel);
  assert.deepEqual({ ...ui.setModelCalls.at(-1) }, { model: cliModel });
  await ui.change("cc-model-select", cliModel);
  assert.deepEqual({ ...ui.setModelCalls.at(-1) }, { model: cliModel });
});

test("Console treats external serviceTiers as empty and flags saved priority as unsupported", () => {
  const ui = mountConsole();
  const model = "catee/gpt-6.3-astra";
  ui.models({ ok: true, models: [
    { id: "o3", source: "codex", isDefault: true, serviceTiers: [{ id: "priority", name: "Fast" }, { id: "ultrafast", name: "Ultrafast" }] },
    { id: model, source: "external", allowCodexCli: true, serviceTiers: [{ id: "priority", name: "Fast" }, { id: "flex", name: "Flex" }] },
  ] });
  ui.snapshot({ settings: { preferredModel: model, preferredServiceTier: "priority" }, tasks: [] });
  const select = ui.markup.match(/<select\b[^>]*id="cc-tier-select"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.match(select, /<option value="priority"[^>]*selected[^>]*>[^<]*unsupported/);
  assert.doesNotMatch(select, /<option value="(?:ultrafast|flex)"/);
  assert.match(select, /<option value="standard"/);
});

test("Console provider Edit pre-fills current CLI mode with a blank key and upsert saves checkbox changes", async () => {
  for (const allowCodexCli of [false, true]) {
    const ui = mountConsole();
    const provider = { id: "catee", name: "Catee Relay", baseUrl: "https://catbee.online/v1", defaultModel: "gpt-6.3-astra", enabled: true, allowCodexCli, apiKeyPreview: "sk-***8888", hasApiKey: true, models: ["gpt-6.3-astra"] };
    ui.snapshot({ externalProviders: [provider], tasks: [] });
    ui.tab("providers");
    assert.match(ui.markup, /data-edit-ext="catee"[^>]*>Edit/);
    ui.click("cc-toggle-add-prov");
    ui.input("f-prov-key", "discard-this-draft-key");
    ui.clickData("data-edit-ext", "catee");
    for (const [id, value] of Object.entries({ "f-prov-id": provider.id, "f-prov-name": provider.name, "f-prov-url": provider.baseUrl, "f-prov-model": provider.defaultModel, "f-prov-key": "" })) {
      assert.equal(ui.control(id).value, value, id);
    }
    assert.match(ui.markup, /id="f-prov-id"[^>]*readonly disabled/);
    assert.equal(ui.control("f-prov-cli").checked, allowCodexCli);
    ui.check("f-prov-cli", !allowCodexCli);
    const calls = [];
    ui.setSave(async (args) => { calls.push({ ...args }); return { action: "upsert", actionResult: { id: args.id } }; });
    const modelsBefore = ui.getModelsCalls.length;
    await ui.click("cc-save-prov");
    assert.deepEqual(calls, [{ action: "upsert", id: provider.id, name: provider.name, baseUrl: provider.baseUrl, defaultModel: provider.defaultModel, apiKey: "", allowCodexCli: !allowCodexCli }]);
    assert.equal(ui.control("f-prov-cli"), undefined);
    assert.equal(ui.refreshes, 1);
    assert.equal(ui.getModelsCalls.length, modelsBefore + 1);
    assert.equal(ui.getModelsCalls.at(-1), false);
    ui.click("cc-toggle-add-prov");
    assert.doesNotMatch(ui.markup, /id="f-prov-id"[^>]*readonly disabled/);
  }
});

test("Console model selector shows active external CLI models before modelsState loads and without 32-item Codex truncation", () => {
  const ui = mountConsole();
  const activeExt = { id: "catee", name: "Catee", baseUrl: "https://catbee.online/v1", defaultModel: "gpt-6.3-astra", enabled: true, allowCodexCli: true, models: ["gpt-6.3-astra"] };
  ui.snapshot({ externalProviders: [activeExt], settings: { preferredModel: "catee/gpt-6.3-astra", preferredServiceTier: "priority" }, tasks: [] });
  let select = ui.markup.match(/<select\b[^>]*id="cc-model-select"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.match(select, /<option value="catee\/gpt-6\.3-astra" selected>catee\/gpt-6\.3-astra<\/option>/);
  assert.doesNotMatch(select, /Ask-only \/ disabled/);
  const tierSelect = ui.markup.match(/<select\b[^>]*id="cc-tier-select"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.match(tierSelect, /unsupported/);

  // Turning off allowCodexCli flags saved preferredModel as inactive cleanly
  ui.snapshot({ externalProviders: [{ ...activeExt, allowCodexCli: false }], settings: { preferredModel: "catee/gpt-6.3-astra" }, tasks: [] });
  select = ui.markup.match(/<select\b[^>]*id="cc-model-select"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.match(select, /Ask-only \/ disabled/);

  // 35 Codex models must not truncate external CLI models out of the dropdown
  const manyCodex = Array.from({ length: 35 }, (_, i) => ({ id: `codex-m-${i}`, source: "codex", serviceTiers: [] }));
  ui.models({ ok: true, models: [...manyCodex, { id: "catee/gpt-6.3-astra", source: "external", allowCodexCli: true, serviceTiers: [] }] });
  ui.snapshot({ externalProviders: [activeExt], settings: { preferredModel: "" }, tasks: [] });
  select = ui.markup.match(/<select\b[^>]*id="cc-model-select"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.match(select, /<option value="catee\/gpt-6\.3-astra"/);
});

test("Console reasoning effort selector dynamically matches selected model's advertised reasoningEfforts", () => {
  const ui = mountConsole();
  ui.models({
    ok: true,
    models: [
      { id: "gpt-6.1-sol", source: "codex", isDefault: true, reasoningEfforts: ["low", "medium", "high", "xhigh", "max", "ultra"], serviceTiers: [] },
      { id: "gpt-6.3-astra", source: "codex", reasoningEfforts: ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"], serviceTiers: [] },
      { id: "catee/gpt-6.3-astra", source: "external", allowCodexCli: true, serviceTiers: [] },
    ],
  });

  // gpt-6.1-sol shows exact low..ultra without persistent
  ui.snapshot({ settings: { preferredModel: "gpt-6.1-sol", preferredReasoningEffort: "ultra" }, tasks: [] });
  let effortSelect = ui.markup.match(/<select\b[^>]*id="cc-effort-select"[^>]*>([\s\S]*?)<\/select>/)[1];
  for (const level of ["low", "medium", "high", "xhigh", "max", "ultra"]) {
    assert.match(effortSelect, new RegExp(`<option value="${level}"`), level);
  }
  assert.doesNotMatch(effortSelect, /<option value="persistent"/);

  // Switching to gpt-6.3-astra exposes persistent
  ui.snapshot({ settings: { preferredModel: "gpt-6.3-astra", preferredReasoningEffort: "persistent" }, tasks: [] });
  effortSelect = ui.markup.match(/<select\b[^>]*id="cc-effort-select"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.match(effortSelect, /<option value="persistent" selected>persistent<\/option>/);

  // Saved persistent effort on gpt-6.1-sol is explicitly flagged as unsupported
  ui.snapshot({ settings: { preferredModel: "gpt-6.1-sol", preferredReasoningEffort: "persistent" }, tasks: [] });
  effortSelect = ui.markup.match(/<select\b[^>]*id="cc-effort-select"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.match(effortSelect, /<option value="persistent" selected>persistent \(unsupported by selected model\)<\/option>/);

  // External catee/gpt-6.3-astra inherits matching sibling model efforts cleanly without false unsupported label
  ui.snapshot({ settings: { preferredModel: "catee/gpt-6.3-astra", preferredReasoningEffort: "persistent" }, tasks: [] });
  effortSelect = ui.markup.match(/<select\b[^>]*id="cc-effort-select"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.match(effortSelect, /<option value="persistent" selected>persistent<\/option>/);
  assert.doesNotMatch(effortSelect, /unsupported by selected model/);
});

test("Console one-click CLI mode toggle sends set_codex_cli and refreshes models in both directions", async () => {
  for (const allowCodexCli of [false, true]) {
    const ui = mountConsole();
    ui.snapshot({ externalProviders: [{ id: "catee", name: "Catee", baseUrl: "https://catbee.online/v1", enabled: true, allowCodexCli, models: [] }], tasks: [] });
    ui.tab("providers");
    const calls = [];
    ui.setSave(async (args) => { calls.push({ ...args }); return { action: "set_codex_cli", actionResult: { id: args.id, allowCodexCli: args.allowCodexCli } }; });
    const modelsBefore = ui.getModelsCalls.length;
    await ui.clickData("data-toggle-ext-cli", "catee");
    assert.deepEqual(calls, [{ action: "set_codex_cli", id: "catee", allowCodexCli: !allowCodexCli }]);
    assert.equal(ui.refreshes, 1);
    assert.equal(ui.getModelsCalls.length, modelsBefore + 1);
    assert.equal(ui.getModelsCalls.at(-1), false);
    for (const handler of [
      async () => ({ isError: true, content: [{ text: "CLI mode rejected" }] }),
      async () => { throw new Error("CLI mode rejected"); },
    ]) {
      ui.setSave(handler);
      await ui.clickData("data-toggle-ext-cli", "catee");
      assert.match(ui.markup, /role="alert"/);
      assert.match(ui.markup, /CLI mode rejected/);
      assert.equal(ui.refreshes, 1, "failed toggles must not appear successful");
      assert.equal(ui.getModelsCalls.length, modelsBefore + 1);
    }
  }
});

test("Sidebar labels inactive saved external preferredModel consistently with console", () => {
  const sidebarScript = fs.readFileSync(path.join(__dirname, "../ui/sidebar.js"), "utf8");
  let emit;
  const root = {
    markup: "",
    set innerHTML(html) { this.markup = html; },
    querySelectorAll() { return []; },
  };
  const bridge = {
    onEvent: (fn) => { emit = fn; },
    connect() {},
    setSelectedTaskId() {},
    getModels() {},
    getQuota() {},
    setModel() { return Promise.resolve(null); },
    setProvider() {},
    setCollabMode() {},
    refresh() {},
  };
  vm.runInNewContext(sidebarScript, {
    window: { CodexConductorBridge: bridge },
    navigator: { language: "en" },
    document: { getElementById: (id) => (id === "app" ? root : null) },
  });
  const activeExt = { id: "catee", name: "Catee", baseUrl: "https://catbee.online/v1", enabled: true, allowCodexCli: true, defaultModel: "gpt-6.3-astra", models: ["gpt-6.3-astra"] };
  emit({ type: "snapshot", data: { externalProviders: [activeExt], settings: { preferredModel: "catee/gpt-6.3-astra" }, tasks: [] } });
  let select = root.markup.match(/<select\b[^>]*id="cs-model"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.match(select, /<option value="catee\/gpt-6\.3-astra" selected>catee\/gpt-6\.3-astra<\/option>/);
  assert.doesNotMatch(select, /Ask-only \/ disabled/);

  emit({ type: "snapshot", data: { externalProviders: [{ ...activeExt, allowCodexCli: false }], settings: { preferredModel: "catee/gpt-6.3-astra" }, tasks: [] } });
  select = root.markup.match(/<select\b[^>]*id="cs-model"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.match(select, /<option value="catee\/gpt-6\.3-astra" selected>catee\/gpt-6\.3-astra \(Ask-only \/ disabled\)<\/option>/);

  emit({ type: "snapshot", data: { externalProviders: [], settings: { preferredProvider: "openai" }, tasks: [], health: { auth: { customProvider: { providers: [{ name: "relay", endpointType: "remote" }] } } } } });
  const providerSelect = root.markup.match(/<select\b[^>]*id="cs-provider"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.match(providerSelect, /<option value="openai" selected>OpenAI \(official\)<\/option>/);
  assert.match(providerSelect, /<option value="relay"/);

  emit({ type: "snapshot", data: { externalProviders: [], settings: { preferredProvider: "removed" }, tasks: [], health: { auth: { customProvider: { providers: [{ name: "relay", endpointType: "remote" }] } } } } });
  const staleProviderSelect = root.markup.match(/<select\b[^>]*id="cs-provider"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.match(staleProviderSelect, /<option value="removed" selected>removed \(missing from config\.toml\)<\/option>/);

  emit({ type: "snapshot", data: { externalProviders: [], settings: { preferredProvider: "ollama" }, tasks: [], health: { auth: { customProvider: { providers: [] } } } } });
  const ollamaSelect = root.markup.match(/<select\b[^>]*id="cs-provider"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.match(ollamaSelect, /<option value="ollama" selected>ollama \(built-in local\)<\/option>/);
  assert.doesNotMatch(ollamaSelect, /missing from config\.toml/);
});

test("Console guards DSH copy until initial snapshot arrives and resets copy state on dataDir or tab change", async () => {
  const ui = mountConsole();
  ui.tab("dsh");
  assert.equal(ui.control("cc-copy-dsh-config").disabled, true, "copy button must stay disabled before first snapshot loads");
  assert.match(ui.markup, /Waiting for Conductor status to load the active data directory/);
  await ui.click("cc-copy-dsh-config");
  assert.equal(ui.clipboardText, "", "clicking disabled copy button before snapshot must not write stale config");

  const firstDir = "C:\\Users\\Ada\\App Data\\dir-one";
  ui.snapshot({ settings: {}, tasks: [], health: { store: { dataDir: firstDir } } });
  assert.equal(ui.control("cc-copy-dsh-config").disabled, false);
  await ui.click("cc-copy-dsh-config");
  assert.ok(ui.clipboardText.includes(JSON.stringify("--data-dir=" + firstDir)));
  assert.match(ui.markup, /Copied/);

  const secondDir = "C:\\Users\\Ada\\App Data\\dir-two";
  ui.snapshot({ settings: {}, tasks: [], health: { store: { dataDir: secondDir } } });
  assert.doesNotMatch(ui.markup, /Copied ✓/, "copied indicator must reset when active dataDir changes");

  await ui.click("cc-copy-dsh-config");
  assert.match(ui.markup, /Copied/);
  ui.tab("overview");
  ui.tab("dsh");
  assert.doesNotMatch(ui.markup, /Copied ✓/, "copied indicator must reset after switching tabs");
});

test("Console surfaces built-in local providers, specific auth warnings, and store errors in Health tab", () => {
  const ui = mountConsole();
  ui.snapshot({
    settings: { preferredProvider: "lmstudio" },
    tasks: [],
    health: {
      ok: true,
      auth: { configured: true, method: "builtin-local:lmstudio", customProvider: { activeProvider: null, providers: [] } },
      warnings: [],
    },
  });
  const provSelect = ui.markup.match(/<select\b[^>]*id="cc-provider-select"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.match(provSelect, /<option value="lmstudio" selected>lmstudio \(built-in local\)<\/option>/);
  assert.doesNotMatch(provSelect, /missing from config\.toml/);

  ui.snapshot({
    settings: { preferredProvider: "custom" },
    tasks: [],
    health: {
      ok: true,
      auth: { configured: false, method: "missing-env:CUSTOM_API_KEY", customProvider: { activeProvider: "custom", providers: [{ name: "custom", endpointType: "remote" }] } },
      warnings: ['Provider "custom" requires environment variable "CUSTOM_API_KEY", but it is not set.'],
      store: { stateLoadError: { code: "EINVALIDSTATE", message: "Unexpected end of JSON input" }, lastSaveError: null },
    },
  });
  assert.match(ui.markup, /requires environment variable &quot;CUSTOM_API_KEY&quot;/);
  assert.doesNotMatch(ui.markup, /No Codex CLI authentication detected/);

  ui.tab("health");
  assert.match(ui.markup, /EINVALIDSTATE: Unexpected end of JSON input/);
  assert.doesNotMatch(ui.markup, /All checks nominal/);
});

test("Console Health tab supports configurable auto-refresh interval and manual update checks", async () => {
  const ui = mountConsole();
  ui.snapshot({
    version: "0.10.4",
    settings: { updateCheckIntervalHours: 12 },
    tasks: [],
    updateCheck: {
      currentVersion: "0.10.4",
      latestVersion: "0.10.4",
      updateAvailable: false,
      checkedAt: "2026-12-15T10:00:00.000Z",
      disabled: false,
      status: "up-to-date",
      intervalHours: 12,
      autoCheckEnabled: true,
    },
    health: { ok: true, auth: { configured: true, method: "codex-login" }, warnings: [] },
  });
  ui.tab("health");
  assert.match(ui.markup, /Version &amp; Update Checks/);
  assert.match(ui.markup, /Up to date \(v0\.10\.4\)/);
  const intervalSelect = ui.markup.match(/<select\b[^>]*id="cc-update-interval"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.match(intervalSelect, /<option value="12" selected>Every 12 hours<\/option>/);
  assert.match(intervalSelect, /<option value="0" >Manual only \(off\)<\/option>/);

  ui.change("cc-update-interval", "3");
  assert.deepEqual(ui.updateSettingsCalls, [{ updateCheckIntervalHours: 3 }]);

  ui.setCheckUpdatesHandler(async () => {
    const updated = {
      version: "0.10.4",
      settings: { updateCheckIntervalHours: 3 },
      tasks: [],
      updateCheck: {
        currentVersion: "0.10.4",
        latestVersion: "0.11.0",
        updateAvailable: true,
        releaseUrl: "https://github.com/xiangsi-max/antigravity-codex-conductor/releases/tag/v0.11.0",
        checkedAt: "2026-12-15T12:00:00.000Z",
        disabled: false,
        status: "update-available",
        intervalHours: 3,
        autoCheckEnabled: true,
      },
      health: { ok: true, auth: { configured: true, method: "codex-login" }, warnings: [] },
    };
    ui.snapshot(updated);
    return updated;
  });
  await ui.click("cc-check-updates");
  assert.deepEqual(ui.checkUpdatesCalls, [true]);
  assert.match(ui.markup, /New Codex Conductor v0\.11\.0 available/);
  assert.match(ui.markup, /Update available: v0\.11\.0/);

  // Dismissing the banner and manually checking again re-shows the update banner
  ui.click("cc-dismiss-update");
  assert.doesNotMatch(ui.markup, /New Codex Conductor v0\.11\.0 available/);
  await ui.click("cc-check-updates");
  assert.match(ui.markup, /New Codex Conductor v0\.11\.0 available/);
});

test("Sidebar manual check-updates button invokes bridge.checkUpdates and displays result", async () => {
  const sidebarScript = fs.readFileSync(path.join(__dirname, "../ui/sidebar.js"), "utf8");
  const controls = new Map();
  let emit;
  const checkCalls = [];
  const root = {
    markup: "",
    set innerHTML(html) {
      this.markup = html;
      controls.clear();
      for (const [, id] of html.matchAll(/<(?:button|select)\b[^>]*\sid="([^"]+)"/g)) {
        controls.set(id, {});
      }
    },
    querySelectorAll() { return []; },
  };
  let nextUpdateCheck = {
    currentVersion: "0.10.4",
    latestVersion: "0.10.4",
    updateAvailable: false,
    disabled: false,
    status: "up-to-date",
  };
  const bridge = {
    onEvent: (fn) => { emit = fn; },
    connect() {},
    setSelectedTaskId() {},
    getModels() {},
    getQuota() {},
    setModel() { return Promise.resolve(null); },
    setProvider() {},
    setCollabMode() {},
    refresh() {},
    checkUpdates: async (force) => {
      checkCalls.push(Boolean(force));
      const snap = { version: "0.10.4", settings: {}, tasks: [], updateCheck: nextUpdateCheck };
      emit({ type: "snapshot", data: snap });
      return snap;
    },
  };
  vm.runInNewContext(sidebarScript, {
    window: { CodexConductorBridge: bridge },
    navigator: { language: "en" },
    document: { getElementById: (id) => (id === "app" ? root : controls.get(id) || null) },
  });
  emit({ type: "snapshot", data: { version: "0.10.4", settings: {}, tasks: [] } });
  await controls.get("cs-check-updates").onclick();
  assert.deepEqual(checkCalls, [true]);
  assert.match(root.markup, /Up to date \(v0\.10\.4\)/);

  nextUpdateCheck = {
    currentVersion: "0.10.4",
    latestVersion: "0.11.0",
    updateAvailable: true,
    releaseUrl: "https://github.com/xiangsi-max/antigravity-codex-conductor/releases/tag/v0.11.0",
    disabled: false,
    status: "update-available",
  };
  await controls.get("cs-check-updates").onclick();
  assert.match(root.markup, /Update v0\.11\.0 available/);

  // A subsequent failed manual check must prioritize the error notice over stale cached updateAvailable
  nextUpdateCheck = {
    currentVersion: "0.10.4",
    latestVersion: "0.11.0",
    updateAvailable: true,
    disabled: false,
    status: "error",
  };
  await controls.get("cs-check-updates").onclick();
  assert.match(root.markup, /Update check failed/);
  assert.doesNotMatch(root.markup, /Update v0\.11\.0 available/);
  // Dismissing the error notice must NOT reveal stale cached updateAvailable while status is still error
  controls.get("cs-dismiss-update-notice").onclick();
  assert.doesNotMatch(root.markup, /Update v0\.11\.0 available/);
});

test("Bridge checkUpdates preserves selected task detail via updateCheck event and updateSettings ignores isError snapshots", async () => {
  const bridgeScript = fs.readFileSync(path.join(__dirname, "../ui/bridge.js"), "utf8");
  const posted = [];
  const listeners = new Map();
  const events = [];
  const parent = { postMessage: (msg) => posted.push(msg) };
  const win = {
    parent,
    addEventListener: (type, fn) => listeners.set(type, fn),
  };
  vm.runInNewContext(bridgeScript, {
    window: win,
    document: { visibilityState: "visible", documentElement: { dataset: {}, style: { setProperty() {} } } },
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval() {},
  });
  const bridge = win.CodexConductorBridge;
  bridge.onEvent((evt) => events.push(evt));

  // Without a selected task, checkUpdates emits full snapshot
  const pending1 = bridge.checkUpdates(true);
  const rpc1 = posted.find((m) => m.method === "tools/call" && m.params.name === "codex_ui_check_updates");
  assert.ok(rpc1);
  assert.deepEqual({ ...rpc1.params.arguments }, { force: true });
  listeners.get("message")({
    source: parent,
    data: { jsonrpc: "2.0", id: rpc1.id, result: { structuredContent: { version: "0.10.4", updateCheck: { latestVersion: "0.11.0", updateAvailable: true } } } },
  });
  const res1 = await pending1;
  assert.equal(res1.updateCheck.latestVersion, "0.11.0");
  assert.equal(events.some((e) => e.type === "snapshot" && e.data?.updateCheck?.latestVersion === "0.11.0"), true);

  // With a selected task, checkUpdates emits updateCheck only so selectedTask/selectedDiff are not clobbered
  events.length = 0;
  bridge.setSelectedTaskId("task-focused");
  const pending2 = bridge.checkUpdates(true);
  const rpc2 = posted.at(-1);
  listeners.get("message")({
    source: parent,
    data: { jsonrpc: "2.0", id: rpc2.id, result: { structuredContent: { version: "0.10.4", selectedTaskId: "task-other", updateCheck: { latestVersion: "0.12.0", updateAvailable: true } } } },
  });
  await pending2;
  assert.equal(events.some((e) => e.type === "updateCheck" && e.data?.latestVersion === "0.12.0"), true);
  assert.equal(events.some((e) => e.type === "snapshot"), false);

  // updateSettings error payload must not emit a corrupt snapshot
  events.length = 0;
  const pendingErr = bridge.updateSettings({ updateCheckIntervalHours: 6 });
  const rpcErr = posted.at(-1);
  listeners.get("message")({
    source: parent,
    data: { jsonrpc: "2.0", id: rpcErr.id, result: { isError: true, content: [{ type: "text", text: "state.json unreadable" }] } },
  });
  const errRes = await pendingErr;
  assert.equal(errRes.isError, true);
  assert.deepEqual(events.map((e) => e.type), ["toolError"]);
  assert.equal(events[0].message, "state.json unreadable");
});

test("Console DSH one-click auto-setup inspects profiles, supports multi-select & local/npx toggle, validates envKeys, installs, and uninstalls", async () => {
  const ui = mountConsole({ enableDshBridge: true });
  const dataDir = "C:\\Users\\Ada\\.gemini\\antigravity\\plugin_data\\codex-conductor";
  const serverScript = "C:\\Users\\Ada\\.gemini\\config\\plugins\\codex-conductor\\src\\server.js";
  const nodeBin = "C:\\Program Files\\nodejs\\node.exe";

  const makeStatus = (overrides = {}) => ({
    dshInstalled: true,
    dshVersion: "0.3.0-rc.2",
    dshHome: "C:\\Users\\Ada\\.dsh",
    dataDir,
    defaultLaunchMode: "local",
    activeLaunchMode: "local",
    localLaunchAvailable: true,
    localCommand: nodeBin,
    localServerScript: serverScript,
    recommendedEnvKeys: [],
    collabEnabled: false,
    profiles: [
      { name: "desktop", isDesktopProfile: true, mcpClientInstalled: false, mcpClientVersion: null, mcpClientVersionMatches: false, hasManagedBlock: false, hasManualEntry: false, status: "unconfigured" },
      { name: "tui", isDesktopProfile: false, mcpClientInstalled: true, mcpClientVersion: "0.3.0-rc.2", mcpClientVersionMatches: true, hasManagedBlock: false, hasManualEntry: false, status: "unconfigured" },
      { name: "web", isDesktopProfile: false, mcpClientInstalled: false, mcpClientVersion: null, mcpClientVersionMatches: false, hasManagedBlock: false, hasManualEntry: false, status: "unconfigured" },
    ],
    suggestedProfiles: ["desktop", "tui", "web"],
    ...overrides,
  });

  ui.setDshSetupHandler(async (args) => {
    if (args.action === "inspect") {
      return { action: "inspect", ok: true, status: makeStatus() };
    }
    if (args.action === "install") {
      return {
        action: "install",
        ok: true,
        partial: false,
        collabEnabled: true,
        collabUpdated: Boolean(args.enableCollabMode),
        results: args.profiles.map((p) => ({
          profile: p,
          ok: true,
          pluginAction: p === "tui" ? "already_installed" : "installed",
          patchAction: "updated",
          verified: p === "desktop" ? "skipped_desktop" : "passed",
        })),
        status: makeStatus({
          collabEnabled: true,
          profiles: [
            { name: "desktop", isDesktopProfile: true, mcpClientInstalled: true, mcpClientVersion: "0.3.0-rc.2", mcpClientVersionMatches: true, hasManagedBlock: true, hasManualEntry: false, configuredMode: args.launchMode, status: "configured" },
            { name: "tui", isDesktopProfile: false, mcpClientInstalled: true, mcpClientVersion: "0.3.0-rc.2", mcpClientVersionMatches: true, hasManagedBlock: true, hasManualEntry: false, configuredMode: args.launchMode, status: "configured" },
            { name: "web", isDesktopProfile: false, mcpClientInstalled: true, mcpClientVersion: "0.3.0-rc.2", mcpClientVersionMatches: true, hasManagedBlock: args.profiles.includes("web"), hasManualEntry: false, configuredMode: args.profiles.includes("web") ? args.launchMode : null, status: args.profiles.includes("web") ? "configured" : "unconfigured" },
          ],
        }),
      };
    }
    if (args.action === "uninstall") {
      return {
        action: "uninstall",
        ok: true,
        partial: false,
        results: args.profiles.map((p) => ({ profile: p, ok: true, patchAction: "removed" })),
        status: makeStatus(),
      };
    }
    return null;
  });

  ui.snapshot({ settings: { collaborationEnabled: false }, tasks: [], health: { store: { dataDir } } });
  ui.tab("dsh");
  // Flush microtask for automatic inspect
  await new Promise((r) => setImmediate(r));

  assert.equal(ui.dshSetupCalls.length, 1);
  assert.equal(ui.dshSetupCalls[0].action, "inspect");
  assert.match(ui.markup, /DSH CLI v0\.3\.0-rc\.2/);
  // Default selects desktop & tui (not web) and defaults to local launch mode
  assert.equal(ui.control("cc-dsh-prof-desktop").checked, true);
  assert.equal(ui.control("cc-dsh-prof-tui").checked, true);
  assert.equal(ui.control("cc-dsh-prof-web").checked, false);
  assert.ok(ui.markup.includes(JSON.stringify(serverScript).replace(/"/g, "&quot;")), "local mode preview should show local server.js path");

  // Also check web via multi-select, toggle to npx and back to local
  ui.check("cc-dsh-prof-web", true);
  assert.equal(ui.control("cc-dsh-prof-web").checked, true);
  ui.click("cc-dsh-mode-npx");
  assert.ok(ui.markup.includes("command: npx"));
  ui.click("cc-dsh-mode-local");
  assert.ok(ui.markup.includes(JSON.stringify(nodeBin).replace(/"/g, "&quot;")));

  // Reject invalid envKey before calling backend
  ui.input("cc-dsh-env-keys", "1BAD_ENV");
  await ui.click("cc-dsh-install");
  assert.equal(ui.dshSetupCalls.length, 1, "invalid envKey must block install RPC");
  assert.match(ui.markup, /Invalid environment variable name/);

  // Valid envKey + one-click install for all 3 selected profiles
  ui.input("cc-dsh-env-keys", "OPENAI_API_KEY");
  await ui.click("cc-dsh-install");
  assert.equal(ui.dshSetupCalls.length, 2);
  assert.equal(ui.dshSetupCalls[1].action, "install");
  assert.deepEqual([...ui.dshSetupCalls[1].profiles], ["desktop", "tui", "web"]);
  assert.equal(ui.dshSetupCalls[1].launchMode, "local");
  assert.deepEqual([...ui.dshSetupCalls[1].envKeys], ["OPENAI_API_KEY"]);
  assert.equal(ui.dshSetupCalls[1].enableCollabMode, true);
  assert.match(ui.markup, /Auto-configuration succeeded/);
  assert.match(ui.markup, /Desktop profile managed by Electron/);
  assert.match(ui.markup, /Collaboration Mode has been enabled automatically/);

  // Uninstall button is now enabled and removes selected managed profiles
  assert.equal(ui.control("cc-dsh-uninstall").disabled, false);
  await ui.click("cc-dsh-uninstall");
  assert.equal(ui.dshSetupCalls.length, 3);
  assert.equal(ui.dshSetupCalls[2].action, "uninstall");
  assert.deepEqual([...ui.dshSetupCalls[2].profiles], ["desktop", "tui", "web"]);
  assert.match(ui.markup, /Removed Codex Conductor's managed block/);

  // Turning Collaboration Mode OFF via snapshot overrides stale dshState.collabEnabled and restores the checkbox
  ui.dshEvent({ action: "inspect", ok: true, status: makeStatus({ collabEnabled: true }) });
  ui.snapshot({ settings: { collaborationEnabled: false }, tasks: [], health: { store: { dataDir } } });
  assert.ok(ui.control("cc-dsh-enable-collab"), "disabling collab in snapshot must unhide the enable-collab checkbox");
  ui.check("cc-dsh-enable-collab", false);
  await ui.click("cc-dsh-install");
  assert.equal(ui.dshSetupCalls.at(-1).enableCollabMode, false);

  // Untouched auto-filled recommendedEnvKeys clears cleanly when recommendations disappear
  const ui2 = mountConsole({ enableDshBridge: false });
  ui2.snapshot({ settings: {}, tasks: [], health: { store: { dataDir } } });
  ui2.tab("dsh");
  ui2.dshEvent({ action: "inspect", ok: true, status: makeStatus({ recommendedEnvKeys: ["CUSTOM_KEY"] }) });
  assert.equal(ui2.control("cc-dsh-env-keys").value, "CUSTOM_KEY");
  ui2.dshEvent({ action: "inspect", ok: true, status: makeStatus({ recommendedEnvKeys: [] }) });
  assert.equal(ui2.control("cc-dsh-env-keys").value, "");

  // Invalid env key blocks Copy Config instead of silently omitting env vars
  ui2.input("cc-dsh-env-keys", "1BAD_TOKEN");
  await ui2.click("cc-copy-dsh-config");
  assert.equal(ui2.clipboardText, "", "copy must not write truncated YAML when env key is invalid");
  assert.match(ui2.markup, /Invalid environment variable name/);

  // Select All + Install with 17 profiles batches into 16 + 1 without failing server max-16 limit
  const ui17 = mountConsole({ enableDshBridge: true });
  const seventeenProfiles = Array.from({ length: 17 }, (_, idx) => ({
    name: `prof-${idx + 1}`,
    isDesktopProfile: false,
    mcpClientInstalled: true,
    mcpClientVersion: "0.3.0-rc.2",
    mcpClientVersionMatches: true,
    hasManagedBlock: false,
    hasManualEntry: false,
    status: "unconfigured",
  }));
  const batchSizes = [];
  ui17.setDshSetupHandler(async (args) => {
    if (args.action === "inspect") return { action: "inspect", ok: true, status: makeStatus({ profiles: seventeenProfiles }) };
    if (args.action === "install") {
      batchSizes.push(args.profiles.length);
      return {
        action: "install",
        ok: true,
        partial: false,
        results: args.profiles.map((p) => ({ profile: p, ok: true, pluginAction: "already_installed", patchAction: "updated", verified: "passed" })),
        status: makeStatus({ profiles: seventeenProfiles }),
      };
    }
    return null;
  });
  ui17.snapshot({ settings: { collaborationEnabled: true }, tasks: [], health: { store: { dataDir } } });
  ui17.tab("dsh");
  await new Promise((r) => setImmediate(r));
  ui17.click("cc-dsh-select-all");
  await ui17.click("cc-dsh-install");
  assert.deepEqual(batchSizes, [16, 1], "17 selected profiles should batch into chunks of 16 and 1");

  // RPC saturation (null from updateSettings) reports error and restores persisted update interval
  const uiSat = mountConsole();
  uiSat.setUpdateSettingsHandler(async () => null);
  uiSat.snapshot({ settings: { updateCheckIntervalHours: 6 }, tasks: [] });
  uiSat.tab("health");
  await uiSat.change("cc-update-interval", "24");
  assert.equal(uiSat.control("cc-update-interval").value, "6");
  assert.match(uiSat.markup, /Last check failed/);
});

test("bridge.js dshSetup sends codex_ui_dsh_setup, uses extended install timeout, emits dsh event, and refreshes snapshot when collabUpdated", async () => {
  const bridgeScript = fs.readFileSync(path.join(__dirname, "../ui/bridge.js"), "utf8");
  const posted = [];
  const listeners = new Map();
  const events = [];
  const timeouts = [];
  const parent = { postMessage: (msg) => posted.push(msg) };
  const win = {
    parent,
    addEventListener: (type, fn) => listeners.set(type, fn),
  };
  vm.runInNewContext(bridgeScript, {
    window: win,
    document: { visibilityState: "visible", documentElement: { dataset: {}, style: { setProperty() {} } } },
    setTimeout: (fn, ms) => { timeouts.push(ms); return setTimeout(fn, ms); },
    clearTimeout,
    setInterval: () => 0,
    clearInterval() {},
  });
  const bridge = win.CodexConductorBridge;
  bridge.onEvent((evt) => events.push(evt));

  const pending = bridge.dshSetup({ action: "install", profiles: ["desktop", "tui"], launchMode: "local", enableCollabMode: true });
  const rpc = posted.find((m) => m.method === "tools/call" && m.params.name === "codex_ui_dsh_setup");
  assert.ok(rpc);
  assert.equal(timeouts.at(-1), 600000, "install action should use 600s RPC timeout exceeding backend total budget");
  listeners.get("message")({
    source: parent,
    data: {
      jsonrpc: "2.0",
      id: rpc.id,
      result: {
        structuredContent: {
          action: "install",
          ok: true,
          collabUpdated: true,
          status: { dshInstalled: true, dshVersion: "0.3.0-rc.2", profiles: [] },
        },
      },
    },
  });
  const res = await pending;
  assert.equal(res.ok, true);
  assert.equal(events.some((e) => e.type === "dsh" && e.data?.status?.dshVersion === "0.3.0-rc.2"), true);
  // collabUpdated=true should kick off a snapshot refresh
  const snapRpc = posted.find((m) => m.method === "tools/call" && m.params.name === "codex_ui_snapshot");
  assert.ok(snapRpc, "collabUpdated=true must trigger snapshot refresh");
  listeners.get("message")({ source: parent, data: {
    jsonrpc: "2.0", id: snapRpc.id, result: { structuredContent: { settings: { collaborationEnabled: true } } },
  } });
  await new Promise(setImmediate);
  assert.equal(events.at(-1).data.settings.collaborationEnabled, true);
});


function mountTranscripts(options) {
  const ui = mountConsole(options);
  ui.tab("workers");
  ui.snapshot({ tasks: [
    { taskId: "a", sourceTool: "codex_ask", promptSummary: "Summarize <notes>", cwd: "/work", invocationFiles: ["lib/foo.js"] },
    { taskId: "b", kind: "review", promptSummary: "Check coverage", invocationFiles: ["bar.ts"] },
  ] });
  return ui;
}

test("Worker cards preview prompts, tool and file badges and combine tool and keyword filters", () => {
  const ui = mountTranscripts();
  assert.match(ui.markup, /cc-prompt-preview">Summarize &lt;notes&gt;/);
  assert.match(ui.markup, /cc-source-tool">codex_ask/);
  assert.match(ui.markup, /cc-source-tool">codex_review/);
  assert.match(ui.markup, /Referenced files · 1/);
  ui.change("task-tool-filter", "codex_review");
  assert.doesNotMatch(ui.markup, /data-task-id="a"/);
  ui.input("cc-worker-search", "COVERAGE");
  assert.match(ui.markup, /data-task-id="b"/);
  ui.input("cc-worker-search", "foo.js");
  assert.equal(ui.control("btn-save-filtered-md").disabled, true);
  ui.change("task-tool-filter", "");
  assert.match(ui.markup, /data-task-id="a"/);
  assert.doesNotMatch(ui.markup, /data-task-id="b"/);
});

test("Inspection escapes invocation data, caches by requested ID and ignores late results on switch", async () => {
  const ui = mountTranscripts();
  let resolve, request;
  ui.bridge.exportTranscript = args => new Promise(done => { resolve = done; request = { ...args }; });
  const pending = ui.click("btn-inspect-invocation");
  assert.deepEqual(request, { action: "inspect", taskId: "a" });
  ui.selectTask("b");
  const before = ui.control("btn-inspect-invocation");
  const invocation = { rawPrompt: "<script>alert(1)</script>", assembledPrompt: "<img onerror=bad>",
    files: ["<bad>"], acceptanceCriteria: "pass tests", feedback: "redo", extraContext: "context", reviewScope: "scope" };
  resolve({ structuredContent: { transcript: { taskId: "a", invocation } } });
  await pending;
  assert.equal(ui.control("btn-inspect-invocation"), before);
  assert.doesNotMatch(ui.markup, /alert\(1\)/);
  ui.selectTask("a");
  assert.match(ui.markup, /&lt;script&gt;alert/);
  assert.match(ui.markup, /<details id="assembled-prompt"><summary>Full Assembled Prompt[^]*?&lt;img onerror=bad&gt;/);
  assert.match(ui.markup, /&lt;bad&gt;[^]*pass tests[^]*redo[^]*context[^]*scope/);
  assert.doesNotMatch(ui.markup, /<script>|<img onerror|<bad>/);
  ui.bridge.exportTranscript = () => { throw Error("unexpected refresh"); };
  await ui.click("btn-copy-raw-prompt");
  assert.equal(ui.clipboardText, invocation.rawPrompt);
});

test("Raw copy loads the invocation first and identifies legacy summaries", async () => {
  const ui = mountTranscripts();
  ui.bridge.exportTranscript = async ({ action, taskId }) => action === "inspect" && ({ structuredContent: {
    transcript: { taskId, legacyFallback: true, invocation: { rawPrompt: "legacy summary" } },
  } });
  await ui.click("btn-copy-raw-prompt");
  assert.equal(ui.clipboardText, "legacy summary");
  assert.match(ui.markup, /300-character/);
});

test("Markdown export copies content or presents an escaped read-only fallback with truncation warning", async () => {
  for (const clipboardAvailable of [true, false]) {
    const ui = mountTranscripts({ clipboardAvailable });
    const content = "# Transcript\n</textarea><script>";
    let request;
    ui.bridge.exportTranscript = async args => {
      request = { ...args };
      return { structuredContent: { count: 1, content, truncated: true } };
    };
    await ui.click("btn-copy-transcript-md");
    assert.deepEqual(request, { action: "export", taskId: "a", format: "markdown", includeEvents: true });
    assert.match(ui.markup, /Content truncated/);
    if (clipboardAvailable) assert.equal(ui.clipboardText, content);
    else {
      assert.match(ui.markup, /id="transcript-copy-fallback" readonly/);
      assert.equal(ui.control("transcript-copy-fallback").value, content);
      assert.doesNotMatch(ui.markup, /<script>/);
    }
  }
});

test("Single and filtered saves open the original escaped path in the task workspace", async () => {
  const ui = mountTranscripts();
  ui.change("task-tool-filter", "codex_review");
  ui.input("cc-worker-search", "bar.ts");
  let request, opened;
  const filePath = '/exports/"<file>&';
  ui.bridge.exportTranscript = async args => {
    request = JSON.parse(JSON.stringify(args));
    return { structuredContent: args.action === "export" ? { count: 1, content: "filtered" } : { count: 1, filePath, bytes: 501 } };
  };
  ui.bridge.openFileInAntigravity = (...args) => { opened = args; };
  const filters = { taskIds: ["b"], limit: 1 };
  for (const [suffix, format] of [["md", "markdown"], ["json", "json"]]) {
    for (const scope of ["transcript", "filtered"]) {
      await ui.click(`btn-save-${scope}-${suffix}`);
      assert.deepEqual(request, { action: "save", format, ...(scope === "filtered" ? filters : { taskId: "a" }), includeEvents: true });
      assert.match(ui.markup, /&quot;&lt;file&gt;&amp;[^]*501 bytes/);
      opened = null;
      await ui.click(scope === "filtered" ? "btn-open-batch-exported-file" : "btn-open-exported-file");
      assert.deepEqual(opened, [filePath, "/work"]);
    }
  }
  await ui.click("btn-export-filtered-md");
  assert.deepEqual(request, { action: "export", format: "markdown", ...filters, includeEvents: true });
  assert.equal(ui.clipboardText, "filtered");
});

test("Batch export caps IDs at 50, reports saturation and escapes server errors", async () => {
  const ui = mountTranscripts();
  ui.snapshot({ tasks: Array.from({ length: 55 }, (_, i) => ({ taskId: String(i) })) });
  let request;
  ui.bridge.exportTranscript = async args => { request = args; return null; };
  await ui.click("btn-save-filtered-md");
  assert.equal(request.taskIds.length, 50);
  assert.equal(request.limit, 50);
  assert.match(ui.markup, /Server busy/);
  ui.bridge.exportTranscript = async () => ({ isError: true, structuredContent: { count: 0 }, content: [{ text: "<error>" }] });
  await ui.click("btn-save-filtered-json");
  assert.match(ui.markup, /&lt;error&gt;/);
  assert.doesNotMatch(ui.markup, /<error>/);
  ui.bridge.exportTranscript = async () => ({ structuredContent: { count: 0, filePath: "/empty" } });
  await ui.click("btn-save-filtered-json");
  assert.match(ui.markup, /No tasks matched this export\./);
  assert.equal(ui.control("btn-open-batch-exported-file"), undefined);
});

test("Transcript bridge preserves the MCP envelope and emits only successful inspections", async () => {
  const posted = [], events = [], listeners = new Map();
  const parent = { postMessage: msg => posted.push(msg) };
  const win = { parent, addEventListener: (type, fn) => listeners.set(type, fn) };
  let timeout;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../ui/bridge.js"), "utf8"), {
    window: win, document: { visibilityState: "visible" },
    setTimeout(_fn, ms) { timeout = ms; return 1; }, clearTimeout() {},
  });
  const bridge = win.CodexConductorBridge;
  bridge.onEvent(evt => events.push(evt));
  const opening = bridge.openFileInAntigravity("/work/a#b/c#d.md", "/work");
  const openRpc = posted.at(-1);
  assert.equal(openRpc.params.uri, "file:///work/a%23b/c%23d.md");
  listeners.get("message")({ source: parent, data: { jsonrpc: "2.0", id: openRpc.id, result: { isError: true } } });
  assert.equal(await opening, false);
  for (const [action, isError] of [["inspect", false], ["inspect", true], ["save", false], ["export", false]]) {
    const args = { action, taskId: "a" };
    const pending = bridge.exportTranscript(args);
    const rpc = posted.at(-1);
    assert.equal(rpc.params.name, "codex_ui_export_transcript");
    assert.deepEqual(rpc.params.arguments, args);
    assert.equal(timeout, 30000);
    const result = { isError, structuredContent: { action } };
    listeners.get("message")({ source: parent, data: { jsonrpc: "2.0", id: rpc.id, result } });
    assert.equal(await pending, result);
  }
  assert.equal(events.length, 1);
  assert.deepEqual({ ...events[0] }, { type: "transcript", data: { action: "inspect" } });
});

test("Sanitized snapshot prompts appear on cards and support keyword filtering", () => {
  const { sanitizeTaskSummary } = require("../src/snapshot-builder");
  const task = sanitizeTaskSummary({ taskId: "safe", title: "Audit", status: "completed",
    promptSummary: "Telescope Bearer secretToken123456789" });
  assert.doesNotMatch(task.promptSummary, /secretToken/);
  const ui = mountConsole();
  ui.tab("workers");
  ui.snapshot({ tasks: [task, { taskId: "other" }] });
  assert.match(ui.markup, /cc-prompt-preview">Telescope/);
  assert.doesNotMatch(ui.markup, /secretToken/);
  ui.input("cc-worker-search", "telescope");
  assert.match(ui.markup, /data-task-id="safe"/);
  assert.doesNotMatch(ui.markup, /data-task-id="other"/);
});

test("Filtered save survives selection changes and reports file open failures", async () => {
  const ui = mountTranscripts();
  let finish, opened;
  ui.bridge.exportTranscript = () => new Promise(resolve => { finish = resolve; });
  const pending = ui.click("btn-save-filtered-md");
  ui.selectTask("b");
  finish({ structuredContent: { count: 2, filePath: "/work/a#b.md", bytes: 17 } });
  await pending;
  assert.equal(ui.control("btn-open-exported-file"), undefined);
  ui.bridge.openFileInAntigravity = async (...args) => { opened = args; return false; };
  await ui.click("btn-open-batch-exported-file");
  assert.deepEqual(opened, ["/work/a#b.md", "/work"]);
  assert.match(ui.markup, /Could not open exported file/);
});

test("Inspection ignores malformed invocation file lists", async () => {
  const ui = mountTranscripts();
  ui.bridge.exportTranscript = async () => ({ transcript: { invocation: { files: "not-an-array", rawPrompt: "Still visible" } } });
  await ui.click("btn-inspect-invocation");
  assert.match(ui.markup, /Still visible/);
  assert.doesNotMatch(ui.markup, /not-an-array/);
});

test("Polling preserves sidebar scroll and focused search and copy controls", async () => {
  const ui = mountTranscripts({ clipboardAvailable: false });
  const snapshot = { tasks: [{ taskId: "a" }] };
  const sidebar = ui.sidebar;
  sidebar.scrollTop = 87;
  ui.snapshot(snapshot);
  assert.notEqual(ui.sidebar, sidebar);
  assert.equal(ui.sidebar.scrollTop, 87);
  ui.bridge.exportTranscript = async () => ({ content: "manual copy", count: 1 });
  await ui.click("btn-copy-transcript-md");
  await ui.click("btn-export-filtered-md");
  for (const id of ["cc-worker-search", "transcript-copy-fallback", "batch-copy-fallback"]) {
    const control = ui.control(id);
    assert.ok(control, id);
    ui.focus(id);
    ui.snapshot(snapshot);
    assert.equal(ui.control(id), control);
  }
});

test("Thread chain export follows lineage and shared threads chronologically with cycle safety", async () => {
  const ui = mountConsole();
  ui.tab("workers");
  const tasks = [
    { taskId: "t-cycle", title: "Cycle", cwd: "/work", createdAt: "2026-01-01T00:00:00Z", parentTaskId: "t-child" },
    {
      taskId: "t-root",
      title: "Root",
      cwd: "/work",
      createdAt: "2026-01-02T00:00:00Z",
      parentTaskId: "t-cycle",
      codexThreadId: "thread-A",
      reworkHistory: [{ taskId: "t-child", parentTaskId: "t-root" }],
    },
    { taskId: "t-child", title: "Child", cwd: "/work", createdAt: "2026-01-03T00:00:00Z", parentTaskId: "t-root" },
    { taskId: "t-thread", title: "Thread mate", cwd: "/work", createdAt: "2026-01-03T00:00:00Z", codexThreadId: "thread-A" },
    { taskId: "t-other", title: "Unrelated", cwd: "/other", createdAt: "2026-01-04T00:00:00Z", codexThreadId: "thread-B" },
  ];
  ui.snapshot({ tasks, selectedTaskId: "t-child" });
  assert.match(ui.markup, /id="btn-copy-chain-md"[^>]*>Copy Thread Chain \(4\)</);
  assert.match(ui.markup, /id="btn-save-chain-md"[^>]*>Save Thread Chain \(4\)</);

  const expectedIds = ["t-cycle", "t-root", "t-child", "t-thread"];
  let request;
  ui.bridge.exportTranscript = async (args) => {
    request = JSON.parse(JSON.stringify(args));
    return args.action === "export"
      ? { structuredContent: { count: 4, content: "# Thread chain" } }
      : { structuredContent: { count: 4, filePath: "/exports/chain.md", bytes: 123 } };
  };
  await ui.click("btn-copy-chain-md");
  assert.deepEqual(request, { action: "export", taskIds: expectedIds, limit: 4, format: "markdown", includeEvents: true });
  assert.equal(ui.clipboardText, "# Thread chain");
  assert.match(ui.markup, /id="chain-export-status"[^>]*>[\s\S]*?Copied/);

  await ui.click("btn-save-chain-md");
  assert.deepEqual(request, { action: "save", taskIds: expectedIds, limit: 4, format: "markdown", includeEvents: true });
  assert.match(ui.markup, /id="chain-export-status"[^>]*>[\s\S]*?\/exports\/chain\.md/);
  assert.match(ui.markup, /123 bytes/);
  let opened;
  ui.bridge.openFileInAntigravity = async (...args) => { opened = args; return true; };
  await ui.click("btn-open-chain-exported-file");
  assert.deepEqual(opened, ["/exports/chain.md", "/work"]);

  const fallbackUi = mountConsole({ clipboardAvailable: false });
  fallbackUi.tab("workers");
  fallbackUi.snapshot({ tasks, selectedTaskId: "t-child" });
  fallbackUi.bridge.exportTranscript = async () => ({ structuredContent: { count: 4, content: "# chain fallback" } });
  await fallbackUi.click("btn-copy-chain-md");
  assert.equal(fallbackUi.control("chain-copy-fallback").value, "# chain fallback");
  assert.match(fallbackUi.markup, /Clipboard unavailable/);

  const zhUi = mountConsole({ locale: "zh-CN" });
  zhUi.tab("workers");
  zhUi.snapshot({ tasks, selectedTaskId: "t-child" });
  assert.match(zhUi.markup, /id="btn-copy-chain-md"[^>]*>复制调用链 \(4\)</);
  assert.match(zhUi.markup, /id="btn-save-chain-md"[^>]*>保存调用链 \(4\)</);
});

test("Threads tab exports matching session tasks chronologically and opens the saved file", async () => {
  const ui = mountConsole();
  ui.tab("threads");
  const tasks = [
    { taskId: "sess-old", sessionKey: "sess-1", cwd: "/work", createdAt: "2026-01-01T00:00:00Z" },
    { taskId: "sess-new", sessionKey: "sess-1", cwd: "/work", createdAt: "2026-01-03T00:00:00Z" },
    { taskId: "sess-mid", sessionKey: "sess-1", cwd: "/work", createdAt: "2026-01-02T00:00:00Z" },
    { taskId: "cwd-b", cwd: "d:/repo", createdAt: "2026-01-05T00:00:00Z" },
    { taskId: "cwd-a", cwd: "D:\\Repo\\", createdAt: "2026-01-04T00:00:00Z" },
    { taskId: "other", sessionKey: "sess-2", cwd: "/other", createdAt: "2026-01-06T00:00:00Z" },
  ];
  const sessions = [
    { key: "sess-1", sessionKey: "sess-1", cwd: "/work", label: "Work" },
    { key: "cwd-only", cwd: "D:\\Repo", label: "Repo" },
    { key: "empty", cwd: "/nowhere", label: "Empty" },
  ];
  ui.snapshot({ tasks, sessions });
  assert.match(ui.markup, /data-export-session-md="sess-1"[^>]*>Copy Session \(3\)</);
  assert.match(ui.markup, /data-save-session-md="sess-1"[^>]*>Save Session \(3\)</);
  assert.match(ui.markup, /data-save-session-md="cwd-only"[^>]*>Save Session \(2\)</);
  assert.doesNotMatch(ui.markup, /data-save-session-md="empty"/);

  let request;
  ui.bridge.exportTranscript = async (args) => {
    request = JSON.parse(JSON.stringify(args));
    return { structuredContent: { count: args.taskIds.length, filePath: "/exports/session.md", bytes: 321 } };
  };
  await ui.clickData("data-save-session-md", "sess-1");
  assert.deepEqual(request, {
    action: "save",
    taskIds: ["sess-old", "sess-mid", "sess-new"],
    limit: 3,
    format: "markdown",
    includeEvents: true,
  });
  assert.match(ui.markup, /id="session-export-status"[^>]*>[\s\S]*?\/exports\/session\.md/);
  assert.match(ui.markup, /id="btn-open-session-exported-file"[^>]*>Open File</);
  let opened;
  ui.bridge.openFileInAntigravity = async (...args) => { opened = args; return true; };
  await ui.click("btn-open-session-exported-file");
  assert.deepEqual(opened, ["/exports/session.md", "/work"]);
  ui.bridge.openFileInAntigravity = async () => false;
  await ui.click("btn-open-session-exported-file");
  assert.match(ui.markup, /id="session-export-status"[^>]*cc-warn-callout[^>]*>[\s\S]*?Could not open exported file/);

  ui.bridge.exportTranscript = async (args) => {
    request = JSON.parse(JSON.stringify(args));
    return { structuredContent: { count: args.taskIds.length, filePath: "/exports/repo.md", bytes: 99 } };
  };
  await ui.clickData("data-save-session-md", "cwd-only");
  assert.deepEqual(request, {
    action: "save",
    taskIds: ["cwd-a", "cwd-b"],
    limit: 2,
    format: "markdown",
    includeEvents: true,
  });
});

test("Console clipboard fallbacks focus before selecting and polling preserves them", async () => {
  const singleUi = mountTranscripts({ clipboardAvailable: false });
  singleUi.bridge.exportTranscript = async () => ({ structuredContent: { count: 1, content: "single fallback" } });
  singleUi.clearFocusCalls();
  await singleUi.click("btn-copy-transcript-md");
  assert.deepEqual(singleUi.focusCalls, ["focus:transcript-copy-fallback", "select:transcript-copy-fallback"]);
  const fallback = singleUi.control("transcript-copy-fallback");
  assert.equal(singleUi.activeElement, fallback);
  const rendersBeforePoll = singleUi.renders;
  singleUi.snapshot({ tasks: [{ taskId: "a" }] });
  assert.equal(singleUi.renders, rendersBeforePoll);
  assert.equal(singleUi.control("transcript-copy-fallback"), fallback);

  const batchUi = mountTranscripts({ clipboardAvailable: false });
  batchUi.bridge.exportTranscript = async (args) => ({
    structuredContent: { count: args.taskIds.length, content: "batch fallback" },
  });
  batchUi.clearFocusCalls();
  await batchUi.click("btn-export-filtered-md");
  assert.deepEqual(batchUi.focusCalls, ["focus:batch-copy-fallback", "select:batch-copy-fallback"]);

  const chainUi = mountConsole({ clipboardAvailable: false });
  chainUi.tab("workers");
  chainUi.snapshot({
    tasks: [
      { taskId: "parent", cwd: "/work", createdAt: "2026-01-01T00:00:00Z" },
      { taskId: "child", parentTaskId: "parent", cwd: "/work", createdAt: "2026-01-02T00:00:00Z" },
    ],
    selectedTaskId: "child",
  });
  chainUi.bridge.exportTranscript = async () => ({ structuredContent: { count: 2, content: "# chain fallback" } });
  chainUi.clearFocusCalls();
  await chainUi.click("btn-copy-chain-md");
  assert.deepEqual(chainUi.focusCalls, ["focus:chain-copy-fallback", "select:chain-copy-fallback"]);
});

test("Export completions preserve unrelated tab drafts, focused search, and inactive tabs", async () => {
  const draftUi = mountTranscripts();
  let finishDraft;
  draftUi.bridge.exportTranscript = () => new Promise((resolve) => { finishDraft = resolve; });
  const draftPending = draftUi.click("btn-copy-transcript-md");
  draftUi.tab("providers");
  draftUi.click("cc-toggle-add-prov");
  draftUi.input("f-prov-key", "draft-key");
  draftUi.focus("f-prov-key");
  const draftInput = draftUi.control("f-prov-key");
  finishDraft({ structuredContent: { count: 1, content: "done" } });
  await draftPending;
  assert.equal(draftUi.control("f-prov-key"), draftInput);
  assert.equal(draftUi.activeElement, draftInput);
  assert.equal(draftUi.control("f-prov-key").value, "draft-key");

  const searchUi = mountTranscripts();
  let finishSearch;
  searchUi.bridge.exportTranscript = () => new Promise((resolve) => { finishSearch = resolve; });
  const searchPending = searchUi.click("btn-copy-transcript-md");
  searchUi.input("cc-worker-search", "needle");
  const searchInput = searchUi.control("cc-worker-search");
  finishSearch({ structuredContent: { count: 1, content: "done" } });
  await searchPending;
  assert.equal(searchUi.control("cc-worker-search"), searchInput);
  assert.equal(searchUi.activeElement, searchInput);
  assert.equal(searchUi.control("cc-worker-search").value, "needle");

  const idleUi = mountTranscripts();
  let finishIdle;
  idleUi.bridge.exportTranscript = () => new Promise((resolve) => { finishIdle = resolve; });
  const idlePending = idleUi.click("btn-copy-transcript-md");
  idleUi.tab("threads");
  const idleRenders = idleUi.renders;
  finishIdle({ structuredContent: { count: 1, content: "done" } });
  await idlePending;
  assert.equal(idleUi.renders, idleRenders);

  const openUi = mountTranscripts();
  openUi.bridge.exportTranscript = async () => ({
    structuredContent: { count: 1, filePath: "/exports/a.md", bytes: 10 },
  });
  await openUi.click("btn-save-transcript-md");
  let finishOpen;
  openUi.bridge.openFileInAntigravity = () => new Promise((resolve) => { finishOpen = resolve; });
  const openPending = openUi.click("btn-open-exported-file");
  openUi.tab("threads");
  const openRenders = openUi.renders;
  finishOpen(false);
  await openPending;
  assert.equal(openUi.renders, openRenders);
});

test("Thread chain traversal follows parent and shared-thread hops transitively with cycle safety", async () => {
  const ui = mountConsole();
  ui.tab("workers");
  const tasks = [
    { taskId: "t1", cwd: "/work", createdAt: "2026-01-01T00:00:00Z", parentTaskId: "t2" },
    { taskId: "t2", cwd: "/work", createdAt: "2026-01-02T00:00:00Z", codexThreadId: "thread-1" },
    { taskId: "t3", cwd: "/work", createdAt: "2026-01-03T00:00:00Z", codexThreadId: "thread-1", parentTaskId: "t4" },
    { taskId: "t4", cwd: "/work", createdAt: "2026-01-04T00:00:00Z", parentTaskId: "t5" },
    { taskId: "t5", cwd: "/work", createdAt: "2026-01-05T00:00:00Z", codexThreadId: "thread-2" },
    { taskId: "t6", cwd: "/work", createdAt: "2026-01-06T00:00:00Z", codexThreadId: "thread-2", parentTaskId: "t7" },
    { taskId: "t7", cwd: "/work", createdAt: "2026-01-07T00:00:00Z", parentTaskId: "t4" },
    { taskId: "t8", cwd: "/other", createdAt: "2026-01-08T00:00:00Z", codexThreadId: "thread-3" },
  ];
  ui.snapshot({ tasks, selectedTaskId: "t1" });
  assert.match(ui.markup, /id="btn-copy-chain-md"[^>]*>Copy Thread Chain \(7\)</);
  let request;
  ui.bridge.exportTranscript = async (args) => {
    request = JSON.parse(JSON.stringify(args));
    return { structuredContent: { count: args.taskIds.length, content: "# chain" } };
  };
  await ui.click("btn-copy-chain-md");
  assert.deepEqual(request.taskIds, ["t1", "t2", "t3", "t4", "t5", "t6", "t7"]);
});

test("Thread chain caps to newest 50 while retaining an older selected task chronologically", async () => {
  const ui = mountConsole();
  ui.tab("workers");
  const tasks = Array.from({ length: 55 }, (_, index) => ({
    taskId: `task-${String(index).padStart(2, "0")}`,
    cwd: "/work",
    codexThreadId: "thread-big",
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
  }));
  ui.snapshot({ tasks, selectedTaskId: "task-00" });
  assert.match(ui.markup, /id="btn-copy-chain-md"[^>]*>Copy Thread Chain \(50\)</);
  let request;
  ui.bridge.exportTranscript = async (args) => {
    request = JSON.parse(JSON.stringify(args));
    return { structuredContent: { count: args.taskIds.length, content: "# chain" } };
  };
  await ui.click("btn-copy-chain-md");
  const expectedIds = [
    "task-00",
    ...Array.from({ length: 49 }, (_, index) => `task-${String(index + 6).padStart(2, "0")}`),
  ];
  assert.deepEqual(request.taskIds, expectedIds);
});

test("Session export isolates explicit session keys while retaining legacy cwd fallback", async () => {
  const ui = mountConsole();
  ui.tab("threads");
  const tasks = [
    { taskId: "b-old", sessionKey: "sess-b", cwd: "/shared", createdAt: "2026-01-01T00:00:00Z" },
    { taskId: "explicit-win", sessionKey: "d:/repo", cwd: "D:\\Repo", createdAt: "2026-01-06T00:00:00Z" },
    { taskId: "legacy-a", cwd: "/shared", createdAt: "2026-01-05T00:00:00Z" },
    { taskId: "a-new", sessionKey: "sess-a", cwd: "/shared", createdAt: "2026-01-03T00:00:00Z" },
    { taskId: "legacy-win", cwd: "D:\\Repo\\", createdAt: "2026-01-04T00:00:00Z" },
    { taskId: "a-old", sessionKey: "sess-a", cwd: "/shared", createdAt: "2026-01-02T00:00:00Z" },
  ];
  const sessions = [
    { key: "sess-a", sessionKey: "sess-a", cwd: "/shared", label: "A" },
    { key: "sess-b", sessionKey: "sess-b", cwd: "/shared", label: "B" },
    { key: "cwd-only", cwd: "d:/repo", label: "Repo" },
  ];
  ui.snapshot({ tasks, sessions });
  assert.match(ui.markup, /data-save-session-md="sess-a"[^>]*>Save Session \(3\)</);
  assert.match(ui.markup, /data-save-session-md="sess-b"[^>]*>Save Session \(2\)</);
  assert.match(ui.markup, /data-save-session-md="cwd-only"[^>]*>Save Session \(1\)</);

  let request;
  ui.bridge.exportTranscript = async (args) => {
    request = JSON.parse(JSON.stringify(args));
    return { structuredContent: { count: args.taskIds.length, filePath: "/exports/session.md", bytes: 10 } };
  };
  await ui.clickData("data-save-session-md", "sess-a");
  assert.deepEqual(request.taskIds, ["a-old", "a-new", "legacy-a"]);
  await ui.clickData("data-save-session-md", "sess-b");
  assert.deepEqual(request.taskIds, ["b-old", "legacy-a"]);
  await ui.clickData("data-save-session-md", "cwd-only");
  assert.deepEqual(request.taskIds, ["legacy-win"]);
});

test("Session export caps to the newest 50 tasks chronologically", async () => {
  const ui = mountConsole();
  ui.tab("threads");
  const tasks = Array.from({ length: 55 }, (_, index) => ({
    taskId: `sess-${String(index).padStart(2, "0")}`,
    sessionKey: "sess-big",
    cwd: "/big",
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
  })).reverse();
  ui.snapshot({
    tasks,
    sessions: [{ key: "sess-big", sessionKey: "sess-big", cwd: "/big" }],
  });
  assert.match(ui.markup, /data-save-session-md="sess-big"[^>]*>Save Session \(50\)</);
  let request;
  ui.bridge.exportTranscript = async (args) => {
    request = JSON.parse(JSON.stringify(args));
    return { structuredContent: { count: args.taskIds.length, filePath: "/exports/session.md", bytes: 10 } };
  };
  await ui.clickData("data-save-session-md", "sess-big");
  assert.deepEqual(
    request.taskIds,
    Array.from({ length: 50 }, (_, index) => `sess-${String(index + 5).padStart(2, "0")}`)
  );
});

test("Worker search highlights safely, reports match counts and clears all filters", () => {
  const ui = mountConsole();
  ui.tab("workers");
  ui.snapshot({ tasks: [
    {
      taskId: "a",
      title: "Fix [a-z]+ <script>alert(1)</script>",
      promptSummary: "Check [a-z]+ <script>alert(1)</script> and foo",
      status: "completed",
      sourceTool: "codex_review",
      createdAt: "2026-01-01T00:00:00Z",
    },
    { taskId: "b", title: "Other <b>bold</b>", promptSummary: "Other prompt", status: "running", sourceTool: "codex_ask", createdAt: "2026-01-02T00:00:00Z" },
    {
      taskId: "c",
      title: "Regex .*+?^${}()|[]\\ literal",
      promptSummary: "Regex .*+?^${}()|[]\\ literal",
      status: "completed",
      sourceTool: "codex_review",
      createdAt: "2026-01-03T00:00:00Z",
    },
  ] });
  assert.doesNotMatch(ui.markup, /id="cc-worker-filter-count"/);
  assert.doesNotMatch(ui.markup, /id="btn-clear-worker-filters"/);

  ui.input("cc-worker-search", "[a-z]+");
  assert.match(ui.markup, /<mark class="cc-hl">\[a-z\]\+<\/mark>/);
  assert.doesNotMatch(ui.markup, /<script>alert/);
  assert.match(ui.markup, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(ui.markup, /id="cc-worker-filter-count"[^>]*>1 \/ 3</);
  assert.ok(ui.control("btn-clear-worker-filters"));

  ui.input("cc-worker-search", "<script>");
  assert.match(ui.markup, /<mark class="cc-hl">&lt;script&gt;<\/mark>/);
  assert.doesNotMatch(ui.markup, /<script>/);
  assert.match(ui.markup, /id="cc-worker-filter-count"[^>]*>1 \/ 3</);

  ui.input("cc-worker-search", ".*+?^${}()|[]\\");
  assert.ok(ui.markup.includes('<mark class="cc-hl">.*+?^${}()|[]\\</mark>'));
  assert.match(ui.markup, /id="cc-worker-filter-count"[^>]*>1 \/ 3</);

  ui.input("cc-worker-search", "check");
  ui.change("task-tool-filter", "codex_review");
  ui.clickData("data-status-filter", "completed");
  assert.equal(ui.control("cc-worker-search").value, "check");
  assert.equal(ui.control("task-tool-filter").value, "codex_review");
  assert.match(ui.markup, /id="cc-worker-filter-count"[^>]*>1 \/ 3</);
  assert.ok(ui.control("btn-clear-worker-filters"));

  ui.click("btn-clear-worker-filters");
  assert.equal(ui.control("cc-worker-search").value, "");
  assert.equal(ui.control("task-tool-filter").value, "");
  assert.doesNotMatch(ui.markup, /id="cc-worker-filter-count"/);
  assert.doesNotMatch(ui.markup, /id="btn-clear-worker-filters"/);
  assert.match(ui.markup, /data-task-id="a"/);
  assert.match(ui.markup, /data-task-id="b"/);
  assert.match(ui.markup, /data-task-id="c"/);
  assert.match(ui.markup, /cc-prompt-preview">Check \[a-z\]\+ &lt;script&gt;/);

  const zhUi = mountConsole({ locale: "zh-CN" });
  zhUi.tab("workers");
  zhUi.snapshot({ tasks: [{ taskId: "z", title: "Zed" }] });
  zhUi.input("cc-worker-search", "zed");
  assert.match(zhUi.markup, /id="cc-worker-filter-count"[^>]*>1 \/ 1 匹配</);
  assert.match(zhUi.markup, /id="btn-clear-worker-filters"[^>]*>清空筛选</);
});

function mountSidebar({ clipboardAvailable = true, clipboardFails = false } = {}) {
  const sidebarScript = fs.readFileSync(path.join(__dirname, "../ui/sidebar.js"), "utf8");
  const controls = new Map();
  const taskChips = new Map();
  let emit;
  let activeElement = null;
  let renderCount = 0;
  let clipboardText = "";
  const root = {
    set innerHTML(markup) {
      renderCount += 1;
      controls.clear();
      taskChips.clear();
      for (const [, tag, id, attrs, inner] of markup.matchAll(/<(input|button|select|textarea)\b[^>]*\sid="([^"]+)"([^>]*)>(?:([\s\S]*?)<\/\1>)?/g)) {
        let value = attrs.match(/\bvalue="([^"]*)"/)?.[1] ?? "";
        if (tag === "textarea" && inner !== undefined) {
          value = inner.replace(/&quot;/g, '"').replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&");
        } else if (tag === "select" && inner !== undefined) {
          const selected = inner.match(/<option\b[^>]*\bvalue="([^"]*)"[^>]*\bselected\b/);
          value = selected ? selected[1] : "";
        }
        const control = {
          id,
          value,
          selectionStart: 0,
          selectionEnd: 0,
          selected: false,
          focus() { activeElement = control; },
          select() {
            this.selected = true;
            this.selectionStart = 0;
            this.selectionEnd = this.value.length;
          },
          setSelectionRange(start, end) {
            this.selectionStart = start;
            this.selectionEnd = end;
          },
          matches: () => true,
          closest: () => null,
        };
        controls.set(id, control);
      }
      for (const [, taskId] of markup.matchAll(/ data-select-task="([^"]+)"/g)) {
        taskChips.set(taskId, {
          getAttribute: (name) => name === "data-select-task" ? taskId : null,
          addEventListener(_type, handler) { this.click = handler; },
        });
      }
      this.markup = markup;
    },
    querySelectorAll(selector) {
      if (selector === "[data-select-task]") return [...taskChips.values()];
      return [];
    },
  };
  const bridge = {
    onEvent(fn) { emit = fn; },
    connect() {},
    setSelectedTaskId() {},
    getModels() {},
    getCapabilities: () => ({}),
    refresh() {},
    setCollabMode() {},
    setProvider() {},
    setModel: async () => null,
    checkUpdates: async () => null,
    clearFinished() {},
    cancelTask: async () => null,
    sendToChat: async () => true,
    exportTranscript: async () => null,
    openFileInAntigravity: async () => true,
  };
  const navigator = { language: "en" };
  if (clipboardAvailable) {
    navigator.clipboard = {
      writeText: async (value) => {
        if (clipboardFails) throw new Error("clipboard denied");
        clipboardText = value;
      },
    };
  }
  vm.runInNewContext(sidebarScript, {
    window: { CodexConductorBridge: bridge },
    navigator,
    document: {
      get activeElement() { return activeElement; },
      getElementById: (id) => id === "app" ? root : controls.get(id) || null,
    },
  });
  return {
    bridge,
    get markup() { return root.markup; },
    get renders() { return renderCount; },
    get clipboardText() { return clipboardText; },
    get activeElement() { return activeElement; },
    control: (id) => controls.get(id),
    click: (id) => controls.get(id).onclick(),
    clickTask: (taskId) => taskChips.get(taskId).click(),
    snapshot: (data) => emit({ type: "snapshot", data }),
    event: (evt) => emit(evt),
  };
}

test("Console HTML inline scripts compile cleanly with vm.Script", () => {
  const { buildConsoleHtml } = require("../src/ui-builder");
  const html = buildConsoleHtml();
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
  assert.equal(scripts.length, 3);
  scripts.forEach((source, index) => {
    assert.doesNotThrow(() => new vm.Script(source, { filename: `console-inline-${index}.js` }));
  });
});

test("Sidebar HTML inline scripts compile cleanly with vm.Script", () => {
  const { buildSidebarHtml } = require("../src/ui-builder");
  const html = buildSidebarHtml();
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
  assert.equal(scripts.length, 3);
  scripts.forEach((source, index) => {
    assert.doesNotThrow(() => new vm.Script(source, { filename: `sidebar-inline-${index}.js` }));
  });
  assert.match(scripts.at(-1), /sb-copy-transcript-md/);
});

test("Sidebar renders redacted and escaped invocation metadata with bilingual labels", () => {
  const ui = mountSidebar();
  const task = {
    taskId: "task_meta",
    title: "Audit",
    sourceTool: "codex_review",
    promptSummary: "Review <img src=x onerror=alert(1)> api_key=\"supersecret12345\" Bearer abcdefghijklmnopqrstuvwxyz",
    cwd: "/repo",
    invocationFiles: ["src/a.js", "src/b.js", "", null],
  };
  ui.snapshot({ tasks: [task], selectedTaskId: "task_meta", selectedTask: task });
  assert.match(ui.markup, /cs-source-tool[^>]*>codex_review</);
  assert.match(ui.markup, /cs-invocation-files[^>]*>2 files</);
  assert.match(ui.markup, /cs-prompt-preview[^>]*>Review &lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(ui.markup, /api_key=&quot;\[REDACTED\]&quot;/);
  assert.match(ui.markup, /Bearer \[REDACTED\]/);
  assert.doesNotMatch(ui.markup, /<img src=x|supersecret12345|abcdefghijklmnopqrstuvwxyz/);
  assert.match(ui.markup, /id="sb-copy-transcript-md" data-sb-export-copy="task_meta"[^>]*>Copy MD</);
  assert.match(ui.markup, /id="sb-save-transcript-md" data-sb-export-save="task_meta"[^>]*>Save MD</);

  ui.event({ type: "locale", locale: "zh-CN" });
  assert.match(ui.markup, /title="\u8c03\u7528\u5de5\u5177"/);
  assert.match(ui.markup, /cs-invocation-files[^>]*>2 \u6587\u4ef6</);
  assert.match(ui.markup, />\u590d\u5236 MD</);
  assert.match(ui.markup, />\u4fdd\u5b58 MD</);
  assert.doesNotMatch(ui.markup, /<img src=x|supersecret12345|abcdefghijklmnopqrstuvwxyz/);
});

test("Sidebar quick copy uses clipboard and falls back to focused escaped textarea during polling", async () => {
  const task = {
    taskId: "task_copy",
    title: "Copy",
    sourceTool: "codex_ask",
    promptSummary: "Prompt",
    cwd: "/repo",
    invocationFiles: [],
  };
  const snapshot = { tasks: [task], selectedTaskId: "task_copy", selectedTask: task };
  const content = "# Transcript\n</textarea><img src=x onerror=alert(1)>";

  const ui = mountSidebar();
  ui.snapshot(snapshot);
  let request;
  ui.bridge.exportTranscript = async (args) => {
    request = { ...args };
    return { structuredContent: { count: 1, content, truncated: true } };
  };
  await ui.click("sb-copy-transcript-md");
  assert.deepEqual(request, { action: "export", taskId: "task_copy", format: "markdown" });
  assert.equal(ui.clipboardText, content);
  assert.match(ui.markup, /Copied/);
  assert.match(ui.markup, /Content truncated\./);
  assert.equal(ui.control("sb-copy-fallback"), undefined);

  const fallbackUi = mountSidebar({ clipboardFails: true });
  fallbackUi.snapshot(snapshot);
  fallbackUi.bridge.exportTranscript = async () => ({ structuredContent: { count: 1, content, truncated: true } });
  await fallbackUi.click("sb-copy-transcript-md");
  const fallback = fallbackUi.control("sb-copy-fallback");
  assert.ok(fallback);
  assert.equal(fallback.value, content);
  assert.equal(fallback.selected, true);
  assert.equal(fallbackUi.activeElement, fallback);
  assert.match(fallbackUi.markup, /id="sb-copy-fallback" readonly/);
  assert.match(fallbackUi.markup, /&lt;\/textarea&gt;&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(fallbackUi.markup, /<img src=x/);
  assert.match(fallbackUi.markup, /Clipboard unavailable/);

  const rendersBeforePoll = fallbackUi.renders;
  fallbackUi.snapshot(snapshot);
  assert.equal(fallbackUi.renders, rendersBeforePoll);
  assert.equal(fallbackUi.control("sb-copy-fallback"), fallback);
  assert.equal(fallbackUi.activeElement, fallback);

  fallbackUi.click("cs-lang");
  assert.equal(fallbackUi.activeElement, fallbackUi.control("sb-copy-fallback"));
  assert.equal(fallbackUi.control("sb-copy-fallback").selectionStart, 0);
  assert.equal(fallbackUi.control("sb-copy-fallback").selectionEnd, content.length);
});

test("Sidebar quick save opens exported files and surfaces RPC and open failures", async () => {
  const task = {
    taskId: "task_save",
    title: "Save",
    sourceTool: "codex_dispatch",
    promptSummary: "Prompt",
    cwd: "/repo",
    invocationFiles: [],
  };
  const snapshot = { tasks: [task], selectedTaskId: "task_save", selectedTask: task };
  const ui = mountSidebar();
  ui.snapshot(snapshot);

  let request, opened;
  const filePath = "/exports/<task>&\".md";
  ui.bridge.exportTranscript = async (args) => {
    request = { ...args };
    return { structuredContent: { count: 1, filePath, bytes: 73 } };
  };
  ui.bridge.openFileInAntigravity = async (...args) => {
    opened = args;
    return true;
  };
  await ui.click("sb-save-transcript-md");
  assert.deepEqual(request, { action: "save", taskId: "task_save", format: "markdown" });
  assert.match(ui.markup, /&lt;task&gt;&amp;&quot;\.md/);
  assert.match(ui.markup, /73 bytes/);
  assert.match(ui.markup, /Saved/);
  assert.ok(ui.control("sb-open-exported-file"));
  await ui.click("sb-open-exported-file");
  assert.deepEqual(opened, [filePath, "/repo"]);

  ui.bridge.openFileInAntigravity = async () => false;
  await ui.click("sb-open-exported-file");
  assert.match(ui.markup, /Could not open exported file/);

  ui.bridge.exportTranscript = async () => null;
  await ui.click("sb-save-transcript-md");
  assert.match(ui.markup, /Server busy\. Try again\./);
  assert.equal(ui.control("sb-open-exported-file"), undefined);

  ui.bridge.exportTranscript = async () => ({
    isError: true,
    content: [{ type: "text", text: "<denied>&" }],
  });
  await ui.click("sb-copy-transcript-md");
  assert.match(ui.markup, /&lt;denied&gt;&amp;/);
  assert.doesNotMatch(ui.markup, /<denied>/);
  assert.match(ui.markup, /cs-export-status is-error/);
  assert.equal(ui.control("sb-copy-fallback"), undefined);

  ui.bridge.exportTranscript = async () => ({});
  await ui.click("sb-copy-transcript-md");
  assert.match(ui.markup, /Transcript request failed/);
});

test("Superseding chain and session copy requests never overwrite newer clipboard content", async () => {
  const chainUi = mountConsole();
  chainUi.tab("workers");
  chainUi.snapshot({
    tasks: [
      { taskId: "chain-a", cwd: "/work", createdAt: "2026-01-01T00:00:00Z" },
      { taskId: "chain-b", cwd: "/work", createdAt: "2026-01-02T00:00:00Z", parentTaskId: "chain-a" },
    ],
    selectedTaskId: "chain-b",
  });
  const chainPending = [];
  chainUi.bridge.exportTranscript = (args) => new Promise((resolve) => chainPending.push({ args, resolve }));
  const firstChain = chainUi.click("btn-copy-chain-md");
  const secondChain = chainUi.click("btn-copy-chain-md");
  assert.equal(chainPending.length, 2);
  chainPending[1].resolve({ structuredContent: { count: 2, content: "# newest chain" } });
  await secondChain;
  assert.equal(chainUi.clipboardText, "# newest chain");
  chainPending[0].resolve({ structuredContent: { count: 2, content: "# stale chain" } });
  await firstChain;
  assert.equal(chainUi.clipboardText, "# newest chain");
  assert.match(chainUi.markup, /Copied/);

  const sessionUi = mountConsole();
  sessionUi.tab("threads");
  sessionUi.snapshot({
    tasks: [
      { taskId: "sup-1", sessionKey: "sess-sup", cwd: "/work", createdAt: "2026-01-01T00:00:00Z" },
      { taskId: "sup-2", sessionKey: "sess-sup", cwd: "/work", createdAt: "2026-01-02T00:00:00Z" },
    ],
    sessions: [{ key: "sess-sup", sessionKey: "sess-sup", cwd: "/work", label: "Sup" }],
  });
  const sessionPending = [];
  sessionUi.bridge.exportTranscript = (args) => new Promise((resolve) => sessionPending.push({ args, resolve }));
  const firstSession = sessionUi.clickData("data-export-session-md", "sess-sup");
  const secondSession = sessionUi.clickData("data-export-session-md", "sess-sup");
  assert.equal(sessionPending.length, 2);
  sessionPending[1].resolve({ structuredContent: { count: 2, content: "# newest session" } });
  await secondSession;
  assert.equal(sessionUi.clipboardText, "# newest session");
  sessionPending[0].resolve({ structuredContent: { count: 2, content: "# stale session" } });
  await firstSession;
  assert.equal(sessionUi.clipboardText, "# newest session");
  assert.match(sessionUi.markup, /Copied/);
});

test("Cross-scope console copy never overwrites a newer batch clipboard copy", async () => {
  const ui = mountTranscripts();
  const requests = [];
  ui.bridge.exportTranscript = (args) => new Promise((resolve) => requests.push({ args, resolve }));
  const singleCopy = ui.click("btn-copy-transcript-md");
  const batchCopy = ui.click("btn-export-filtered-md");
  assert.equal(requests.length, 2);
  requests[1].resolve({ structuredContent: { count: 2, content: "# NEWER batch" } });
  await batchCopy;
  assert.equal(ui.clipboardText, "# NEWER batch");
  requests[0].resolve({ structuredContent: { count: 1, content: "# OLDER single" } });
  await singleCopy;
  assert.equal(ui.clipboardText, "# NEWER batch");
});

test("Superseded single-task copy clears stale pending status after batch copy finishes", async () => {
  const ui = mountTranscripts();
  const requests = [];
  ui.bridge.exportTranscript = (args) => new Promise((resolve) => requests.push({ args, resolve }));
  const singleCopy = ui.click("btn-copy-transcript-md");
  assert.match(ui.markup, /id="transcript-export-status"[\s\S]*?Loading…/);
  const batchCopy = ui.click("btn-export-filtered-md");
  assert.equal(requests.length, 2);
  assert.match(ui.markup, /id="batch-export-status"[\s\S]*?Loading…/);
  requests[1].resolve({ structuredContent: { count: 2, content: "# NEWER batch" } });
  await batchCopy;
  assert.equal(ui.clipboardText, "# NEWER batch");
  requests[0].resolve({ structuredContent: { count: 1, content: "# OLDER single" } });
  await singleCopy;
  assert.equal(ui.clipboardText, "# NEWER batch");
  const singleStatus = ui.markup.match(/<div id="transcript-export-status"[^>]*>([\s\S]*?)<\/div>/)?.[1] || "";
  assert.doesNotMatch(singleStatus, /Loading|加载中|Copied|Export exceeds/);
  assert.match(ui.markup, /id="batch-export-status"[\s\S]*?Copied/);
});

test("Sidebar thread copy supersedes an older pending transcript copy", async () => {
  const task = {
    taskId: "sb-thread",
    title: "Thread copy",
    sourceTool: "codex_ask",
    promptSummary: "Prompt",
    cwd: "/repo",
    codexThreadId: "thread-NEW",
  };
  const ui = mountSidebar();
  ui.snapshot({ tasks: [task], selectedTaskId: task.taskId, selectedTask: task });
  let resolveTranscript;
  ui.bridge.exportTranscript = () => new Promise((resolve) => { resolveTranscript = resolve; });
  const transcriptCopy = ui.click("sb-copy-transcript-md");
  ui.click("cs-copy-thread");
  assert.equal(ui.clipboardText, "thread-NEW");
  resolveTranscript({ structuredContent: { count: 1, content: "# OLDER transcript" } });
  await transcriptCopy;
  assert.equal(ui.clipboardText, "thread-NEW");
});

test("Sidebar thread copy clears stale pending transcript export status", async () => {
  const task = {
    taskId: "sb-thread-clear",
    title: "Thread copy status",
    sourceTool: "codex_ask",
    promptSummary: "Prompt",
    cwd: "/repo",
    codexThreadId: "thread-NEW",
  };
  const ui = mountSidebar();
  ui.snapshot({ tasks: [task], selectedTaskId: task.taskId, selectedTask: task });
  let resolveTranscript;
  ui.bridge.exportTranscript = () => new Promise((resolve) => { resolveTranscript = resolve; });
  const transcriptCopy = ui.click("sb-copy-transcript-md");
  assert.match(ui.markup, /id="sb-export-status"[\s\S]*?Exporting/);
  ui.click("cs-copy-thread");
  assert.equal(ui.clipboardText, "thread-NEW");
  assert.doesNotMatch(ui.markup, /id="sb-export-status"/);
  resolveTranscript({ structuredContent: { count: 1, content: "# OLDER transcript" } });
  await transcriptCopy;
  assert.equal(ui.clipboardText, "thread-NEW");
  assert.doesNotMatch(ui.markup, /id="sb-export-status"/);
  assert.doesNotMatch(ui.markup, /Exporting|导出中/);
});

test("Session rows render distinct Copy and Save buttons with separate actions", async () => {
  const ui = mountConsole();
  ui.tab("threads");
  ui.snapshot({
    tasks: [
      { taskId: "dup-1", sessionKey: "sess-dup", cwd: "/work", createdAt: "2026-01-01T00:00:00Z" },
      { taskId: "dup-2", sessionKey: "sess-dup", cwd: "/work", createdAt: "2026-01-02T00:00:00Z" },
    ],
    sessions: [{ key: "sess-dup", sessionKey: "sess-dup", cwd: "/work", label: "Dup" }],
  });
  assert.match(ui.markup, /<button[^>]*data-export-session-md="sess-dup"[^>]*>Copy Session \(2\)<\/button>/);
  assert.match(ui.markup, /<button[^>]*data-save-session-md="sess-dup"[^>]*>Save Session \(2\)<\/button>/);
  const requests = [];
  ui.bridge.exportTranscript = async (args) => {
    requests.push(JSON.parse(JSON.stringify(args)));
    return { structuredContent: { count: 2, content: "# copied session" } };
  };
  await ui.clickData("data-export-session-md", "sess-dup");
  assert.deepEqual(requests[0], { action: "export", taskIds: ["dup-1", "dup-2"], limit: 2, format: "markdown", includeEvents: true });
  assert.equal(ui.clipboardText, "# copied session");
  assert.match(ui.markup, /id="session-export-status"[^>]*>[\s\S]*?Copied/);
  ui.bridge.exportTranscript = async (args) => {
    requests.push(JSON.parse(JSON.stringify(args)));
    return { structuredContent: { count: 2, filePath: "/exports/dup.md", bytes: 77 } };
  };
  await ui.clickData("data-save-session-md", "sess-dup");
  assert.equal(requests[1].action, "save");
  assert.match(ui.markup, /\/exports\/dup\.md/);
});

test("Export paths reject empty counts and render localized missing-task notices", async () => {
  const ui = mountTranscripts();
  ui.bridge.exportTranscript = async () => ({
    structuredContent: { count: 0, content: "should not copy", filePath: "/empty.md", bytes: 1 },
  });
  await ui.click("btn-copy-transcript-md");
  assert.equal(ui.clipboardText, "");
  assert.match(ui.markup, /No tasks matched this export\./);
  assert.doesNotMatch(ui.markup, /Copied/);
  await ui.click("btn-save-transcript-md");
  assert.match(ui.markup, /No tasks matched this export\./);
  assert.equal(ui.control("btn-open-exported-file"), undefined);

  const missingUi = mountTranscripts();
  missingUi.bridge.exportTranscript = async () => ({
    structuredContent: { count: 1, missingTaskIds: ["b", "c"], content: "# partial" },
  });
  await missingUi.click("btn-copy-transcript-md");
  assert.equal(missingUi.clipboardText, "# partial");
  assert.match(missingUi.markup, /2 task\(s\) missing\/omitted/);

  const zhUi = mountConsole({ locale: "zh-CN" });
  zhUi.tab("threads");
  zhUi.snapshot({
    tasks: [
      { taskId: "s-m1", sessionKey: "sess-miss", cwd: "/work", createdAt: "2026-01-01T00:00:00Z" },
      { taskId: "s-m2", sessionKey: "sess-miss", cwd: "/work", createdAt: "2026-01-02T00:00:00Z" },
    ],
    sessions: [{ key: "sess-miss", sessionKey: "sess-miss", cwd: "/work", label: "Miss" }],
  });
  assert.match(zhUi.markup, /data-export-session-md="sess-miss"[^>]*>复制会话 \(2\)</);
  assert.match(zhUi.markup, /data-save-session-md="sess-miss"[^>]*>保存会话 \(2\)</);
  zhUi.bridge.exportTranscript = async () => ({
    structuredContent: { count: 1, missingTaskIds: ["s-m2"], content: "# 部分" },
  });
  await zhUi.clickData("data-export-session-md", "sess-miss");
  assert.match(zhUi.markup, /缺失 1 条任务/);

  const sidebarUi = mountSidebar();
  const task = { taskId: "sb-empty", title: "Empty", sourceTool: "codex_ask", promptSummary: "P", cwd: "/repo" };
  sidebarUi.snapshot({ tasks: [task], selectedTaskId: "sb-empty", selectedTask: task });
  sidebarUi.bridge.exportTranscript = async () => ({
    structuredContent: { count: 0, content: "nope", filePath: "/nope.md" },
  });
  await sidebarUi.click("sb-copy-transcript-md");
  assert.equal(sidebarUi.clipboardText, "");
  assert.match(sidebarUi.markup, /No tasks matched this export\./);
  assert.doesNotMatch(sidebarUi.markup, /Copied/);
  await sidebarUi.click("sb-save-transcript-md");
  assert.match(sidebarUi.markup, /No tasks matched this export\./);
  assert.equal(sidebarUi.control("sb-open-exported-file"), undefined);
  sidebarUi.bridge.exportTranscript = async () => ({
    structuredContent: { count: 1, missingTaskIds: ["x", "y"], content: "partial sidebar" },
  });
  await sidebarUi.click("sb-copy-transcript-md");
  assert.match(sidebarUi.markup, /2 task\(s\) missing\/omitted/);
});

test("Worker search highlighting is Unicode-safe for Turkish casing and surrogate pairs", () => {
  const ui = mountConsole();
  ui.tab("workers");
  ui.snapshot({
    tasks: [
      { taskId: "tr-1", title: "İİabcİdef", status: "completed", createdAt: "2026-01-01T00:00:00Z" },
      { taskId: "tr-2", title: "İstanbul", status: "completed", createdAt: "2026-01-02T00:00:00Z" },
      { taskId: "emoji-1", title: "😀İdef😀", status: "completed", createdAt: "2026-01-03T00:00:00Z" },
    ],
  });
  ui.input("cc-worker-search", "def");
  assert.match(ui.markup, /<span class="cc-task-title">İİabcİ<mark class="cc-hl">def<\/mark><\/span>/);
  assert.match(ui.markup, /<span class="cc-task-title">😀İ<mark class="cc-hl">def<\/mark>😀<\/span>/);
  assert.doesNotMatch(ui.markup, /\uFFFD/);

  ui.input("cc-worker-search", "stanbul");
  assert.match(ui.markup, /<span class="cc-task-title">İ<mark class="cc-hl">stanbul<\/mark><\/span>/);

  ui.input("cc-worker-search", "😀");
  assert.ok(ui.markup.includes('<mark class="cc-hl">😀</mark>'));
  assert.doesNotMatch(ui.markup, /<mark class="cc-hl">[\uD800-\uDBFF]<\/mark>/);
});

test("Sidebar task switch mid-flight clears export status and prevents stale clipboard writes", async () => {
  const taskA = { taskId: "sb-a", title: "Task A", sourceTool: "codex_ask", promptSummary: "A", cwd: "/repo" };
  const taskB = { taskId: "sb-b", title: "Task B", sourceTool: "codex_ask", promptSummary: "B", cwd: "/repo" };
  const ui = mountSidebar();
  ui.snapshot({ tasks: [taskA, taskB], selectedTaskId: "sb-a", selectedTask: taskA });
  let resolveA;
  ui.bridge.exportTranscript = () => new Promise((resolve) => { resolveA = resolve; });
  const pending = ui.click("sb-copy-transcript-md");
  assert.match(ui.markup, /id="sb-export-status"[^>]*>[\s\S]*?Exporting/);
  ui.clickTask("sb-b");
  assert.doesNotMatch(ui.markup, /id="sb-export-status"/);
  resolveA({ structuredContent: { count: 1, content: "# stale task A" } });
  await pending;
  assert.equal(ui.clipboardText, "");
  assert.doesNotMatch(ui.markup, /id="sb-export-status"/);
  assert.doesNotMatch(ui.markup, /stale task A/);
});

test("Session task collection normalizes Windows drive roots, UNC paths, and POSIX paths", () => {
  const ui = mountConsole();
  ui.tab("threads");
  ui.snapshot({
    tasks: [
      { taskId: "win-root-1", cwd: "C:\\", createdAt: "2026-01-01T00:00:00Z" },
      { taskId: "win-root-2", cwd: "c:/", createdAt: "2026-01-02T00:00:00Z" },
      { taskId: "unc-1", cwd: "\\\\NAS\\Share\\Repo\\", createdAt: "2026-01-03T00:00:00Z" },
      { taskId: "unc-2", cwd: "//nas/share/repo", createdAt: "2026-01-04T00:00:00Z" },
      { taskId: "posix-1", cwd: "/home/user/repo/", createdAt: "2026-01-05T00:00:00Z" },
      { taskId: "posix-2", cwd: "/home/user/repo", createdAt: "2026-01-06T00:00:00Z" },
    ],
    sessions: [
      { key: "win-root", cwd: "C:\\", label: "Win" },
      { key: "unc", cwd: "//NAS/Share/Repo", label: "UNC" },
      { key: "posix", cwd: "/home/user/repo/", label: "Posix" },
    ],
  });
  assert.match(ui.markup, /data-save-session-md="win-root"[^>]*>Save Session \(2\)</);
  assert.match(ui.markup, /data-save-session-md="unc"[^>]*>Save Session \(2\)</);
  assert.match(ui.markup, /data-save-session-md="posix"[^>]*>Save Session \(2\)</);

  const sidebarUi = mountSidebar();
  const uncTask = { taskId: "sb-unc", title: "UNC", cwd: "\\\\NAS\\Share\\Repo\\", sourceTool: "codex_ask", promptSummary: "P" };
  sidebarUi.snapshot({
    tasks: [uncTask],
    sessions: [{ key: "//nas/share/repo", cwd: "//nas/share/repo", goal: "UNC goal" }],
    selectedTaskId: "sb-unc",
    selectedTask: uncTask,
  });
  assert.match(sidebarUi.markup, /UNC goal/);
});

test("Polling guard skips re-render while the tool filter control is focused", () => {
  const ui = mountTranscripts();
  const snapshot = { tasks: [{ taskId: "a", sourceTool: "codex_ask", title: "A" }] };
  ui.snapshot(snapshot);
  ui.focus("task-tool-filter");
  const rendersBefore = ui.renders;
  const control = ui.control("task-tool-filter");
  ui.snapshot(snapshot);
  assert.equal(ui.renders, rendersBefore);
  assert.equal(ui.control("task-tool-filter"), control);
});

test("Transcript cache invalidates when a cached running task changes status", async () => {
  const ui = mountConsole();
  ui.tab("workers");
  const running = { taskId: "cache-a", title: "Cache", status: "running", promptSummary: "running summary", cwd: "/work" };
  ui.snapshot({ tasks: [running], selectedTaskId: "cache-a" });
  let calls = 0;
  ui.bridge.exportTranscript = async ({ taskId }) => {
    calls += 1;
    const rawPrompt = calls === 1 ? "running raw" : (calls === 2 ? "completed raw" : "final raw");
    return { structuredContent: { transcript: { taskId, invocation: { rawPrompt } } } };
  };
  await ui.click("btn-inspect-invocation");
  assert.equal(calls, 1);
  assert.match(ui.markup, /running raw/);

  ui.snapshot({ tasks: [{ ...running, status: "completed", promptSummary: "completed summary" }], selectedTaskId: "cache-a" });
  assert.doesNotMatch(ui.markup, /running raw/);
  await ui.click("btn-inspect-invocation");
  assert.equal(calls, 2);
  assert.match(ui.markup, /completed raw/);

  ui.snapshot({ tasks: [{ ...running, status: "failed", promptSummary: "failed summary" }], selectedTaskId: "cache-a" });
  await ui.click("btn-copy-raw-prompt");
  assert.equal(calls, 3);
  assert.equal(ui.clipboardText, "final raw");
});

test("Include events toggles sync across tabs and propagate includeEvents to all console exports", async () => {
  const ui = mountConsole();
  ui.tab("workers");
  const tasks = [
    { taskId: "t1", title: "Parent", cwd: "/work", createdAt: "2026-01-01T00:00:00Z", sessionKey: "sess-1" },
    { taskId: "t2", title: "Child", parentTaskId: "t1", cwd: "/work", createdAt: "2026-01-02T00:00:00Z", sessionKey: "sess-1" },
  ];
  const sessions = [{ key: "sess-1", sessionKey: "sess-1", cwd: "/work", label: "Work" }];
  ui.snapshot({ tasks, sessions, selectedTaskId: "t2" });
  assert.match(ui.markup, /id="cc-export-include-events"[^>]*\bchecked\b/);
  assert.equal(ui.control("cc-export-include-events").checked, true);

  const requests = [];
  ui.bridge.exportTranscript = async (args) => {
    requests.push(JSON.parse(JSON.stringify(args)));
    const count = args.taskIds ? args.taskIds.length : 1;
    return args.action === "save"
      ? { structuredContent: { count, filePath: "/exports/out.md", bytes: 10 } }
      : { structuredContent: { count, content: "# out" } };
  };

  ui.check("cc-export-include-events", false);
  await ui.click("btn-copy-transcript-md");
  await ui.click("btn-save-transcript-json");
  await ui.click("btn-export-filtered-md");
  await ui.click("btn-save-filtered-md");
  await ui.click("btn-copy-chain-md");
  await ui.click("btn-save-chain-md");
  assert.deepEqual(requests[0], { action: "export", taskId: "t2", format: "markdown", includeEvents: false });
  assert.deepEqual(requests[1], { action: "save", taskId: "t2", format: "json", includeEvents: false });
  assert.deepEqual(requests[2], { action: "export", taskIds: ["t1", "t2"], limit: 2, format: "markdown", includeEvents: false });
  assert.deepEqual(requests[3], { action: "save", taskIds: ["t1", "t2"], limit: 2, format: "markdown", includeEvents: false });
  assert.deepEqual(requests[4], { action: "export", taskIds: ["t1", "t2"], limit: 2, format: "markdown", includeEvents: false });
  assert.deepEqual(requests[5], { action: "save", taskIds: ["t1", "t2"], limit: 2, format: "markdown", includeEvents: false });

  ui.tab("threads");
  assert.doesNotMatch(ui.markup, /id="cc-session-export-include-events"[^>]*\bchecked\b/);
  assert.equal(ui.control("cc-session-export-include-events").checked, false);
  await ui.clickData("data-export-session-md", "sess-1");
  await ui.clickData("data-save-session-md", "sess-1");
  assert.deepEqual(requests[6], { action: "export", taskIds: ["t1", "t2"], limit: 2, format: "markdown", includeEvents: false });
  assert.deepEqual(requests[7], { action: "save", taskIds: ["t1", "t2"], limit: 2, format: "markdown", includeEvents: false });

  ui.check("cc-session-export-include-events", true);
  ui.tab("workers");
  assert.match(ui.markup, /id="cc-export-include-events"[^>]*\bchecked\b/);
  assert.equal(ui.control("cc-export-include-events").checked, true);
  await ui.click("btn-save-transcript-md");
  assert.deepEqual(requests[8], { action: "save", taskId: "t2", format: "markdown", includeEvents: true });

  const threadsUi = mountConsole();
  threadsUi.tab("threads");
  threadsUi.snapshot({ tasks, sessions });
  assert.match(threadsUi.markup, /id="cc-session-export-include-events"[^>]*\bchecked\b/);
  assert.equal(threadsUi.control("cc-session-export-include-events").checked, true);
});

test("Console localizes EXPORT_TOO_LARGE and retries single saves without events", async () => {
  const ui = mountTranscripts();
  const requests = [];
  let fail = true;
  ui.bridge.exportTranscript = async (args) => {
    requests.push(JSON.parse(JSON.stringify(args)));
    if (fail) {
      return {
        isError: true,
        content: [{ type: "text", text: "Error: Export exceeds 16 MiB. Select fewer tasks or omit events." }],
        structuredContent: {
          code: "EXPORT_TOO_LARGE", action: "save", format: "markdown",
          maxBytes: 16 * 1024 * 1024, includeEvents: args.includeEvents !== false,
        },
      };
    }
    return { structuredContent: { count: 1, filePath: "/exports/ok.md", bytes: 10 } };
  };

  await ui.click("btn-save-transcript-md");
  assert.deepEqual(requests[0], { action: "save", taskId: "a", format: "markdown", includeEvents: true });
  assert.match(ui.markup, /Export exceeds 16 MiB\. Select fewer tasks or retry without events\./);
  assert.match(ui.markup, /data-retry-no-events="single"[^>]*>Retry without events</);
  fail = false;
  await ui.clickData("data-retry-no-events", "single");
  assert.deepEqual(requests[1], { action: "save", taskId: "a", format: "markdown", includeEvents: false });
  assert.doesNotMatch(ui.markup, /data-retry-no-events/);
  assert.match(ui.markup, /Saved/);

  fail = true;
  ui.check("cc-export-include-events", false);
  await ui.click("btn-save-transcript-md");
  assert.deepEqual(requests[2], { action: "save", taskId: "a", format: "markdown", includeEvents: false });
  assert.match(ui.markup, /Export exceeds 16 MiB\. Select fewer tasks\./);
  assert.doesNotMatch(ui.markup, /data-retry-no-events/);

  const fallbackUi = mountTranscripts();
  fallbackUi.bridge.exportTranscript = async () => ({
    isError: true,
    content: [{ type: "text", text: "Error: Export exceeds 16 MiB. Select fewer tasks or omit events." }],
  });
  await fallbackUi.click("btn-save-transcript-json");
  assert.match(fallbackUi.markup, /Export exceeds 16 MiB\. Select fewer tasks or retry without events\./);
  assert.ok(fallbackUi.markup.includes('data-retry-no-events="single"'));

  const zhUi = mountConsole({ locale: "zh-CN" });
  zhUi.tab("workers");
  zhUi.snapshot({ tasks: [{ taskId: "z", sourceTool: "codex_ask", promptSummary: "P", cwd: "/work" }], selectedTaskId: "z" });
  const zhRequests = [];
  let zhFail = true;
  zhUi.bridge.exportTranscript = async (args) => {
    zhRequests.push(JSON.parse(JSON.stringify(args)));
    if (zhFail) {
      return {
        isError: true,
        content: [{ type: "text", text: "Error: Export exceeds 16 MiB. Select fewer tasks or omit events." }],
        structuredContent: { code: "EXPORT_TOO_LARGE", action: "save", format: "markdown", maxBytes: 16 * 1024 * 1024 },
      };
    }
    return { structuredContent: { count: 1, filePath: "/exports/zh.md", bytes: 5 } };
  };
  await zhUi.click("btn-save-transcript-md");
  assert.match(zhUi.markup, /导出超过 16 MiB，请减少任务数或点击「不含事件重试」。/);
  assert.match(zhUi.markup, /data-retry-no-events="single"[^>]*>不含事件重试</);
  zhFail = false;
  await zhUi.clickData("data-retry-no-events", "single");
  assert.equal(zhRequests[1].includeEvents, false);
  assert.doesNotMatch(zhUi.markup, /data-retry-no-events/);

  zhFail = true;
  zhUi.check("cc-export-include-events", false);
  await zhUi.click("btn-save-transcript-md");
  assert.match(zhUi.markup, /导出超过 16 MiB，请减少任务数后再试。/);
  assert.doesNotMatch(zhUi.markup, /data-retry-no-events/);
});

test("Retry without events preserves exact batch, chain, and session task IDs", async () => {
  const ui = mountTranscripts();
  const requests = [];
  let mode = "fail";
  const tooLarge = {
    isError: true,
    content: [{ type: "text", text: "Error: Export exceeds 16 MiB. Select fewer tasks or omit events." }],
    structuredContent: { code: "EXPORT_TOO_LARGE", action: "save", format: "markdown", maxBytes: 16 * 1024 * 1024 },
  };
  ui.bridge.exportTranscript = async (args) => {
    requests.push(JSON.parse(JSON.stringify(args)));
    if (mode === "fail") return tooLarge;
    return { structuredContent: { count: args.taskIds ? args.taskIds.length : 1, filePath: "/exports/out.md", bytes: 9 } };
  };
  await ui.click("btn-save-filtered-md");
  assert.deepEqual(requests[0], { action: "save", taskIds: ["a", "b"], limit: 2, format: "markdown", includeEvents: true });
  ui.change("task-tool-filter", "codex_review");
  assert.match(ui.markup, /data-retry-no-events="batch"/);
  mode = "ok";
  await ui.clickData("data-retry-no-events", "batch");
  assert.deepEqual(requests[1], { action: "save", taskIds: ["a", "b"], limit: 2, format: "markdown", includeEvents: false });
  assert.doesNotMatch(ui.markup, /data-retry-no-events="batch"/);

  const chainUi = mountConsole();
  chainUi.tab("workers");
  chainUi.snapshot({
    tasks: [
      { taskId: "c1", cwd: "/work", createdAt: "2026-01-01T00:00:00Z" },
      { taskId: "c2", parentTaskId: "c1", cwd: "/work", createdAt: "2026-01-02T00:00:00Z" },
      { taskId: "c3", parentTaskId: "c2", cwd: "/work", createdAt: "2026-01-03T00:00:00Z" },
    ],
    selectedTaskId: "c3",
  });
  let chainMode = "fail";
  const chainRequests = [];
  chainUi.bridge.exportTranscript = async (args) => {
    chainRequests.push(JSON.parse(JSON.stringify(args)));
    if (chainMode === "fail") return tooLarge;
    return { structuredContent: { count: args.taskIds.length, filePath: "/exports/chain.md", bytes: 12 } };
  };
  await chainUi.click("btn-save-chain-md");
  assert.deepEqual(chainRequests[0], { action: "save", taskIds: ["c1", "c2", "c3"], limit: 3, format: "markdown", includeEvents: true });
  chainUi.snapshot({
    tasks: [
      { taskId: "c0", cwd: "/work", createdAt: "2026-01-04T00:00:00Z" },
      { taskId: "c3", parentTaskId: "c0", cwd: "/work", createdAt: "2026-01-05T00:00:00Z" },
    ],
    selectedTaskId: "c3",
  });
  assert.match(chainUi.markup, /data-retry-no-events="chain"/);
  chainMode = "ok";
  await chainUi.clickData("data-retry-no-events", "chain");
  assert.deepEqual(chainRequests[1], { action: "save", taskIds: ["c1", "c2", "c3"], limit: 3, format: "markdown", includeEvents: false });
  assert.doesNotMatch(chainUi.markup, /data-retry-no-events="chain"/);

  const sessionUi = mountConsole();
  sessionUi.tab("threads");
  sessionUi.snapshot({
    tasks: [
      { taskId: "s1", sessionKey: "sess-x", cwd: "/work", createdAt: "2026-01-01T00:00:00Z" },
      { taskId: "s2", sessionKey: "sess-x", cwd: "/work", createdAt: "2026-01-02T00:00:00Z" },
    ],
    sessions: [{ key: "sess-x", sessionKey: "sess-x", cwd: "/work", label: "X" }],
  });
  let sessionMode = "fail";
  const sessionRequests = [];
  sessionUi.bridge.exportTranscript = async (args) => {
    sessionRequests.push(JSON.parse(JSON.stringify(args)));
    if (sessionMode === "fail") return tooLarge;
    return { structuredContent: { count: args.taskIds.length, filePath: "/exports/session.md", bytes: 15 } };
  };
  await sessionUi.clickData("data-save-session-md", "sess-x");
  assert.deepEqual(sessionRequests[0], { action: "save", taskIds: ["s1", "s2"], limit: 2, format: "markdown", includeEvents: true });
  sessionUi.snapshot({
    tasks: [
      { taskId: "s1", sessionKey: "sess-x", cwd: "/work", createdAt: "2026-01-01T00:00:00Z" },
      { taskId: "s3", sessionKey: "sess-x", cwd: "/work", createdAt: "2026-01-03T00:00:00Z" },
    ],
    sessions: [{ key: "sess-x", sessionKey: "sess-x", cwd: "/work", label: "X" }],
  });
  assert.match(sessionUi.markup, /data-retry-no-events="session"/);
  sessionMode = "ok";
  await sessionUi.clickData("data-retry-no-events", "session");
  assert.deepEqual(sessionRequests[1], { action: "save", taskIds: ["s1", "s2"], limit: 2, format: "markdown", includeEvents: false });
  assert.doesNotMatch(sessionUi.markup, /data-retry-no-events="session"/);
});

test("Sidebar localizes EXPORT_TOO_LARGE and retries saves without events", async () => {
  const task = { taskId: "sb_big", title: "Big", sourceTool: "codex_dispatch", promptSummary: "P", cwd: "/repo", invocationFiles: [] };
  const snapshot = { tasks: [task], selectedTaskId: "sb_big", selectedTask: task };
  const ui = mountSidebar();
  ui.snapshot(snapshot);
  const requests = [];
  let phase = "fail";
  ui.bridge.exportTranscript = async (args) => {
    requests.push(JSON.parse(JSON.stringify(args)));
    if (phase === "fail" || phase === "fail-no-events") {
      return {
        isError: true,
        content: [{ type: "text", text: "Error: Export exceeds 16 MiB. Select fewer tasks or omit events." }],
        structuredContent: {
          code: "EXPORT_TOO_LARGE", action: "save", format: "markdown",
          maxBytes: 16 * 1024 * 1024, includeEvents: phase === "fail",
        },
      };
    }
    return { structuredContent: { count: 1, filePath: "/exports/sb.md", bytes: 8 } };
  };
  await ui.click("sb-save-transcript-md");
  assert.deepEqual(requests[0], { action: "save", taskId: "sb_big", format: "markdown" });
  assert.match(ui.markup, /Export exceeds 16 MiB\. Select fewer tasks or retry without events\./);
  assert.match(ui.markup, /id="sb-retry-no-events"[^>]*>Retry without events</);
  phase = "fail-no-events";
  await ui.click("sb-retry-no-events");
  assert.deepEqual(requests[1], { action: "save", taskId: "sb_big", format: "markdown", includeEvents: false });
  assert.match(ui.markup, /Export exceeds 16 MiB\. Select fewer tasks\./);
  assert.doesNotMatch(ui.markup, /id="sb-retry-no-events"/);
  phase = "ok";
  await ui.click("sb-save-transcript-md");
  assert.deepEqual(requests[2], { action: "save", taskId: "sb_big", format: "markdown" });
  assert.match(ui.markup, /Saved/);
  assert.doesNotMatch(ui.markup, /id="sb-retry-no-events"/);

  const zhUi = mountSidebar();
  zhUi.snapshot(snapshot);
  zhUi.event({ type: "locale", locale: "zh-CN" });
  zhUi.bridge.exportTranscript = async () => ({
    isError: true,
    content: [{ type: "text", text: "Error: Export exceeds 16 MiB. Select fewer tasks or omit events." }],
    structuredContent: { code: "EXPORT_TOO_LARGE", maxBytes: 16 * 1024 * 1024 },
  });
  await zhUi.click("sb-save-transcript-md");
  assert.match(zhUi.markup, /导出超过 16 MiB，请减少任务数或点击「不含事件重试」。/);
  assert.match(zhUi.markup, /id="sb-retry-no-events"[^>]*>不含事件重试</);
});

test("EXPORT_TOO_LARGE message and retry label follow runtime language toggles", async () => {
  const tooLarge = {
    isError: true,
    content: [{ type: "text", text: "Error: Export exceeds 16 MiB. Select fewer tasks or omit events." }],
    structuredContent: {
      code: "EXPORT_TOO_LARGE", action: "save", format: "markdown",
      maxBytes: 16 * 1024 * 1024, includeEvents: true,
    },
  };

  const consoleUi = mountTranscripts();
  consoleUi.bridge.exportTranscript = async () => tooLarge;
  await consoleUi.click("btn-save-transcript-md");
  assert.match(consoleUi.markup, /Export exceeds 16 MiB\. Select fewer tasks or retry without events\./);
  assert.match(consoleUi.markup, /data-retry-no-events="single"[^>]*>Retry without events</);
  consoleUi.click("cc-lang");
  assert.match(consoleUi.markup, /导出超过 16 MiB，请减少任务数或点击「不含事件重试」。/);
  assert.match(consoleUi.markup, /data-retry-no-events="single"[^>]*>不含事件重试</);
  assert.doesNotMatch(consoleUi.markup, /Retry without events/);
  consoleUi.click("cc-lang");
  assert.match(consoleUi.markup, /Export exceeds 16 MiB\. Select fewer tasks or retry without events\./);
  assert.match(consoleUi.markup, /data-retry-no-events="single"[^>]*>Retry without events</);

  const task = { taskId: "sb-lang", title: "Lang", sourceTool: "codex_dispatch", promptSummary: "P", cwd: "/repo" };
  const sidebarUi = mountSidebar();
  sidebarUi.snapshot({ tasks: [task], selectedTaskId: task.taskId, selectedTask: task });
  sidebarUi.bridge.exportTranscript = async () => tooLarge;
  await sidebarUi.click("sb-save-transcript-md");
  assert.match(sidebarUi.markup, /Export exceeds 16 MiB\. Select fewer tasks or retry without events\./);
  assert.match(sidebarUi.markup, /id="sb-retry-no-events"[^>]*>Retry without events</);
  sidebarUi.click("cs-lang");
  assert.match(sidebarUi.markup, /导出超过 16 MiB，请减少任务数或点击「不含事件重试」。/);
  assert.match(sidebarUi.markup, /id="sb-retry-no-events"[^>]*>不含事件重试</);
  assert.doesNotMatch(sidebarUi.markup, /Retry without events/);
  sidebarUi.click("cs-lang");
  assert.match(sidebarUi.markup, /Export exceeds 16 MiB\. Select fewer tasks or retry without events\./);
  assert.match(sidebarUi.markup, /id="sb-retry-no-events"[^>]*>Retry without events</);
});
