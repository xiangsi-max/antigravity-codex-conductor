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
  let setModelCalls = [];
  let setModelHandler = (patch) => { setModelCalls.push(patch); return Promise.resolve(null); };
  let getModelsCalls = [];
  let reworkHandler = async () => null;
  let refreshes = 0;
  const root = {
    set innerHTML(markup) {
      controls.clear();
      tabs.clear();
      taskCards.clear();
      for (const [, tag, id, attrs, inner] of markup.matchAll(/<(input|button|select|textarea)\b[^>]*\sid="([^"]+)"([^>]*)>(?:([\s\S]*?)<\/\1>)?/g)) {
        let value = attrs.match(/\bvalue="([^"]*)"/)?.[1] ?? "";
        if (tag === "textarea" && inner !== undefined) {
          value = inner.replace(/&quot;/g, '"').replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&");
        } else if (tag === "select" && inner !== undefined) {
          const selOpt = inner.match(/<option\b[^>]*\bvalue="([^"]*)"[^>]*\bselected\b/);
          value = selOpt ? selOpt[1] : "";
        }
        controls.set(id, { value, disabled: /\bdisabled\b/.test(attrs) });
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
    getModels: (force) => { getModelsCalls.push(Boolean(force)); },
    getQuota() {},
    setModel: (patch) => setModelHandler(patch),
    reworkTask: (args) => reworkHandler(args),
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
    get setModelCalls() { return setModelCalls; },
    get getModelsCalls() { return getModelsCalls; },
    tab: (name) => tabs.get(name).click(),
    selectTask: (taskId) => taskCards.get(taskId).click(),
    control: (id) => controls.get(id),
    click: (id) => controls.get(id).onclick(),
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
});
