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
  const dataControls = new Map();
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
});
