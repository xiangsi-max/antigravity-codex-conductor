"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(__dirname, "../ui/console.js"), "utf8");

function mountConsole({ clipboardAvailable = true, enableDshBridge = false } = {}) {
  const controls = new Map();
  const tabs = new Map();
  const taskCards = new Map();
  const dataControls = new Map();
  let main;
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
  const root = {
    set innerHTML(markup) {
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
        controls.set(id, { value, checked: /\bchecked\b/.test(attrs), disabled: /\bdisabled\b/.test(attrs) });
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
        for (const attribute of ["data-set-default-model", "data-edit-ext", "data-toggle-ext-cli"]) {
          if (!attributes.has(attribute)) continue;
          if (!dataControls.has(attribute)) dataControls.set(attribute, new Map());
          dataControls.get(attribute).set(attributes.get(attribute), {
            getAttribute: (name) => attributes.get(name) ?? null,
            addEventListener(_type, handler) { this.click = handler; },
          });
        }
      }
      this.markup = markup;
      main = { scrollTop: 0, scrollLeft: 0 };
    },
    querySelectorAll(selector) {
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
    ...(enableDshBridge ? { dshSetup: (args) => dshSetupHandler(args) } : {}),
    refresh: () => { refreshes += 1; },
  };
  vm.runInNewContext(script, {
    window: { CodexConductorBridge: bridge },
    navigator: { language: "en", ...(clipboardAvailable ? { clipboard: { writeText: async (value) => { clipboardText = value; } } } : {}) },
    document: { getElementById: (id) => id === "app" ? root : controls.get(id) || null },
  });
  return {
    get main() { return main; },
    get markup() { return root.markup; },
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
  assert.equal(events.length, 0);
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
});
