// Synthetic input for the same preview bridge used by the Console and Sidebar.
import version from "../../src/version.js";
import { ROLE_PRESETS } from "../../src/roles.js";

export const now = Date.parse("2026-12-17T10:00:00Z");
const time = secondsAgo => new Date(now - secondsAgo * 1000).toISOString();
const cwd = "/workspace/atlas-docs";
const model = "gpt-5.3-codex";
const fastModel = "gpt-5.4-mini";
const files = ["src/search.js", "test/search.test.js"];

export function preview(scene, lang) {
  const t = (en, zh) => lang === "zh" ? zh : en;
  const task = (id, tool, role, title, prompt, start, duration) => ({
    taskId: id, sourceTool: "codex_" + tool, role, roleLabel: ROLE_PRESETS[role].label, title,
    promptSummary: prompt, hasInvocationTranscript: true, cwd, sessionKey: cwd,
    status: "completed", phase: "completed", briefShared: true, provider: "openai",
    codexThreadId: "019c8e4a-72b1-" + id, model, reasoningEffort: "medium", serviceTier: "priority",
    sandbox: ROLE_PRESETS[role].sandbox, startedAt: time(start), finishedAt: time(start - duration),
    usage: { inputTokens: 6180, cachedInputTokens: 4096, outputTokens: 805 },
  });
  const ask = task("a108", "ask", "second_opinion", t("Check search behavior", "分析搜索行为"),
    t("Where does the search API truncate results?", "搜索接口在哪里截断结果？"), 205, 9);
  ask.model = fastModel;
  const implement = task("b209", "dispatch", "implementer", t("Rank title matches first", "优先展示标题匹配项"),
    t("Rank exact title matches ahead of body text. Add a regression test.", "让标题精确匹配的文档排在正文匹配之前，补充回归测试。"), 184, 68);
  implement.invocationFiles = files;
  implement.gitDelta = { allTouchedFiles: files };
  implement.recentEvents = [{ kind: "command", command: "node --test test/search.test.js", exitCode: 0, at: time(119) }];
  implement.lastMessage = t("Added title ranking and the first search fixture.", "已加入标题排序和第一个搜索用例。");
  const review = task("c310", "review", "reviewer", t("Review search ranking", "审查搜索排序"),
    t("Check ranking across pages and verify the order of tied results.", "检查跨页排序和同分结果的顺序。"), 98, 25);
  review.model = "gpt-5.4";
  review.recentEvents = [
    { kind: "command", command: "git diff -- src/search.js", exitCode: 0, at: time(90) },
    { kind: "command", command: "node --test test/search.test.js", exitCode: 0, at: time(85) },
  ];
  review.reviewResult = {
    verdict: "request_changes", riskLevel: "high",
    summary: t("The best match can fall outside the first page.", "最匹配的文档可能被排除在第一页之外。"),
    findings: [
      { severity: "high", file: files[0], line: 38, title: t("Early page limit", "分页过早"),
        detail: t("The slice drops exact matches after row 10.", "截断后丢失第 10 条以后的精确匹配。"),
        suggestion: t("Rank all matches before slicing.", "先对所有匹配项排序，再分页。") },
      { severity: "medium", file: files[1], line: 21, title: t("Missing boundary case", "缺少边界用例"),
        detail: t("The fixture has only three rows.", "现有测试仅包含三条数据。"),
        suggestion: t("Put the best match at row 11.", "把最佳匹配放到第 11 条。") },
    ],
  };
  const rework = {
    ...task("d411", "ui_rework", "implementer", t("Fix pagination order", "修复分页顺序"),
      t("Rank before slicing. Cover a title match at row 11.", "先排序再分页，测试第 11 条记录标题精确匹配的情况。"), 61, 38),
    parentTaskId: implement.taskId, reworkRootTaskId: implement.taskId, reworkRound: 1,
    codexThreadId: implement.codexThreadId, reusedSession: true, gitDelta: implement.gitDelta,
    recentEvents: [{ kind: "command", command: "node --test test/search.test.js", exitCode: 0, at: time(27) }],
    lastMessage: t("Ranked all hits before pagination. All 12 search tests passed.", "已改为先排序再分页，12 项搜索测试全部通过。"),
  };
  const early = ["review", "drawer", "invocation", "dark"].includes(scene);
  const tasks = early ? [review, implement, ask] : [rework, review, implement, ask];
  const selectedTask = scene === "invocation" ? implement : tasks[0];
  const session = {
    cwd, key: cwd, label: "atlas-docs", activeThreadId: implement.codexThreadId, turnCount: tasks.length,
    goal: t("Show exact title matches first, even when the result is on page two.", "即使标题精确匹配的文档在第二页，也要优先显示。"),
    decisions: [t("Rank results in the search service.", "在搜索服务内统一排序。"), t("Keep the original order for ties.", "同分时保留原始顺序。")],
    constraints: [t("Keep the public API unchanged.", "保持对外接口不变。"), t("Use the existing test runner.", "沿用现有测试工具。")],
    recentHandoffs: [{ role: "reviewer", summary: review.reviewResult.summary }],
  };
  if (!early) session.recentHandoffs.push({ role: "implementer", summary: rework.lastMessage });
  const light = scene === "light";
  const health = {
    binary: { ok: true }, store: { dataDir: "/workspace/.conductor" },
    auth: { configured: true, customProvider: { activeProvider: light ? "local" : "openai",
      providers: [{ name: "local", endpointType: "local-loopback", localListening: true, localPort: 3425 }] } },
  };
  const settings = { collaborationEnabled: true, quotaSaverMode: true, preferredModel: model, fastModel,
    preferredReasoningEffort: "medium", preferredServiceTier: "priority", saveDiffSnapshots: true };
  if (scene === "health") {
    settings.fastModel = "previous-model";
    health.unlistedModels = { fastModel: settings.fastModel };
  }
  const telemetry = {
    totalRuns: 48, completedRuns: 46, failedRuns: 2, successRate: 96, avgDurationSec: 32,
    providerUsage: { available: true, inputTokens: 900000, cachedInputTokens: 558000, totalTokens: 960000 },
    handoffCompression: { savedChars: 24800, estimatedTokensAvoided: 6200 },
    sessionContinuity: { reusedThreadRuns: 21, briefSharedRuns: 38 },
    byRole: { implementer: { runs: 24, tokens: 580000 }, reviewer: { runs: 16, tokens: 300000 }, second_opinion: { runs: 8, tokens: 80000 } },
    dailyTrend: [3, 7, 5, 9, 6, 8, 10].map((runs, i) => {
      const failed = i === 1 || i === 4 ? 1 : 0;
      return { date: time((6 - i) * 86400).slice(0, 10), runs, tokens: runs * 20000, completed: runs - failed, failed };
    }),
  };
  const dshVersion = "0.2.2-rc.5";
  return {
    lang, orbTime: 1600, hostContext: { theme: light ? "light" : "dark" }, trendMetric: light ? "tokens" : "runs",
    activeTab: ["dark", "light", "sidebar"].includes(scene) ? "overview"
      : ["invocation", "review", "drawer", "diff"].includes(scene) ? "workers" : scene,
    localProbes: { local: { latencyMs: 2 } },
    quota: { available: !light, planType: "pro", primary: { usedPercent: 21, resetsAt: now / 1000 + 9900 },
      secondary: { usedPercent: 34, resetsAt: now / 1000 + 64800 } },
    models: { models: [model, fastModel, review.model].map(id => ({
      id, source: "codex", reasoningEfforts: ["low", "medium", "high", "xhigh"],
      serviceTiers: [{ id: "standard", name: "Standard" }, { id: "priority", name: "Fast" }],
    })) },
    threads: { appServer: { threads: [rework, review, ask].map(tk => ({
      threadId: tk.codexThreadId, modelProvider: tk.provider, model: tk.model, preview: tk.title, status: "idle",
    })) } },
    dshState: { dshInstalled: true, dshVersion, collabEnabled: true, localLaunchAvailable: true, defaultLaunchMode: "local",
      localServerScript: "/workspace/plugins/codex-conductor/src/server.js",
      profiles: ["desktop", "tui", "web"].map(name => ({ name, isDesktopProfile: name === "desktop" })) },
    snapshot: {
      version, sessions: [session], tasks, settings, health, telemetry, selectedTask, selectedTaskId: selectedTask.taskId,
      updateCheck: { currentVersion: version, latestVersion: version, checkedAt: time(300) },
      safetyAudit: { officialCliOnly: true, officialCliProtocolOnly: true, binaryProvenance: "PATH", note: "Codex CLI resolved on PATH." },
      safetyPolicy: { noCookieOrSessionAccess: true, noCredentialExfiltration: true },
      selectedDiff: selectedTask === rework ? {
        source: "snapshot", scoped: true, available: true, capturedAt: rework.finishedAt,
        stat: "src/search.js | 2 +-\ntest/search.test.js | 6 ++++++",
        patch: "@@ -38,1 +38,1 @@ function search(hits, limit) {\n-  return hits.slice(0, limit).sort(byRank);\n+  return hits.sort(byRank).slice(0, limit);",
      } : null,
    },
    transcript: { taskId: implement.taskId, invocation: {
      rawPrompt: implement.promptSummary, files, acceptanceCriteria: session.constraints.join(" "),
      assembledPrompt: "[Shared Antigravity × Codex Session Context]\n" + session.goal + "\n\n" + implement.promptSummary,
    } },
  };
}
