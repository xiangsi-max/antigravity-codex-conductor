// @ts-check
(function () {
  "use strict";

  const I18N = {
    en: {
      title: "Codex Conductor",
      subtitle: "Antigravity × OpenAI Codex Control Plane",
      refresh: "Refresh",
      clearFinished: "Clear Finished",
      tabOverview: "Overview",
      tabWorkers: "Workers & History",
      tabProviders: "Providers & Models",
      tabThreads: "Threads",
      tabHealth: "Settings & Health",
      collabOnTitle: "Collaboration ON",
      collabOffTitle: "Solo Mode (Antigravity Only)",
      collabOnHint: "Antigravity conducts, verifies & shares session goals; Codex executes in parallel",
      collabOffHint: "Antigravity works solo; Codex dispatch paused",
      quotaSaverBadge: "Quota-Saver ON",
      quotaSaverOffBadge: "Quota-Saver OFF",
      sharedSessionBadge: "Shared Session Sync",
      officialSafeBadge: "Official CLI Safe",
      provider: "Channel",
      model: "Model",
      fastModel: "Fast Ask",
      effort: "Effort",
      speedTier: "Speed",
      tierAuto: "Auto (Default)",
      tierStandard: "Standard",
      tierFast: "Fast (priority)",
      tierUltrafast: "Ultrafast",
      tierFlex: "Flex",
      tierUnsupported: "unsupported — degrades to standard",
      tierColumn: "Speed Tiers",
      modelAuto: "Auto (Channel Default)",
      effortAuto: "Auto",
      effortUnsupported: "unsupported by selected model",
      updateBanner: "New Codex Conductor v{latest} available (current v{current})",
      viewRelease: "View Release ↗",
      reworkBtn: "Rework",
      reworkFromReview: "Rework Findings",
      reworkTitle: "Send Acceptance Rework",
      reworkTargetLabel: "Target Completed Task (Thread)",
      reworkTierLabel: "Speed Tier Override",
      reworkFeedbackLabel: "Acceptance Findings & Rework Instructions (editable)",
      reworkSubmit: "Send Rework",
      reworkSubmitting: "Sending…",
      reworkFailed: "Could not start rework. Ensure Collaboration Mode is ON, feedback is non-empty, and the target task is completed.",
      reworkRoundBadge: "Rework #{n}",
      reworkHistoryTitle: "Rework History",
      reworkInheritTier: "Inherit Default",
      reworkSelectPlaceholder: "-- Select a target completed task --",
      providerAuto: "Auto (CC Switch)",
      localOnline: "local :{port} online",
      localOffline: "local :{port} offline",
      authWarn: "No Codex auth detected — configure a custom model_provider (e.g. Magpie / CC Switch), set OPENAI_API_KEY, or add an external provider.",
      localOfflineBanner: "Local provider \"{provider}\" (127.0.0.1:{port}) is offline. Start that local relay (e.g. Magpie) or pick another provider above.",
      missingBin: "Codex CLI missing",
      okBin: "Codex Ready",
      quota5h: "5-Hour Window",
      quota7d: "Weekly Quota",
      quotaPlan: "Plan",
      quotaReset: "resets",
      refreshQuota: "Refresh Quota",
      relayModeTitle: "Relay & Dual-Engine Active",
      relayModeSub: "Official app-server + Isolated --worktree + Prompt Cache Reuse",
      kpiRuns: "Total Runs",
      kpiSuccess: "Success Rate",
      kpiTokens: "Provider Usage",
      kpiEfficiency: "Cache & Compaction",
      kpiAvgDur: "Avg Duration",
      usageUnknown: "Unknown",
      threadSelectionLabel: "Thread Selection",
      briefSharedBadge: "Brief Shared",
      trendTitle: "7-Day Activity",
      metricRuns: "Runs",
      metricTokens: "Tokens",
      byRole: "Usage by Role",
      byProject: "Recent Workspaces",
      role: "Role",
      runs: "Runs",
      tokens: "Tokens",
      project: "Workspace",
      sharedBriefTitle: "Shared Antigravity × Codex Session Brief",
      sharedBriefEmpty: "No shared workspace brief recorded yet. Edit here or ask Antigravity to sync goals/decisions so every Codex turn stays aligned.",
      editBrief: "Edit Brief",
      saveBrief: "Save Brief",
      clearBrief: "Clear Context",
      goalLabel: "Current User Goal / Requirement",
      decisionsLabel: "Shared Architecture Decisions (one per line)",
      decisionsViewLabel: "Shared Architecture Decisions",
      constraintsLabel: "Hard Constraints (one per line)",
      constraintsViewLabel: "Hard Constraints",
      warmThreadLabel: "Warm Codex Thread",
      recentHandoffs: "Recent Shared Handoffs",
      workers: "Workers",
      running: "running",
      searchPlaceholder: "Search title, thread, model, or file…",
      filterAll: "All",
      filterRunning: "Running",
      filterDone: "Completed",
      filterFailed: "Failed",
      emptyWorkers: "No matching Codex sessions yet.",
      inspectorEmpty: "Select a worker on the left to inspect its thread, Git Delta, syntax-colored diff, and structured review findings.",
      metadata: "Worker & Thread",
      status: "Status",
      sandbox: "Sandbox",
      threadId: "Codex Thread ID",
      cwd: "Workspace",
      duration: "Duration",
      modelUsed: "Model / Effort",
      reusedBadge: "Reused Session",
      tokenBreakdown: "Tokens (in / cached / out)",
      cancel: "Cancel Worker",
      sendToChat: "Send Summary to Chat",
      copy: "Copy",
      copied: "Copied ✓",
      filesChanged: "Files Touched",
      gitDeltaBadge: "Git Delta Verified",
      reviewFindings: "Structured Review Findings",
      lastMessage: "Handoff Summary",
      diffStat: "Scoped Git Status & Diff",
      diffSourceLive: "Current Workspace",
      diffSourceSnapshot: "Task Snapshot",
      diffSnapshotsLabel: "Save Task Completion Diff Snapshots",
      diffSnapshotsDesc: "Store per-task completion diffs (32 KiB cap) under tasks/<taskId>/diff-snapshot.json before releasing write locks.",
      timeline: "Live Event Timeline",
      sev: "Severity",
      file: "File",
      finding: "Finding",
      suggestion: "Suggestion",
      codexChannelsTitle: "Codex CLI Channels (~/.codex/config.toml)",
      pingLocal: "Ping Local Relays",
      extProvidersTitle: "External OpenAI-Compatible Providers (DeepSeek / OpenRouter / Ollama)",
      addProvider: "+ Add External Provider",
      saveProvider: "Save Provider",
      saveProviderFailed: "Could not confirm the provider was saved. Check the settings and retry.",
      editProvider: "Edit",
      extCliCheckbox: "Enable for Codex CLI execution (Default / Dispatch / Review via Responses API; keeps ~/.codex/config.toml read-only)",
      extCliBadgeOn: "Codex CLI (Responses)",
      extCliBadgeOff: "Ask-only",
      extCliToggleOn: "CLI Mode: ON",
      extCliToggleOff: "Enable CLI Mode",
      askOnlyTip: "External Ask-only model. Enable CLI Mode on the provider card below to allow Set Default / Coding / Review.",
      extModelInactive: "Ask-only / disabled",
      cancelEdit: "Cancel",
      testPing: "Test & Fetch Models",
      remove: "Remove",
      activeChannel: "Active",
      switchTo: "Use Channel",
      modelsTitle: "Interactive Model Switcher (Codex + External)",
      modelSearchPlaceholder: "Filter models (e.g. gpt-5, codex, deepseek)…",
      refreshModels: "Refresh Models",
      resetAutoModel: "Reset to Auto",
      useDefaultModel: "Use Default",
      isDefaultModel: "✓ Default",
      useFastModel: "⚡ Fast Ask",
      isFastModel: "⚡ Fast",
      modelId: "Model / Route ID",
      source: "Engine",
      efforts: "Reasoning Efforts",
      threadsTitle: "Codex Threads (app-server + Local History)",
      archiveThread: "Archive",
      resetAppServer: "Reset app-server",
      clearProject: "Clear Project History",
      safetyTitle: "Official Protocol & Account Safety Guarantee",
      safetyOfficial: "Official CLI Only (`codex exec` & `codex app-server --stdio`)",
      safetyZeroCookie: "Zero Web Scraping / Browser Cookie / Session Hijack",
      safetyZeroExfil: "Zero Credential Exfiltration to Antigravity Context",
      safetyLocal: "100% Local Persistence (PLUGIN_DATA / dataDir)",
      settingsTitle: "Conductor Settings, Session & Privacy",
      autoShareLabel: "Shared Session Auto-Sync & Warm Thread Reuse",
      autoShareDesc: "Automatically inject shared user goals/decisions into Codex turns and resume active workspace threads for prompt-cache savings.",
      quotaSaverLabel: "Quota-Saver Mode (Lower Combined Credit Consumption)",
      quotaSaverDesc: "Route lightweight `codex_ask` checks to Fast Ask model, cap handoffs at 4 KB, and reuse Codex prompt caches.",
      quotaBannerLabel: "Show Quota / Dual-Engine Banner",
      quotaBannerDesc: "Display official 5h/7d rate-limit gauges or relay/model status bar on Overview.",
      ephemeralLabel: "Default Ephemeral Mode (--ephemeral)",
      ephemeralDesc: "Skip persisting one-off Codex CLI rollouts unless resuming a shared session.",
      telemetryLabel: "Local Usage Telemetry",
      telemetryDesc: "Store anonymized run counts, durations, cache hits, and token savings locally.",
      privacyLabel: "Hide Prompt & Diff Titles (Metadata Only)",
      privacyDesc: "Scrub task titles/labels from local telemetry records.",
      clearTelemetry: "Clear Local Telemetry",
      healthSummary: "Runtime Environment & Dual-Engine Status",
      capabilitiesTitle: "CLI Capabilities Matrix",
      warningsTitle: "Environment Warnings",
      noWarnings: "All checks nominal — zero warnings.",
      phaseIdle: "Idle",
      phaseQueued: "Queued (Write Lock)",
      phaseConnecting: "Connecting",
      phaseThinking: "Reasoning",
      phaseCoding: "Editing Files",
      phaseExecuting: "Executing",
      phaseCompleted: "Completed",
      phaseFailed: "Failed",
      phaseCancelled: "Cancelled",
    },
    zh: {
      title: "Codex Conductor",
      subtitle: "Antigravity × OpenAI Codex 双引擎协同控制台",
      refresh: "刷新",
      clearFinished: "清理已结束",
      tabOverview: "总览分析",
      tabWorkers: "任务与历史",
      tabProviders: "模型与通道",
      tabThreads: "线程与会话",
      tabHealth: "设置与合规体检",
      collabOnTitle: "双 Agent 协作：已开启",
      collabOffTitle: "单兵模式：仅 Antigravity",
      collabOnHint: "二者自动共享需求目标与热线程上下文，省额高效协同",
      collabOffHint: "当前仅 Antigravity 独立工作，暂停向 Codex 派单",
      quotaSaverBadge: "省额模式 ON",
      quotaSaverOffBadge: "省额模式 OFF",
      sharedSessionBadge: "会话上下文共享",
      officialSafeBadge: "官方协议安全合规",
      provider: "通道",
      model: "默认模型",
      fastModel: "快问模型",
      effort: "推理深度",
      speedTier: "速度档位",
      tierAuto: "自动 (默认)",
      tierStandard: "标准",
      tierFast: "Fast (priority)",
      tierUltrafast: "Ultrafast",
      tierFlex: "Flex",
      tierUnsupported: "当前模型不支持，将降级为标准档",
      tierColumn: "可用速度档位",
      modelAuto: "自动 (跟随通道)",
      effortAuto: "自动",
      effortUnsupported: "当前模型不支持",
      updateBanner: "发现新版本 Codex Conductor v{latest}（当前 v{current}）",
      viewRelease: "查看 Release ↗",
      reworkBtn: "打回返工",
      reworkFromReview: "按评审打回返工",
      reworkTitle: "发起验收打回返工",
      reworkTargetLabel: "返工目标任务（续用原线程）",
      reworkTierLabel: "本次速度档位覆写",
      reworkFeedbackLabel: "验收意见与待修复项（发送前可编辑）",
      reworkSubmit: "确认打回返工",
      reworkSubmitting: "发送中…",
      reworkFailed: "发起返工失败。请确认协作模式已开启、意见非空，且目标任务已完成并有线程 ID。",
      reworkRoundBadge: "第 {n} 轮返工",
      reworkHistoryTitle: "返工轮次记录",
      reworkInheritTier: "沿用全局默认",
      reworkSelectPlaceholder: "-- 请选择要返工的目标任务 --",
      providerAuto: "跟随 CC Switch",
      localOnline: "本地 :{port} 在线",
      localOffline: "本地 :{port} 未启动",
      authWarn: "未检测到 Codex 鉴权 — 请配置 Magpie / CC Switch、设置 OPENAI_API_KEY 或添加外部模型源。",
      localOfflineBanner: "本地通道 \"{provider}\" (127.0.0.1:{port}) 未启动。请开启本地中转（如 Magpie），或在上方切换其他通道。",
      missingBin: "未检测到 Codex CLI",
      okBin: "Codex 就绪",
      quota5h: "5 小时额度",
      quota7d: "周额度 (7天)",
      quotaPlan: "订阅方案",
      quotaReset: "重置于",
      refreshQuota: "刷新额度",
      relayModeTitle: "双引擎省额协同中",
      relayModeSub: "官方 app-server + 隔离 --worktree + 热线程 Prompt Cache 复用",
      kpiRuns: "累计调用",
      kpiSuccess: "成功率",
      kpiTokens: "服务端用量",
      kpiEfficiency: "缓存与本地压缩",
      kpiAvgDur: "平均耗时",
      usageUnknown: "未知",
      threadSelectionLabel: "线程选择说明",
      briefSharedBadge: "已共享简报",
      trendTitle: "近 7 天趋势",
      metricRuns: "次数",
      metricTokens: "Token",
      byRole: "按角色统计",
      byProject: "近期项目分布",
      role: "角色",
      runs: "次数",
      tokens: "Token",
      project: "工作区",
      sharedBriefTitle: "共享会话简报 (Antigravity × Codex 对齐中心)",
      sharedBriefEmpty: "当前工作区尚未记录共享需求。可在此直接编辑，或让 Antigravity 同步需求，确保每次 Codex 都清楚最新要求。",
      editBrief: "编辑共享需求",
      saveBrief: "保存并同步",
      clearBrief: "清空上下文",
      goalLabel: "当前核心目标 / 用户需求",
      decisionsLabel: "已达成架构与方案共识（每行一条）",
      decisionsViewLabel: "已达成架构与方案共识",
      constraintsLabel: "硬性约束条件（每行一条）",
      constraintsViewLabel: "硬性约束条件",
      warmThreadLabel: "复用热线程 ID",
      recentHandoffs: "近期双方交接记录",
      workers: "任务历史",
      running: "运行中",
      searchPlaceholder: "搜索标题、线程 ID、模型或文件路径…",
      filterAll: "全部",
      filterRunning: "运行中",
      filterDone: "已完成",
      filterFailed: "失败",
      emptyWorkers: "暂无匹配的任务记录。",
      inspectorEmpty: "从左侧选择一个任务，查看线程 ID、是否复用共享会话、Git Delta 精准改动与结构化评审结果。",
      metadata: "任务与线程信息",
      status: "状态",
      sandbox: "沙箱策略",
      threadId: "Codex 线程 ID",
      cwd: "工作目录",
      duration: "耗时",
      modelUsed: "模型 / 推理档位",
      reusedBadge: "已复用共享会话",
      tokenBreakdown: "Token (输入 / 缓存 / 输出)",
      cancel: "终止任务",
      sendToChat: "发送摘要到对话",
      copy: "复制",
      copied: "已复制 ✓",
      filesChanged: "涉及文件",
      gitDeltaBadge: "Git Delta 精准审计",
      reviewFindings: "结构化交叉评审结果",
      lastMessage: "交接摘要",
      diffStat: "作用域 Git 状态与着色 Diff",
      diffSourceLive: "当前工作区",
      diffSourceSnapshot: "任务结束快照",
      diffSnapshotsLabel: "保存任务结束差异快照",
      diffSnapshotsDesc: "在释放写锁前将任务结束时的差异正文（32 KiB 上限）单独保存到 tasks/<taskId>/diff-snapshot.json，不进入遥测。",
      timeline: "实时事件流",
      sev: "级别",
      file: "文件",
      finding: "问题",
      suggestion: "建议",
      codexChannelsTitle: "Codex CLI 通道 (~/.codex/config.toml)",
      pingLocal: "探测本地回环延迟",
      extProvidersTitle: "外部 OpenAI 兼容模型源 (DeepSeek / OpenRouter / Ollama)",
      addProvider: "+ 添加外部模型源",
      saveProvider: "保存模型源",
      saveProviderFailed: "无法确认模型源已保存。请检查设置后重试。",
      editProvider: "编辑",
      extCliCheckbox: "启用为 Codex CLI 编程通道（支持设为默认 / 写代码 / 评审，需兼容 Responses API；不修改 config.toml）",
      extCliBadgeOn: "Codex CLI (Responses)",
      extCliBadgeOff: "仅限快问",
      extCliToggleOn: "CLI 编程: 已开",
      extCliToggleOff: "开启 CLI 编程",
      askOnlyTip: "当前仅限快问（codex_ask）。在下方外部模型源卡片点击「开启 CLI 编程」后即可设为默认并执行写代码/评审。",
      extModelInactive: "仅限快问/已停用",
      cancelEdit: "取消",
      testPing: "测速并拉取模型",
      remove: "删除",
      activeChannel: "当前使用",
      switchTo: "切换此通道",
      modelsTitle: "一键模型切换矩阵 (Codex + 外部模型源)",
      modelSearchPlaceholder: "搜索模型名称（如 gpt-5、codex、deepseek）…",
      refreshModels: "刷新模型列表",
      resetAutoModel: "恢复自动选择",
      useDefaultModel: "设为默认",
      isDefaultModel: "✓ 当前默认",
      useFastModel: "⚡ 设为快问",
      isFastModel: "⚡ 快问模型",
      modelId: "模型 / 路由 ID",
      source: "引擎来源",
      efforts: "推理档位",
      threadsTitle: "Codex 线程全生命周期管控 (app-server + 本地队列)",
      archiveThread: "归档线程",
      resetAppServer: "重启 app-server",
      clearProject: "清理当前项目历史",
      safetyTitle: "官方协议支持与账号零封号保障",
      safetyOfficial: "仅调用官方 Codex CLI（`codex exec` 与 `codex app-server --stdio`）",
      safetyZeroCookie: "绝不抓包、绝不模拟网页端或读取浏览器 Cookie",
      safetyZeroExfil: "绝不将 API Key / Bearer Token 传给模型上下文",
      safetyLocal: "100% 本地闭环存储（PLUGIN_DATA / dataDir）",
      settingsTitle: "省额调度、共享会话与隐私设置",
      autoShareLabel: "自动共享会话需求 & 复用热线程 (Prompt Cache)",
      autoShareDesc: "自动把用户目标、决策与约束注入 Codex，并优先复用当前工作区热线程，减少重复读仓库消耗。",
      quotaSaverLabel: "省额协同模式 (降低双工具总消耗)",
      quotaSaverDesc: "轻量检查优先路由至快问模型、交接摘要压缩至 4 KB 内，并最大化利用缓存命中。",
      quotaBannerLabel: "在总览顶部显示额度/双引擎状态条",
      quotaBannerDesc: "官方账号显示 5h/7 天环形额度表，中转用户显示本地通道延迟、当前模型与省额状态。",
      ephemeralLabel: "默认临时会话 (--ephemeral)",
      ephemeralDesc: "未复用共享线程时，跳过持久化单次 CLI 历史文件。",
      telemetryLabel: "本地使用与省额统计 (JSONL)",
      telemetryDesc: "仅在本机记录调用次数、耗时、缓存命中率与估算节省 Token。",
      privacyLabel: "隐藏标题与摘要内容 (仅记录元数据)",
      privacyDesc: "在本地统计日志中彻底脱敏任务标题与摘要文本。",
      clearTelemetry: "清空本地统计记录",
      healthSummary: "运行环境与双引擎体检",
      capabilitiesTitle: "CLI 能力矩阵",
      warningsTitle: "环境告警",
      noWarnings: "一切正常，无环境告警。",
      phaseIdle: "空闲就绪",
      phaseQueued: "排队等待写锁",
      phaseConnecting: "正在连接",
      phaseThinking: "深度思考",
      phaseCoding: "修改代码",
      phaseExecuting: "执行命令",
      phaseCompleted: "已完成",
      phaseFailed: "执行失败",
      phaseCancelled: "已取消",
    },
  };

  const previewCfg = (/** @type {any} */ (window)).__CODEX_CONDUCTOR_PREVIEW__ || null;
  let lang = (previewCfg && previewCfg.lang) || (/^zh/i.test(navigator.language || "") ? "zh" : "en");
  let activeTab = (previewCfg && previewCfg.activeTab) || "overview";
  let renderedTab = "";
  const scrollPositionsByTab = new Map();
  let trendMetric = (previewCfg && previewCfg.trendMetric) || "runs";
  let hoveredDayIdx = -1;
  let searchQuery = "";
  let statusFilter = "all";
  let modelQuery = "";
  let modelSourceFilter = "all";
  let showAddForm = false;
  let editingSession = false;
  let sessionDraft = { key: "", cwd: "", goal: "", decisions: "", constraints: "" };
  let reworkOpen = false;
  let reworkDraft = { targetTaskId: "", reviewTaskId: "", feedback: "", serviceTier: "" };
  let submittingReworkDraft = null;
  let reworkError = "";
  let tierSaveError = "";
  let lastKnownProvider = null;
  const PERSISTABLE_SERVICE_TIERS = new Set(["standard", "priority", "ultrafast", "flex"]);
  const dismissedUpdateVersions = new Set();
  const defaultProviderDraft = { id: "deepseek", name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", apiKey: "", defaultModel: "deepseek-reasoner", allowCodexCli: false };
  let formDraft = { ...defaultProviderDraft };
  let editingProviderId = "";
  let savingProviderDraft = null;
  let providerSaveFailed = false;
  let providerActionError = "";

  function resetProviderForm() {
    formDraft.apiKey = "";
    formDraft = { ...defaultProviderDraft };
    editingProviderId = "";
    providerSaveFailed = false;
    providerActionError = "";
    showAddForm = false;
  }

  let snapshot = null;
  let quotaState = (previewCfg && previewCfg.quota) || null;
  let modelsState = (previewCfg && previewCfg.models) || null;
  let threadsState = (previewCfg && previewCfg.threads) || null;
  let localProbes = (previewCfg && previewCfg.localProbes) || {};

  let didInitialQuota = Boolean(quotaState);
  let didInitialModels = Boolean(modelsState);
  let didInitialThreads = Boolean(threadsState);

  let selectedTaskId = "";
  let capabilities = {};
  let copiedId = "";
  const bridge = /** @type {any} */ (window).CodexConductorBridge;

  function t(key) {
    return (I18N[lang] && I18N[lang][key]) || I18N.en[key] || key;
  }

  function esc(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function getScrollPositions(root) {
    const positions = [];
    const selectors = [".cc-main", ".cc-task-list", ".cc-inspector", ".cc-pre", ".cc-timeline"];
    for (const selector of selectors) {
      const elements = root.querySelectorAll(selector);
      elements.forEach((el, index) => {
        positions.push({ selector, index, top: el.scrollTop, left: el.scrollLeft });
      });
    }
    return positions;
  }

  function restoreScrollPositions(root, positions) {
    for (const position of positions) {
      const el = root.querySelectorAll(position.selector)[position.index];
      if (!el) continue;
      el.scrollTop = position.top;
      el.scrollLeft = position.left;
    }
  }

  function hasFocusedFormInput(root) {
    const active = document.activeElement;
    return Boolean(
      active &&
      root.contains(active) &&
      active.matches("input, textarea, select") &&
      active.closest("form, .cc-form-grid")
    );
  }

  function renderFromBridge() {
    const root = document.getElementById("app");
    if ((activeTab === "overview" && editingSession) ||
        (activeTab === "workers" && reworkOpen) ||
        (activeTab === "providers" && showAddForm) ||
        (root && hasFocusedFormInput(root))) return;
    render();
  }

  function fmtTokens(num) {
    const n = Number(num || 0);
    if (n >= 1000000) return `${(n / 1000000).toFixed(2)}M`;
    if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
    return String(n);
  }

  function fmtDur(task) {
    const start = Date.parse(task.startedAt || task.createdAt || "");
    if (!Number.isFinite(start)) return "—";
    const end = task.finishedAt ? Date.parse(task.finishedAt) : Date.now();
    const sec = Math.max(0, Math.round((end - start) / 1000));
    return sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${sec % 60}s`;
  }

  function fmtResetCountdown(resetsAtSec) {
    if (!resetsAtSec) return "—";
    const diffSec = Math.max(0, Math.round(Number(resetsAtSec) - Date.now() / 1000));
    if (diffSec < 3600) return `${Math.max(1, Math.round(diffSec / 60))}m`;
    if (diffSec < 86400) {
      const h = Math.floor(diffSec / 3600);
      const m = Math.round((diffSec % 3600) / 60);
      return `${h}h ${m}m`;
    }
    const d = new Date(Number(resetsAtSec) * 1000);
    return d.toISOString().slice(5, 16).replace("T", " ");
  }

  function phaseText(phase) {
    const map = {
      idle: t("phaseIdle"),
      queued: t("phaseQueued"),
      connecting: t("phaseConnecting"),
      thinking: t("phaseThinking"),
      coding: t("phaseCoding"),
      executing: t("phaseExecuting"),
      completed: t("phaseCompleted"),
      failed: t("phaseFailed"),
      cancelled: t("phaseCancelled"),
    };
    return map[phase] || phase || t("phaseIdle");
  }

  function colorizeDiffHtml(patch) {
    const lines = String(patch || "").split(/\r?\n/);
    return lines.map((line) => {
      const cls = line.startsWith("+") && !line.startsWith("+++")
        ? "cc-diff-add"
        : line.startsWith("-") && !line.startsWith("---")
          ? "cc-diff-del"
          : line.startsWith("@@") || line.startsWith("diff --git")
            ? "cc-diff-hunk"
            : "";
      return `<span class="cc-diff-line ${cls}">${esc(line)}</span>`;
    }).join("");
  }

  function renderRingGauge(label, win) {
    if (!win) return "";
    const used = Math.max(0, Math.min(100, Number(win.usedPercent || 0)));
    const rem = Math.max(0, 100 - used);
    const strokeColor = used >= 90 ? "#f87171" : (used >= 70 ? "#fbbf24" : "#38bdf8");
    const r = 13;
    const circ = 2 * Math.PI * r;
    const dash = (rem / 100) * circ;
    return `
      <div class="cc-gauge-box">
        <svg class="cc-gauge-svg" viewBox="0 0 34 34">
          <circle cx="17" cy="17" r="${r}" fill="none" stroke="rgba(148,163,184,0.22)" stroke-width="3.2" />
          <circle cx="17" cy="17" r="${r}" fill="none" stroke="${strokeColor}" stroke-width="3.2"
            stroke-linecap="round"
            stroke-dasharray="${dash.toFixed(1)} ${circ.toFixed(1)}"
            transform="rotate(-90 17 17)" />
          <text x="17" y="19.5" text-anchor="middle" fill="currentColor" font-size="8.5" font-weight="700" font-family="ui-monospace,monospace">${rem}%</text>
        </svg>
        <div class="cc-gauge-meta">
          <span class="cc-gauge-title">${esc(label)}</span>
          <span class="cc-gauge-val">${rem}% left <span style="color:var(--cc-text-dim);font-weight:400">(${used}% used)</span></span>
          <span class="cc-gauge-sub">${esc(t("quotaReset"))} ${esc(fmtResetCountdown(win.resetsAt))}</span>
        </div>
      </div>
    `;
  }

  function renderQuotaOrRelayBanner(health, settings) {
    if (settings && settings.showQuotaBanner === false) return "";
    const modelLabel = (settings && settings.preferredModel) || "auto";
    const fastLabel = (settings && settings.fastModel) || "auto";

    if (quotaState && quotaState.available) {
      const plan = quotaState.planType ? String(quotaState.planType).toUpperCase() : "CODEX";
      const resetBadge = quotaState.resetCreditsAvailable > 0
        ? `<span class="cc-pill">${quotaState.resetCreditsAvailable} reset credits</span>`
        : "";
      return `
        <div class="cc-quota-strip">
          <div class="cc-quota-items">
            <span class="cc-pill"><span class="cc-dot ok"></span><strong>${esc(plan)}</strong></span>
            ${renderRingGauge(t("quota5h"), quotaState.primary)}
            ${renderRingGauge(t("quota7d"), quotaState.secondary)}
            ${resetBadge}
            <span class="cc-pill">${esc(t("model"))}: <strong>${esc(modelLabel)}</strong></span>
          </div>
          <button class="cc-btn" id="cc-refresh-quota">${esc(t("refreshQuota"))}</button>
        </div>
      `;
    }

    const custom = (health && health.auth && health.auth.customProvider) || {};
    const profiles = Array.isArray(custom.providers) ? custom.providers : [];
    const activeProv = (settings && settings.preferredProvider) || custom.activeProvider || "auto";
    const channelPills = profiles.map((p) => {
      const probe = localProbes[p.name];
      const lat = probe && typeof probe.latencyMs === "number" ? ` ${probe.latencyMs}ms` : "";
      const online = p.endpointType === "local-loopback" ? p.localListening !== false : p.configured;
      return `<span class="cc-pill"><span class="cc-dot ${online ? "ok" : "warn"}"></span>${esc(p.name)}${p.localPort ? ` :${p.localPort}` : ""}${esc(lat)}</span>`;
    }).join("");

    return `
      <div class="cc-quota-strip">
        <div class="cc-quota-items">
          <span class="cc-pill"><span class="cc-dot ok"></span><strong>${esc(t("relayModeTitle"))}</strong></span>
          <span style="font-size:11.5px;color:var(--cc-text-muted)">
            ${esc(t("provider"))}: <strong>${esc(activeProv)}</strong> ·
            ${esc(t("model"))}: <strong>${esc(modelLabel)}</strong> ·
            ${esc(t("fastModel"))}: <strong>${esc(fastLabel)}</strong>
          </span>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          ${channelPills}
          <button class="cc-btn" id="cc-ping-local-top">${esc(t("pingLocal"))}</button>
        </div>
      </div>
    `;
  }

  function renderProviderSelect(health, settings) {
    const preferred = (settings && settings.preferredProvider) || "";
    const custom = (health && health.auth && health.auth.customProvider) || {};
    const profiles = Array.isArray(custom.providers) ? custom.providers : [];
    const options = [
      `<option value="" ${preferred === "" ? "selected" : ""}>${esc(t("providerAuto"))}</option>`,
    ];
    for (const p of profiles) {
      let tag = p.endpointType === "remote" ? "remote" : (p.endpointType || "custom");
      if (p.endpointType === "local-loopback" && p.localPort) {
        tag = (p.localListening ? t("localOnline") : t("localOffline")).replace("{port}", String(p.localPort));
      }
      options.push(
        `<option value="${esc(p.name)}" ${preferred === p.name ? "selected" : ""}>${esc(p.name)} (${esc(tag)})</option>`
      );
    }
    return `
      <label class="cc-deck-select">
        <span>${esc(t("provider"))}</span>
        <select class="cc-select" id="cc-provider-select">${options.join("")}</select>
      </label>
    `;
  }

  function getSnapshotExternalCliModels() {
    const extProviders = (snapshot && Array.isArray(snapshot.externalProviders)) ? snapshot.externalProviders : [];
    const out = [];
    for (const p of extProviders) {
      if (!p || !p.enabled || !p.allowCodexCli) continue;
      const ids = Array.from(new Set([p.defaultModel, ...(Array.isArray(p.models) ? p.models : [])].filter(Boolean)));
      for (const modelId of ids) {
        out.push({ id: `${p.id}/${modelId}`, source: "external", allowCodexCli: true, serviceTiers: [] });
      }
    }
    return out;
  }

  function renderModelSelect(settings) {
    const preferred = (settings && settings.preferredModel) || "";
    const merged = (modelsState && Array.isArray(modelsState.models)) ? modelsState.models : [];
    const codexCliModels = merged.filter((m) => m && m.id && m.source !== "external");
    const mergedExtCliModels = merged.filter((m) => m && m.id && m.source === "external" && m.allowCodexCli);
    const extCliModels = mergedExtCliModels.length > 0 ? mergedExtCliModels : getSnapshotExternalCliModels();
    const extProviders = (snapshot && Array.isArray(snapshot.externalProviders)) ? snapshot.externalProviders : [];
    const prefExtProv = preferred && preferred.includes("/")
      ? extProviders.find((p) => p && p.id === preferred.slice(0, preferred.indexOf("/")).toLowerCase()) || null
      : null;
    const isInactiveExtPref = Boolean(prefExtProv && (!prefExtProv.enabled || !prefExtProv.allowCodexCli));
    const listedIds = new Set([
      ...codexCliModels.slice(0, 32).map((m) => m.id),
      ...extCliModels.slice(0, 24).map((m) => m.id),
    ]);
    const seen = new Set();
    const options = [
      `<option value="" ${preferred === "" ? "selected" : ""}>${esc(t("modelAuto"))}</option>`,
    ];
    if (preferred && !listedIds.has(preferred)) {
      seen.add(preferred);
      const label = isInactiveExtPref ? `${preferred} (${t("extModelInactive")})` : preferred;
      options.push(`<option value="${esc(preferred)}" selected>${esc(label)}</option>`);
    }
    for (const m of codexCliModels.slice(0, 32)) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      options.push(`<option value="${esc(m.id)}" ${preferred === m.id ? "selected" : ""}>${esc(m.id)}</option>`);
    }
    for (const m of extCliModels.slice(0, 24)) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      options.push(`<option value="${esc(m.id)}" ${preferred === m.id ? "selected" : ""}>${esc(m.id)}</option>`);
    }
    return `
      <label class="cc-deck-select">
        <span>${esc(t("model"))}</span>
        <select class="cc-select" id="cc-model-select">${options.join("")}</select>
      </label>
    `;
  }

  function getAvailableEffortsForModel(modelInfo) {
    const merged = (modelsState && Array.isArray(modelsState.models)) ? modelsState.models : [];
    const normalizeList = (arr) => {
      const out = [];
      const seen = new Set();
      for (const item of arr || []) {
        const val = String(item || "").trim().toLowerCase();
        if (!val || seen.has(val)) continue;
        seen.add(val);
        out.push(val);
      }
      return out;
    };
    if (modelInfo && modelInfo.source !== "external" && Array.isArray(modelInfo.reasoningEfforts)) {
      return {
        strict: true,
        efforts: normalizeList(modelInfo.reasoningEfforts),
      };
    }
    if (modelInfo && modelInfo.source === "external" && typeof modelInfo.id === "string" && modelInfo.id.includes("/")) {
      const rawId = modelInfo.id.slice(modelInfo.id.indexOf("/") + 1);
      const sibling = merged.find((m) => m && m.source !== "external" && m.id === rawId && Array.isArray(m.reasoningEfforts) && m.reasoningEfforts.length > 0);
      if (sibling) {
        return { strict: false, efforts: normalizeList(sibling.reasoningEfforts) };
      }
    }
    const discoveredUnion = [];
    for (const m of merged) {
      if (m && m.source !== "external" && Array.isArray(m.reasoningEfforts)) {
        discoveredUnion.push(...m.reasoningEfforts);
      }
    }
    const unionNorm = normalizeList(discoveredUnion);
    return {
      strict: false,
      efforts: unionNorm.length > 0 ? unionNorm : ["low", "medium", "high", "xhigh"],
    };
  }

  function renderEffortSelect(settings) {
    const preferred = String((settings && settings.preferredReasoningEffort) || "").trim().toLowerCase();
    const modelInfo = getSelectedModelInfo(settings);
    const { strict, efforts } = getAvailableEffortsForModel(modelInfo);
    const opts = [
      `<option value="" ${preferred === "" ? "selected" : ""}>${esc(t("effortAuto"))}</option>`,
    ];
    const seen = new Set([""]);
    for (const effort of efforts) {
      if (seen.has(effort)) continue;
      seen.add(effort);
      opts.push(`<option value="${esc(effort)}" ${preferred === effort ? "selected" : ""}>${esc(effort)}</option>`);
    }
    const unsupportedSaved = Boolean(preferred && !seen.has(preferred) && strict);
    if (preferred && !seen.has(preferred)) {
      const label = unsupportedSaved ? `${preferred} (${t("effortUnsupported")})` : preferred;
      opts.push(`<option value="${esc(preferred)}" selected>${esc(label)}</option>`);
    }
    return `
      <label class="cc-deck-select" ${unsupportedSaved ? `title="${esc(t("effortUnsupported"))}"` : ""}>
        <span>${esc(t("effort"))}</span>
        <select class="cc-select" id="cc-effort-select">${opts.join("")}</select>
      </label>
    `;
  }

  function tierDisplayLabel(id, fallbackName) {
    if (id === "priority") return t("tierFast");
    if (id === "ultrafast") return t("tierUltrafast");
    if (id === "flex") return t("tierFlex");
    if (id === "standard") return t("tierStandard");
    return fallbackName || id;
  }

  function getSelectedModelInfo(settings) {
    const preferredModel = (settings && settings.preferredModel) || "";
    const merged = (modelsState && Array.isArray(modelsState.models)) ? modelsState.models : [];
    if (preferredModel) {
      const found = merged.find((m) => m && m.id === preferredModel) || null;
      if (found && found.source === "external") {
        return { ...found, serviceTiers: [] };
      }
      if (!found && preferredModel.includes("/")) {
        const extProviders = (snapshot && Array.isArray(snapshot.externalProviders)) ? snapshot.externalProviders : [];
        const provId = preferredModel.slice(0, preferredModel.indexOf("/")).toLowerCase();
        if (extProviders.some((p) => p && p.id === provId)) {
          return { id: preferredModel, source: "external", serviceTiers: [] };
        }
      }
      return found;
    }
    return merged.find((m) => m && m.isDefault && m.source !== "external") || null;
  }

  function renderServiceTierSelect(settings) {
    const preferredTier = (settings && settings.preferredServiceTier) || "";
    const modelInfo = getSelectedModelInfo(settings);
    const modelTiers = modelInfo
      ? (Array.isArray(modelInfo.serviceTiers) ? modelInfo.serviceTiers : [])
      : [{ id: "priority", name: "Fast" }, { id: "ultrafast", name: "Ultrafast" }, { id: "flex", name: "Flex" }];
    const opts = [
      `<option value="" ${preferredTier === "" ? "selected" : ""}>${esc(t("tierAuto"))}</option>`,
      `<option value="standard" ${preferredTier === "standard" ? "selected" : ""}>${esc(t("tierStandard"))}</option>`,
    ];
    const seen = new Set(["", "standard"]);
    for (const tier of modelTiers) {
      if (!tier || !tier.id || seen.has(tier.id) || !PERSISTABLE_SERVICE_TIERS.has(tier.id)) continue;
      seen.add(tier.id);
      opts.push(`<option value="${esc(tier.id)}" ${preferredTier === tier.id ? "selected" : ""}>${esc(tierDisplayLabel(tier.id, tier.name))}</option>`);
    }
    const unsupportedSaved = Boolean(preferredTier && !seen.has(preferredTier));
    if (unsupportedSaved) {
      opts.push(`<option value="${esc(preferredTier)}" selected>${esc(tierDisplayLabel(preferredTier))} (${esc(t("tierUnsupported"))})</option>`);
    }
    return `
      <label class="cc-deck-select" ${unsupportedSaved ? `title="${esc(t("tierUnsupported"))}"` : ""}>
        <span>${esc(t("speedTier"))}</span>
        <select class="cc-select" id="cc-tier-select">${opts.join("")}</select>
      </label>
    `;
  }

  function renderUpdateBar() {
    const uc = snapshot && snapshot.updateCheck;
    if (!uc || !uc.updateAvailable || !uc.latestVersion || dismissedUpdateVersions.has(uc.latestVersion)) return "";
    const safeUrl = typeof uc.releaseUrl === "string" && /^https:\/\//i.test(uc.releaseUrl) ? uc.releaseUrl : "";
    const text = t("updateBanner")
      .replace("{latest}", uc.latestVersion)
      .replace("{current}", uc.currentVersion || (snapshot && snapshot.version) || "dev");
    return `
      <div class="cc-update-bar" id="cc-update-bar">
        <span>${esc(text)}${safeUrl ? ` · <a id="cc-update-link" href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">${esc(t("viewRelease"))}</a>` : ""}</span>
        <button class="cc-btn cc-update-dismiss" id="cc-dismiss-update" title="Dismiss">×</button>
      </div>
    `;
  }

  function formatFindingsForDraft(reviewResult) {
    if (!reviewResult || typeof reviewResult !== "object") return "";
    const lines = [];
    if (reviewResult.summary) lines.push(String(reviewResult.summary).trim());
    const findings = Array.isArray(reviewResult.findings) ? reviewResult.findings : [];
    findings.forEach((f, idx) => {
      const loc = f.file ? `${f.file}${f.line ? `:${f.line}` : ""} — ` : "";
      const detail = f.detail ? `: ${f.detail}` : "";
      const sug = f.suggestion ? ` (Suggestion: ${f.suggestion})` : "";
      lines.push(`${idx + 1}. [${f.severity || "medium"}] ${loc}${f.title || ""}${detail}${sug}`);
    });
    return lines.filter(Boolean).join("\n");
  }

  function getReworkableTasks(allTasks) {
    return (Array.isArray(allTasks) ? allTasks : []).filter(
      (tk) => tk && tk.status === "completed" && tk.codexThreadId && !tk.ephemeral
    );
  }

  function isWritableImplCandidate(tk) {
    if (!tk || tk.kind === "external_ask" || tk.sandbox === "read-only") return false;
    return tk.role === "implementer" || tk.role === "refactorer" || tk.kind === "rework";
  }

  function getEffectiveTaskPath(tk) {
    if (!tk) return "";
    if (tk.worktree && !tk.worktreePath) return "";
    return normWsPath(tk.worktreePath || tk.cwd);
  }

  function pickDefaultReworkTarget(selectedTask, allTasks) {
    const candidates = getReworkableTasks(allTasks);
    if (!selectedTask) return "";
    const isReview = selectedTask.role === "reviewer" || selectedTask.kind === "review" || Boolean(selectedTask.reviewResult);
    if (isReview) {
      const selPath = getEffectiveTaskPath(selectedTask);
      if (!selPath) return "";
      const sameRepoImpls = candidates.filter((tk) => {
        if (tk.taskId === selectedTask.taskId || !isWritableImplCandidate(tk)) return false;
        const tkPath = getEffectiveTaskPath(tk);
        return Boolean(tkPath && tkPath === selPath);
      });
      if (sameRepoImpls.length === 0) return "";
      const distinctChains = new Set(sameRepoImpls.map((tk) => tk.reworkRootTaskId || tk.taskId));
      return distinctChains.size === 1 ? sameRepoImpls[0].taskId : "";
    }
    if (selectedTask.status === "completed" && selectedTask.codexThreadId && !selectedTask.ephemeral && !(selectedTask.worktree && !selectedTask.worktreePath)) {
      return selectedTask.taskId;
    }
    return "";
  }

  function renderTrendChart(days) {
    if (!Array.isArray(days) || days.length === 0) {
      return `<div class="cc-empty" style="padding:18px">—</div>`;
    }
    const vals = days.map((d) => (trendMetric === "tokens" ? Number(d.tokens || 0) : Number(d.runs || 0)));
    const maxVal = Math.max(1, ...vals);
    const W = 560;
    const H = 178;
    const padL = 38;
    const padR = 12;
    const padT = 16;
    const padB = 26;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const step = plotW / days.length;
    const barW = Math.min(36, Math.max(14, step * 0.56));

    const gridLines = [0, 0.5, 1].map((frac) => {
      const y = padT + plotH * (1 - frac);
      const tickVal = Math.round(maxVal * frac);
      const label = trendMetric === "tokens" ? fmtTokens(tickVal) : String(tickVal);
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="currentColor" stroke-opacity="0.14" stroke-dasharray="3 3" />
        <text x="${padL - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="currentColor" fill-opacity="0.55" font-size="10" font-family="ui-monospace,monospace">${esc(label)}</text>
      `;
    }).join("");

    const bars = days.map((d, i) => {
      const val = vals[i];
      const barH = val > 0 ? Math.max(4, (val / maxVal) * plotH) : 2;
      const x = padL + i * step + (step - barW) / 2;
      const y = padT + plotH - barH;
      const failFrac = trendMetric === "runs" && d.runs > 0 && d.failed > 0 ? d.failed / d.runs : 0;
      const failH = failFrac > 0 ? Math.max(3, barH * failFrac) : 0;
      const isHover = hoveredDayIdx === i;
      const fill = val === 0 ? "rgba(148,163,184,0.22)" : (isHover ? "#7dd3fc" : "#38bdf8");
      return `
        <g data-chart-idx="${i}" style="cursor:pointer">
          <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="4" fill="${fill}" />
          ${failH > 0 ? `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${failH.toFixed(1)}" rx="3" fill="#f87171" />` : ""}
          <text x="${(x + barW / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="currentColor" fill-opacity="${isHover ? "0.95" : "0.6"}" font-size="10.5" font-family="ui-monospace,monospace">${esc(d.label || d.date.slice(5))}</text>
        </g>
      `;
    }).join("");

    const focusIdx = hoveredDayIdx >= 0 && hoveredDayIdx < days.length ? hoveredDayIdx : days.length - 1;
    const focusDay = days[focusIdx];
    const tipText = `${focusDay.date}: ${focusDay.runs} ${t("runs")} (${focusDay.completed} ok, ${focusDay.failed} err) · ${fmtTokens(focusDay.tokens)} ${t("tokens")}`;

    return `
      <div class="cc-chart-wrap">
        <svg class="cc-chart-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
          ${gridLines}
          ${bars}
        </svg>
        <div class="cc-chart-tip">
          <span>${esc(tipText)}</span>
          <span>7d</span>
        </div>
      </div>
    `;
  }

  function normWsPath(p) {
    const s = String(p || "").trim().replace(/[\\/]+$/, "");
    return /^[A-Za-z]:[\\/]/.test(s) ? s.replace(/\\/g, "/").toLowerCase() : s;
  }

  function getActiveSession() {
    const sessions = (snapshot && Array.isArray(snapshot.sessions)) ? snapshot.sessions : [];
    const tasks = (snapshot && Array.isArray(snapshot.tasks)) ? snapshot.tasks : [];
    const sel = tasks.find((tk) => tk.taskId === selectedTaskId) || tasks[0] || null;
    if (sel) {
      if (sel.sessionKey) {
        const byKey = sessions.find((s) => s.key === sel.sessionKey);
        if (byKey) return byKey;
      }
      const selCwd = normWsPath(sel.cwd);
      if (selCwd) {
        const byCwd = sessions.find((s) => normWsPath(s.cwd) === selCwd || normWsPath(s.key) === selCwd);
        if (byCwd) return byCwd;
      }
      return null;
    }
    return sessions[0] || null;
  }

  function renderSharedSessionBriefCard() {
    const sess = getActiveSession();
    const tasks = (snapshot && Array.isArray(snapshot.tasks)) ? snapshot.tasks : [];
    const selTask = tasks.find((tk) => tk.taskId === selectedTaskId) || tasks[0] || null;
    const fallbackCwd = (sess && sess.cwd) || (selTask && selTask.cwd) || "";

    if (editingSession) {
      return `
        <div class="cc-card cc-session-card">
          <div class="cc-card-head">
            <h3 class="cc-section-title">${esc(t("sharedBriefTitle"))}</h3>
            <div style="display:flex;gap:6px">
              <button class="cc-btn" id="cc-cancel-session">${esc(t("cancelEdit"))}</button>
              <button class="cc-btn cc-btn-primary" id="cc-save-session">${esc(t("saveBrief"))}</button>
            </div>
          </div>
          <div class="cc-form-grid">
            <div class="cc-field" style="grid-column:1 / -1">
              <label>${esc(t("goalLabel"))}</label>
              <input class="cc-input" id="f-sess-goal" value="${esc(sessionDraft.goal)}" placeholder="e.g. Ship shared session memory and 1-click model selector" />
            </div>
            <div class="cc-field">
              <label>${esc(t("decisionsLabel"))}</label>
              <textarea class="cc-textarea" id="f-sess-decisions">${esc(sessionDraft.decisions)}</textarea>
            </div>
            <div class="cc-field">
              <label>${esc(t("constraintsLabel"))}</label>
              <textarea class="cc-textarea" id="f-sess-constraints">${esc(sessionDraft.constraints)}</textarea>
            </div>
          </div>
        </div>
      `;
    }

    return `
      <div class="cc-card cc-session-card">
        <div class="cc-card-head">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <h3 class="cc-section-title">${esc(t("sharedBriefTitle"))}</h3>
            ${sess && sess.turnCount ? `<span class="cc-badge reused">${esc(String(sess.turnCount))} turns synced</span>` : ""}
            ${sess && sess.activeThreadId ? `<span class="cc-badge worktree">${esc(t("warmThreadLabel"))}: ${esc(sess.activeThreadId.slice(0, 14))}…</span>` : ""}
          </div>
          <div style="display:flex;gap:6px">
            <button class="cc-btn cc-btn-primary" id="cc-edit-session">${esc(t("editBrief"))}</button>
            ${sess ? `<button class="cc-btn cc-btn-danger" id="cc-clear-session" data-sess-key="${esc(sess.key)}">${esc(t("clearBrief"))}</button>` : ""}
          </div>
        </div>
        ${!sess
          ? `<div style="font-size:12px;color:var(--cc-text-muted)">${esc(t("sharedBriefEmpty"))}${fallbackCwd ? ` (<code class="cc-mono">${esc(fallbackCwd)}</code>)` : ""}</div>`
          : `<div class="cc-meta-item" style="margin-bottom:2px">
               <span class="cc-meta-k">${esc(t("goalLabel"))} (${esc(sess.label || sess.cwd || sess.key)})</span>
               <span style="font-size:13px;font-weight:600">${esc(sess.goal || "—")}</span>
             </div>
             <div class="cc-brief-cols">
               <div class="cc-meta-item">
                 <span class="cc-meta-k">${esc(t("decisionsViewLabel"))}</span>
                 ${(sess.decisions || []).length === 0
                   ? `<span style="color:var(--cc-text-dim)">—</span>`
                   : `<ul class="cc-list-items">${sess.decisions.slice(-4).map((d) => `<li>${esc(d)}</li>`).join("")}</ul>`}
               </div>
               <div class="cc-meta-item">
                 <span class="cc-meta-k">${esc(t("constraintsViewLabel"))}</span>
                 ${(sess.constraints || []).length === 0
                   ? `<span style="color:var(--cc-text-dim)">—</span>`
                   : `<ul class="cc-list-items">${sess.constraints.slice(-4).map((c) => `<li>${esc(c)}</li>`).join("")}</ul>`}
               </div>
             </div>
             ${(sess.recentHandoffs || []).length > 0 ? `
               <div style="font-size:11.5px;color:var(--cc-text-muted);padding-top:4px;border-top:1px solid var(--cc-border)">
                 <strong>${esc(t("recentHandoffs"))}:</strong> ${sess.recentHandoffs.slice(-3).map((h) => `[${h.role}] ${h.summary}`).map(esc).join("  ·  ")}
               </div>` : ""}`}
      </div>
    `;
  }

  function renderOverviewTab(health, settings) {
    const tel = (snapshot && snapshot.telemetry) || {};
    const days = Array.isArray(tel.dailyTrend) ? tel.dailyTrend : [];
    const byRole = tel.byRole && typeof tel.byRole === "object" ? Object.entries(tel.byRole) : [];
    const byProject = Array.isArray(tel.byProject) ? tel.byProject : [];

    // Separate provider-reported usage, server cache ratio, and local handoff compaction estimate (R06-D)
    const pu = tel.providerUsage && typeof tel.providerUsage === "object" ? tel.providerUsage : null;
    const hc = tel.handoffCompression && typeof tel.handoffCompression === "object" ? tel.handoffCompression : null;
    const sc = tel.sessionContinuity && typeof tel.sessionContinuity === "object" ? tel.sessionContinuity : null;

    const usageAvailable = pu ? Boolean(pu.available) : Boolean((tel.totalInputTokens || 0) > 0 || (tel.totalOutputTokens || 0) > 0);
    const providerInput = pu ? Number(pu.inputTokens || 0) : Number(tel.totalInputTokens || 0);
    const providerCached = pu ? Number(pu.cachedInputTokens || 0) : Number(tel.totalCachedTokens || 0);
    const providerTotal = pu ? Number(pu.totalTokens || 0) : Number(tel.totalTokens || 0);
    const cacheRateValue = !usageAvailable
      ? t("usageUnknown")
      : (providerInput > 0
          ? `${pu && typeof pu.cacheHitRate === "number" ? pu.cacheHitRate : Math.round((providerCached / providerInput) * 100)}%`
          : "—");
    const savedChars = hc ? Number(hc.savedChars || 0) : 0;
    const estAvoidedTok = hc ? Number(hc.estimatedTokensAvoided || 0) : Math.round(savedChars / 4);
    const warmTurns = sc ? Number(sc.reusedThreadRuns || 0) : Number(tel.reusedSessionRuns || 0);
    const sharedBriefs = sc ? Number(sc.briefSharedRuns || 0) : 0;
    const tokensDisplay = usageAvailable ? fmtTokens(providerTotal) : t("usageUnknown");
    const tokensSub = usageAvailable
      ? `${fmtTokens(providerCached)} / ${fmtTokens(providerInput)} cached (provider)`
      : (lang === "zh" ? "提供方未上报用量" : "usage not reported by provider");
    const compactionSub = lang === "zh"
      ? `压缩 ${savedChars} 字符 · 估算少传约 ${estAvoidedTok} tok (本地估算) · ${warmTurns} 热线程 / ${sharedBriefs} 简报`
      : `${savedChars} chars compacted · ~${estAvoidedTok} tok est. (local) · ${warmTurns} warm turns / ${sharedBriefs} briefs`;

    return `
      <div class="cc-page">
        ${renderQuotaOrRelayBanner(health, settings)}
        <div class="cc-kpi-grid">
          <div class="cc-kpi-card">
            <div class="cc-kpi-label">${esc(t("kpiRuns"))}</div>
            <div class="cc-kpi-value">${esc(tel.totalRuns || 0)}</div>
            <div class="cc-kpi-sub">${esc(tel.completedRuns || 0)} ok · ${esc(tel.failedRuns || 0)} err</div>
          </div>
          <div class="cc-kpi-card">
            <div class="cc-kpi-label">${esc(t("kpiSuccess"))}</div>
            <div class="cc-kpi-value" style="color:var(--cc-success)">${esc(tel.successRate || 0)}%</div>
            <div class="cc-kpi-sub">${esc(tel.cancelledRuns || 0)} cancelled</div>
          </div>
          <div class="cc-kpi-card">
            <div class="cc-kpi-label">${esc(t("kpiTokens"))}</div>
            <div class="cc-kpi-value">${esc(tokensDisplay)}</div>
            <div class="cc-kpi-sub">${esc(tokensSub)}</div>
          </div>
          <div class="cc-kpi-card highlight">
            <div class="cc-kpi-label">${esc(t("kpiEfficiency"))}</div>
            <div class="cc-kpi-value" style="color:var(--cc-success)">${esc(cacheRateValue)}</div>
            <div class="cc-kpi-sub">${esc(compactionSub)}</div>
          </div>
          <div class="cc-kpi-card">
            <div class="cc-kpi-label">${esc(t("kpiAvgDur"))}</div>
            <div class="cc-kpi-value">${esc(tel.avgDurationSec || 0)}s</div>
            <div class="cc-kpi-sub">${esc((snapshot && snapshot.stats && snapshot.stats.running) || 0)} active now</div>
          </div>
        </div>

        ${renderSharedSessionBriefCard()}

        <div class="cc-grid-2">
          <div class="cc-card">
            <div class="cc-card-head">
              <h3 class="cc-section-title">${esc(t("trendTitle"))}</h3>
              <div class="cc-seg">
                <button class="cc-seg-btn ${trendMetric === "runs" ? "active" : ""}" data-metric="runs">${esc(t("metricRuns"))}</button>
                <button class="cc-seg-btn ${trendMetric === "tokens" ? "active" : ""}" data-metric="tokens">${esc(t("metricTokens"))}</button>
              </div>
            </div>
            ${renderTrendChart(days)}
          </div>

          <div class="cc-card">
            <div class="cc-card-head">
              <h3 class="cc-section-title">${esc(t("byRole"))}</h3>
            </div>
            ${byRole.length === 0
              ? `<div class="cc-empty" style="padding:18px">—</div>`
              : `<table class="cc-table">
                   <thead><tr><th>${esc(t("role"))}</th><th>${esc(t("runs"))}</th><th>${esc(t("tokens"))}</th></tr></thead>
                   <tbody>
                     ${byRole.slice(0, 6).map(([role, st]) => `
                       <tr>
                         <td><span class="cc-badge role">${esc(role)}</span></td>
                         <td class="cc-mono">${esc(st.runs || 0)}</td>
                         <td class="cc-mono">${esc(fmtTokens(st.tokens || 0))}</td>
                       </tr>
                     `).join("")}
                   </tbody>
                 </table>`}
          </div>
        </div>

        <div class="cc-card">
          <div class="cc-card-head">
            <h3 class="cc-section-title">${esc(t("byProject"))}</h3>
          </div>
          ${byProject.length === 0
            ? `<div class="cc-empty" style="padding:14px">—</div>`
            : `<table class="cc-table">
                 <thead><tr><th>${esc(t("project"))}</th><th>${esc(t("runs"))}</th><th>${esc(t("tokens"))}</th></tr></thead>
                 <tbody>
                   ${byProject.slice(0, 6).map((p) => `
                     <tr>
                       <td class="cc-mono">${esc(p.project)}</td>
                       <td class="cc-mono">${esc(p.runs || 0)}</td>
                       <td class="cc-mono">${esc(fmtTokens(p.tokens || 0))}</td>
                     </tr>
                   `).join("")}
                 </tbody>
               </table>`}
        </div>
      </div>
    `;
  }

  function renderTaskCard(task) {
    const active = task.taskId === selectedTaskId ? "active" : "";
    const statusCls = "status-" + (task.status || "running");
    const wt = task.worktree ? `<span class="cc-badge worktree">worktree</span>` : "";
    const reused = task.reusedSession ? `<span class="cc-badge reused">${esc(t("reusedBadge"))}</span>` : "";
    const prov = task.provider ? `<span class="cc-badge">${esc(task.provider)}</span>` : "";
    const mod = task.model ? `<span class="cc-badge">${esc(task.model)}</span>` : "";
    const tierBadge = task.serviceTier ? `<span class="cc-badge ${task.serviceTierDegraded ? "status-failed" : "worktree"}">${esc(task.serviceTier)}</span>` : "";
    const reworkHistCount = typeof task.reworkHistoryCount === "number"
      ? task.reworkHistoryCount
      : (Array.isArray(task.reworkHistory) ? task.reworkHistory.length : 0);
    const reworkBadge = task.reworkRound > 0
      ? `<span class="cc-badge role">${esc(t("reworkRoundBadge").replace("{n}", String(task.reworkRound)))}</span>`
      : (reworkHistCount > 0
          ? `<span class="cc-badge role">${esc(String(reworkHistCount))} rework</span>`
          : "");
    const deltaCount = task.gitDelta && Array.isArray(task.gitDelta.allTouchedFiles)
      ? task.gitDelta.allTouchedFiles.length
      : (task.filesChanged ? task.filesChanged.length : 0);
    const filesBadge = deltaCount > 0 ? `<span class="cc-badge">${deltaCount} files</span>` : "";
    return `
      <button class="cc-task-card ${active}" data-task-id="${esc(task.taskId)}">
        <div class="cc-task-top">
          <span class="cc-task-title">${esc(task.title || task.taskId)}</span>
          <span class="cc-badge ${statusCls}">${esc(task.phase || task.status)}</span>
        </div>
        <div class="cc-badge-row">
          <span class="cc-badge role">${esc(task.roleLabel || task.role)}</span>
          ${reworkBadge}
          ${reused}
          ${prov}
          ${mod}
          ${tierBadge}
          ${wt}
          ${filesBadge}
          <span class="cc-badge">${esc(fmtDur(task))}</span>
        </div>
      </button>
    `;
  }

  function renderWorkersTab(selectedTask, selectedDiff) {
    const allTasks = (snapshot && snapshot.tasks) || [];
    const q = searchQuery.trim().toLowerCase();
    const tasks = allTasks.filter((tk) => {
      if (statusFilter === "running" && tk.status !== "running" && tk.status !== "queued") return false;
      if (statusFilter === "completed" && tk.status !== "completed") return false;
      if (statusFilter === "failed" && tk.status !== "failed") return false;
      if (!q) return true;
      const hay = `${tk.title || ""} ${tk.taskId || ""} ${tk.codexThreadId || ""} ${tk.provider || ""} ${tk.model || ""}`.toLowerCase();
      return hay.includes(q);
    });
    const runningCount = (snapshot && snapshot.stats && snapshot.stats.running) || 0;

    let inspectorHtml = `<div class="cc-empty">${esc(t("inspectorEmpty"))}</div>`;
    if (selectedTask) {
      const canCancel = selectedTask.status === "running" || selectedTask.status === "queued";
      const canSendToChat = Boolean(capabilities && capabilities.message);
      const delta = selectedTask.gitDelta;
      const files = delta && Array.isArray(delta.allTouchedFiles) && delta.allTouchedFiles.length > 0
        ? delta.allTouchedFiles.map((p) => ({ path: p, kind: "delta" }))
        : (selectedTask.filesChanged || []);
      const u = selectedTask.usage;
      const tokenText = u ? `${u.inputTokens || 0} / ${u.cachedInputTokens || 0} / ${u.outputTokens || 0}` : "—";
      const diffCwd = selectedTask.worktreePath || selectedTask.cwd || "";
      const modelEff = `${selectedTask.model || "auto"}${selectedTask.reasoningEffort ? ` (${selectedTask.reasoningEffort})` : ""}${selectedTask.serviceTier ? ` · ${selectedTask.serviceTier}` : ""}`;
      const reworkableTasks = getReworkableTasks(allTasks);
      const canReworkSelected = selectedTask.status === "completed" && Boolean(selectedTask.codexThreadId) && !selectedTask.ephemeral;
      const canReworkFromReview = reworkableTasks.length > 0;

      const findings = selectedTask.reviewResult && Array.isArray(selectedTask.reviewResult.findings)
        ? selectedTask.reviewResult.findings
        : [];
      const revCov = selectedTask.reviewCoverage || null;
      const revAcc = selectedTask.reviewAcceptance || null;
      const incompleteCoverage = Boolean(revCov && revCov.complete === false);
      const verdictDisplay = selectedTask.reviewResult
        ? (selectedTask.reviewResult.verdict === "approve" && revAcc && revAcc.approved === false
            ? `${selectedTask.reviewResult.verdict} (not auto-approved — coverage ${revCov ? revCov.status : "incomplete"})`
            : selectedTask.reviewResult.verdict)
        : "";
      const reviewSection = selectedTask.reviewResult
        ? `<div class="cc-card">
             <div class="cc-card-head">
               <h3 class="cc-section-title">${esc(t("reviewFindings"))} — ${esc(verdictDisplay)} (${esc(selectedTask.reviewResult.riskLevel)})</h3>
               ${canReworkFromReview ? `<button class="cc-btn cc-btn-warn" id="cc-rework-from-review">${esc(t("reworkFromReview"))}</button>` : ""}
             </div>
             ${incompleteCoverage ? `<div class="cc-warn-callout">${esc(revCov.warning || `Incomplete review coverage (${revCov.status}); automatic approval is blocked.`)}</div>` : ""}
             <div style="font-size:12px">${esc(selectedTask.reviewResult.summary || "")}</div>
             ${findings.length === 0 ? "" : `
               <table class="cc-table">
                 <thead><tr><th>${esc(t("sev"))}</th><th>${esc(t("file"))}</th><th>${esc(t("finding"))}</th><th>${esc(t("suggestion"))}</th></tr></thead>
                 <tbody>
                   ${findings.map((f) => `
                     <tr>
                       <td><span class="cc-sev ${esc(f.severity)}">${esc(f.severity)}</span></td>
                       <td class="cc-mono">${esc(f.file)}${f.line ? ":" + esc(f.line) : ""}</td>
                       <td><strong>${esc(f.title)}</strong><div>${esc(f.detail)}</div></td>
                       <td>${esc(f.suggestion || "")}</td>
                     </tr>
                   `).join("")}
                 </tbody>
               </table>`}
           </div>`
        : "";

      const isSubmittingRework = submittingReworkDraft === reworkDraft;
      const reworkDrawerHtml = reworkOpen
        ? `<div class="cc-card cc-rework-card">
             <div class="cc-card-head">
               <h3 class="cc-section-title">${esc(t("reworkTitle"))}</h3>
               <button class="cc-btn" id="cc-cancel-rework">${esc(t("cancelEdit"))}</button>
             </div>
             <div class="cc-form-grid">
               <div class="cc-field" style="grid-column:1 / -1">
                 <label>${esc(t("reworkTargetLabel"))}</label>
                 <select class="cc-select" id="f-rework-target" style="max-width:none;width:100%" ${isSubmittingRework ? "disabled" : ""}>
                   <option value="" ${!reworkDraft.targetTaskId ? "selected" : ""}>${esc(t("reworkSelectPlaceholder"))}</option>
                   ${reworkableTasks.map((tk) => {
                     const wsName = tk.cwd ? String(tk.cwd).replace(/[\\/]+$/, "").split(/[\\/]/).pop() : "";
                     const label = `${tk.title || tk.taskId} (${tk.taskId}${wsName ? ` · ${wsName}` : ""})`;
                     return `<option value="${esc(tk.taskId)}" ${reworkDraft.targetTaskId === tk.taskId ? "selected" : ""}>${esc(label)}</option>`;
                   }).join("")}
                 </select>
               </div>
               <div class="cc-field">
                 <label>${esc(t("reworkTierLabel"))}</label>
                 <select class="cc-select" id="f-rework-tier" style="max-width:none;width:100%" ${isSubmittingRework ? "disabled" : ""}>
                   <option value="" ${reworkDraft.serviceTier === "" ? "selected" : ""}>${esc(t("reworkInheritTier"))}</option>
                   <option value="standard" ${reworkDraft.serviceTier === "standard" ? "selected" : ""}>${esc(t("tierStandard"))}</option>
                   <option value="priority" ${reworkDraft.serviceTier === "priority" ? "selected" : ""}>${esc(t("tierFast"))}</option>
                   <option value="ultrafast" ${reworkDraft.serviceTier === "ultrafast" ? "selected" : ""}>${esc(t("tierUltrafast"))}</option>
                   <option value="flex" ${reworkDraft.serviceTier === "flex" ? "selected" : ""}>${esc(t("tierFlex"))}</option>
                 </select>
               </div>
               <div class="cc-field" style="grid-column:1 / -1">
                 <label>${esc(t("reworkFeedbackLabel"))}</label>
                 <textarea class="cc-textarea" id="f-rework-feedback" style="min-height:92px" ${isSubmittingRework ? "disabled" : ""}>${esc(reworkDraft.feedback)}</textarea>
               </div>
               ${reworkError ? `<div role="alert" style="grid-column:1 / -1;color:var(--cc-danger);font-size:11.5px">${esc(reworkError)}</div>` : ""}
               <div style="grid-column:1 / -1;display:flex;justify-content:flex-end;gap:6px">
                 <button class="cc-btn cc-btn-warn" id="cc-submit-rework" ${isSubmittingRework ? "disabled" : ""}>${esc(isSubmittingRework ? t("reworkSubmitting") : t("reworkSubmit"))}</button>
               </div>
             </div>
           </div>`
        : "";

      const reworkHistory = Array.isArray(selectedTask.reworkHistory) ? selectedTask.reworkHistory : [];
      const reworkHistorySection = reworkHistory.length > 0
        ? `<div class="cc-card">
             <h3 class="cc-section-title">${esc(t("reworkHistoryTitle"))} (${reworkHistory.length})</h3>
             ${reworkHistory.map((item) => `
               <div class="cc-rework-item">
                 <div class="cc-rework-head">
                   <span><strong>${esc(t("reworkRoundBadge").replace("{n}", String(item.round || 1)))}</strong> · <span class="cc-mono">${esc(item.taskId || "")}</span></span>
                   <span class="cc-badge status-${esc(item.status || "running")}">${esc(item.status || "running")}</span>
                 </div>
                 <div style="color:var(--cc-text-muted);white-space:pre-wrap">${esc(item.feedback || "")}</div>
               </div>
             `).join("")}
           </div>`
        : "";

      const hasPatch = selectedDiff && selectedDiff.available && (selectedDiff.stat || selectedDiff.patch || selectedDiff.status);
      const showDiffCard = Boolean(selectedDiff);
      const diffIsSnapshot = Boolean(selectedDiff && selectedDiff.source === "snapshot");
      const diffSourceBadge = selectedDiff
        ? (diffIsSnapshot ? t("diffSourceSnapshot") : t("diffSourceLive"))
        : t("diffSourceLive");
      const diffMetaLine = selectedDiff
        ? [
            selectedDiff.capturedAt ? `captured ${selectedDiff.capturedAt}` : (selectedDiff.readAt ? `read ${selectedDiff.readAt}` : ""),
            selectedDiff.baseHead ? `base ${String(selectedDiff.baseHead).slice(0, 8)}` : "",
            selectedDiff.complete === false ? "incomplete" : (diffIsSnapshot && selectedDiff.available ? "complete" : ""),
          ].filter(Boolean).join(" · ")
        : "";
      const incompleteList = selectedDiff && Array.isArray(selectedDiff.incompleteFiles) ? selectedDiff.incompleteFiles : [];
      const events = Array.isArray(selectedTask.recentEvents) ? selectedTask.recentEvents : [];

      inspectorHtml = `
        <div class="cc-card">
          <div class="cc-card-head">
            <h3 class="cc-section-title">${esc(t("metadata"))}</h3>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              ${selectedTask.reworkRound > 0 ? `<span class="cc-badge role">${esc(t("reworkRoundBadge").replace("{n}", String(selectedTask.reworkRound)))}</span>` : ""}
              ${selectedTask.briefShared ? `<span class="cc-badge">${esc(t("briefSharedBadge"))}</span>` : ""}
              ${selectedTask.reusedSession ? `<span class="cc-badge reused">${esc(t("reusedBadge"))}</span>` : ""}
              ${delta ? `<span class="cc-badge status-completed">${esc(t("gitDeltaBadge"))}</span>` : ""}
            </div>
          </div>
          ${selectedTask.serviceTierWarning ? `<div class="cc-warn-callout">${esc(selectedTask.serviceTierWarning)}</div>` : ""}
          <div class="cc-meta-grid">
            <div class="cc-meta-item"><span class="cc-meta-k">${esc(t("role"))}</span><span class="cc-meta-v">${esc(selectedTask.roleLabel || selectedTask.role)}</span></div>
            <div class="cc-meta-item"><span class="cc-meta-k">${esc(t("status"))}</span><span class="cc-meta-v">${esc(phaseText(selectedTask.phase || selectedTask.status))}</span></div>
            <div class="cc-meta-item"><span class="cc-meta-k">${esc(t("modelUsed"))}</span><span class="cc-meta-v">${esc(modelEff)}</span></div>
            <div class="cc-meta-item"><span class="cc-meta-k">${esc(t("sandbox"))}</span><span class="cc-meta-v">${esc(selectedTask.sandbox)}</span></div>
            <div class="cc-meta-item"><span class="cc-meta-k">${esc(t("duration"))}</span><span class="cc-meta-v">${esc(fmtDur(selectedTask))}</span></div>
            <div class="cc-meta-item"><span class="cc-meta-k">${esc(t("tokenBreakdown"))}</span><span class="cc-meta-v">${esc(tokenText)}</span></div>
            ${selectedTask.threadDecision && selectedTask.threadDecision.explanation
              ? `<div class="cc-meta-item" style="grid-column:1 / -1"><span class="cc-meta-k">${esc(t("threadSelectionLabel"))}</span><span class="cc-meta-v">${esc(selectedTask.threadDecision.reused ? (selectedTask.threadDecision.resumeSucceeded === false ? "resume_failed" : "reused") : "new_thread")} — ${esc(selectedTask.threadDecision.explanation)}</span></div>`
              : ""}
            <div class="cc-meta-item" style="grid-column:1 / -1"><span class="cc-meta-k">${esc(t("cwd"))}</span><span class="cc-meta-v">${esc(diffCwd)}</span></div>
          </div>
          ${selectedTask.codexThreadId ? `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border:1px solid var(--cc-border);border-radius:7px;background:var(--cc-bg)">
              <span class="cc-mono" style="font-size:11px;overflow:hidden;text-overflow:ellipsis">${esc(t("threadId"))}: ${esc(selectedTask.codexThreadId)}</span>
              <button class="cc-btn" id="cc-copy-thread">${esc(copiedId === selectedTask.codexThreadId ? t("copied") : t("copy"))}</button>
            </div>` : ""}
          <div class="cc-actions">
            ${canCancel ? `<button class="cc-btn cc-btn-danger" id="cc-cancel">${esc(t("cancel"))}</button>` : ""}
            ${canReworkSelected ? `<button class="cc-btn cc-btn-warn" id="cc-open-rework">${esc(t("reworkBtn"))}</button>` : ""}
            ${canSendToChat ? `<button class="cc-btn cc-btn-primary" id="cc-send-chat">${esc(t("sendToChat"))}</button>` : ""}
          </div>
        </div>
        ${reworkDrawerHtml}
        ${reworkHistorySection}
        ${reviewSection}
        ${files.length > 0 ? `
          <div class="cc-card">
            <h3 class="cc-section-title">${esc(t("filesChanged"))} (${files.length})</h3>
            <div class="cc-file-list">
              ${files.map((f) => `<button class="cc-file-link" data-open-file="${esc(f.path)}" data-cwd="${esc(diffCwd)}">${esc(f.path)}</button>`).join("")}
            </div>
          </div>` : ""}
        ${(selectedTask.lastMessage || selectedTask.error) ? `
          <div class="cc-card">
            <h3 class="cc-section-title">${esc(t("lastMessage"))}</h3>
            <pre class="cc-pre">${esc(selectedTask.lastMessage || selectedTask.error)}</pre>
          </div>` : ""}
        ${showDiffCard ? `
          <div class="cc-card">
            <div class="cc-card-head">
              <h3 class="cc-section-title">${esc(t("diffStat"))}</h3>
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
                <span class="cc-badge ${diffIsSnapshot ? "role" : "worktree"}">${esc(diffSourceBadge)}</span>
                ${selectedDiff.scoped ? `<span class="cc-badge worktree">scoped</span>` : ""}
                <div class="cc-seg">
                  <button class="cc-seg-btn ${!diffIsSnapshot ? "active" : ""}" id="cc-diff-live">${esc(t("diffSourceLive"))}</button>
                  <button class="cc-seg-btn ${diffIsSnapshot ? "active" : ""}" id="cc-diff-snapshot">${esc(t("diffSourceSnapshot"))}</button>
                </div>
              </div>
            </div>
            ${diffMetaLine ? `<div style="font-size:11px;color:var(--cc-text-muted)">${esc(diffMetaLine)}</div>` : ""}
            ${incompleteList.length > 0 ? `<div class="cc-warn-callout">Incomplete snapshot files: ${esc(incompleteList.map((f) => `${f.path} (${f.reason})`).join(", "))}</div>` : ""}
            ${selectedDiff.available
              ? `${selectedDiff.stat ? `<pre class="cc-pre" style="max-height:110px">${esc(selectedDiff.stat)}</pre>` : ""}
                 ${selectedDiff.patch ? `<pre class="cc-pre">${colorizeDiffHtml(selectedDiff.patch)}</pre>` : ""}`
              : `<div class="cc-empty" style="padding:12px">${esc(selectedDiff.reason || "Diff unavailable.")}</div>`}
          </div>` : ""}
        <div class="cc-card">
          <h3 class="cc-section-title">${esc(t("timeline"))} (${events.length})</h3>
          <div class="cc-timeline">
            ${events.length === 0
              ? `<div style="color:var(--cc-text-dim)">—</div>`
              : events.slice(-24).reverse().map((e) => `
                  <div class="cc-evt">
                    <div class="cc-evt-head"><span>${esc(e.kind)}</span><span>${esc((e.at || "").slice(11, 19))}</span></div>
                    <div>${esc(e.command ? `$ ${e.command}` : (e.text || (e.files ? e.files.map((x) => `${x.kind} ${x.path}`).join(", ") : e.kind)))}</div>
                  </div>`).join("")}
          </div>
        </div>
      `;
    }

    return `
      <div class="cc-workspace cc-workers-page">
        <aside class="cc-sidebar">
          <div class="cc-pane-head">
            <span>${esc(t("workers"))} (${tasks.length})</span>
            <span>${esc(runningCount)} ${esc(t("running"))}</span>
          </div>
          <div class="cc-filter-box">
            <input class="cc-input" id="cc-worker-search" type="search" value="${esc(searchQuery)}" placeholder="${esc(t("searchPlaceholder"))}" />
            <div class="cc-filter-pills">
              <button class="cc-filter-pill ${statusFilter === "all" ? "active" : ""}" data-status-filter="all">${esc(t("filterAll"))}</button>
              <button class="cc-filter-pill ${statusFilter === "running" ? "active" : ""}" data-status-filter="running">${esc(t("filterRunning"))}</button>
              <button class="cc-filter-pill ${statusFilter === "completed" ? "active" : ""}" data-status-filter="completed">${esc(t("filterDone"))}</button>
              <button class="cc-filter-pill ${statusFilter === "failed" ? "active" : ""}" data-status-filter="failed">${esc(t("filterFailed"))}</button>
            </div>
          </div>
          <div class="cc-task-list">
            ${tasks.length === 0 ? `<div class="cc-empty">${esc(t("emptyWorkers"))}</div>` : tasks.map(renderTaskCard).join("")}
          </div>
        </aside>
        <section class="cc-inspector">${inspectorHtml}</section>
      </div>
    `;
  }

  function renderProvidersTab(health, settings) {
    const custom = (health && health.auth && health.auth.customProvider) || {};
    const profiles = Array.isArray(custom.providers) ? custom.providers : [];
    const preferred = (settings && settings.preferredProvider) || "";
    const activeModel = (settings && settings.preferredModel) || "";
    const fastModel = (settings && settings.fastModel) || "";
    const activeEffort = (settings && settings.preferredReasoningEffort) || "";
    const activeTier = (settings && settings.preferredServiceTier) || "";
    const extProviders = (snapshot && snapshot.externalProviders) || [];
    const presets = (snapshot && snapshot.providerPresets) || {};
    const allModels = (modelsState && Array.isArray(modelsState.models)) ? modelsState.models : [];

    const mq = modelQuery.trim().toLowerCase();
    const filteredModels = allModels.filter((m) => {
      if (modelSourceFilter === "codex" && m.source === "external") return false;
      if (modelSourceFilter === "external" && m.source !== "external") return false;
      if (!mq) return true;
      return `${m.id || ""} ${m.displayName || ""} ${m.source || ""}`.toLowerCase().includes(mq);
    });

    return `
      <div class="cc-page">
        <div class="cc-card">
          <div class="cc-card-head">
            <h3 class="cc-section-title">${esc(t("codexChannelsTitle"))}</h3>
            <div style="display:flex;align-items:center;gap:6px">
              <button class="cc-btn" id="cc-ping-local-btn">${esc(t("pingLocal"))}</button>
              <span class="cc-pill">${esc(t("activeChannel"))}: <strong>${esc(preferred || custom.activeProvider || "auto")}</strong></span>
            </div>
          </div>
          ${profiles.length === 0
            ? `<div class="cc-empty" style="padding:14px">No custom model_provider profiles found in ~/.codex/config.toml.</div>`
            : `<div class="cc-prov-grid">
                 ${profiles.map((p) => {
                   const isSel = preferred ? preferred === p.name : p.isActiveInConfig;
                   const probe = localProbes[p.name];
                   const latBadge = probe && typeof probe.latencyMs === "number"
                     ? `<span class="cc-latency">${probe.latencyMs}ms</span>`
                     : "";
                   const dotCls = p.endpointType === "local-loopback"
                     ? (p.localListening ? "ok" : "err")
                     : (p.configured ? "ok" : "warn");
                   const loc = p.endpointType === "local-loopback" && p.localPort
                     ? (p.localListening ? t("localOnline") : t("localOffline")).replace("{port}", String(p.localPort))
                     : (p.endpointType || "custom");
                   return `
                     <div class="cc-prov-card ${isSel ? "is-active" : ""}">
                       <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
                         <strong class="cc-mono">${esc(p.name)}</strong>
                         <span class="cc-pill"><span class="cc-dot ${dotCls}"></span>${esc(loc)} ${latBadge}</span>
                       </div>
                       <div style="font-size:11px;color:var(--cc-text-muted)">
                         ${p.envKeyName ? `env: <code>${esc(p.envKeyName)}</code> (${p.envKeyPresent ? "set" : "missing"})` : (p.hasBearerToken ? "bearer token configured" : "config.toml profile")}
                       </div>
                       <div style="display:flex;justify-content:flex-end;margin-top:4px">
                         <button class="cc-btn ${isSel ? "cc-btn-primary" : ""}" data-use-provider="${esc(p.name)}">${esc(isSel ? t("activeChannel") : t("switchTo"))}</button>
                       </div>
                     </div>`;
                 }).join("")}
               </div>`}
        </div>

        <div class="cc-card">
          <div class="cc-card-head">
            <h3 class="cc-section-title">${esc(t("modelsTitle"))} (${filteredModels.length})</h3>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <button class="cc-btn" id="cc-reset-model-auto">${esc(t("resetAutoModel"))}</button>
              <button class="cc-btn cc-btn-primary" id="cc-refresh-models">${esc(t("refreshModels"))}</button>
            </div>
          </div>

          <div class="cc-model-summary">
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
              <span class="cc-pill active-soft">${esc(t("model"))}: <strong>${esc(activeModel || t("modelAuto"))}</strong></span>
              <span class="cc-pill">${esc(t("fastModel"))}: <strong>${esc(fastModel || t("modelAuto"))}</strong></span>
              <span class="cc-pill">${esc(t("effort"))}: <strong>${esc(activeEffort || t("effortAuto"))}</strong></span>
              <span class="cc-pill">${esc(t("speedTier"))}: <strong>${esc(activeTier ? tierDisplayLabel(activeTier) : t("tierAuto"))}</strong></span>
            </div>
            <div class="cc-filter-pills">
              <button class="cc-filter-pill ${modelSourceFilter === "all" ? "active" : ""}" data-model-src="all">${esc(t("filterAll"))}</button>
              <button class="cc-filter-pill ${modelSourceFilter === "codex" ? "active" : ""}" data-model-src="codex">Codex</button>
              <button class="cc-filter-pill ${modelSourceFilter === "external" ? "active" : ""}" data-model-src="external">External</button>
            </div>
          </div>

          <input class="cc-input" id="cc-model-search" type="search" value="${esc(modelQuery)}" placeholder="${esc(t("modelSearchPlaceholder"))}" />

          ${filteredModels.length === 0
            ? `<div class="cc-empty" style="padding:14px">Click "${esc(t("refreshModels"))}" to query live Codex CLI & external models.</div>`
            : `<table class="cc-table">
                 <thead><tr><th>${esc(t("modelId"))}</th><th>${esc(t("source"))}</th><th>${esc(t("efforts"))}</th><th>${esc(t("tierColumn"))}</th><th style="text-align:right">Actions</th></tr></thead>
                 <tbody>
                   ${filteredModels.slice(0, 32).map((m) => {
                     const isDefault = activeModel === m.id;
                     const isFast = fastModel === m.id;
                     const isExt = m.source === "external";
                     const canBeDefault = !isExt || Boolean(m.allowCodexCli);
                     const sourceLabel = isExt && m.allowCodexCli ? "external · CLI" : m.source;
                     const tierLabels = Array.isArray(m.serviceTiers) && m.serviceTiers.length > 0
                       ? m.serviceTiers.map((tier) => tier.name || tier.id).join(", ")
                       : t("tierStandard");
                     return `
                       <tr>
                         <td class="cc-mono"><strong>${esc(m.id)}</strong></td>
                         <td><span class="cc-badge ${isExt ? "worktree" : "role"}">${esc(sourceLabel)}</span></td>
                         <td class="cc-mono">${esc((m.reasoningEfforts || []).join(", ") || "—")}</td>
                         <td class="cc-mono">${esc(tierLabels)}</td>
                         <td style="text-align:right;white-space:nowrap">
                           ${canBeDefault
                             ? `<button class="cc-btn ${isDefault ? "cc-btn-success" : "cc-btn-primary"}" data-set-default-model="${esc(m.id)}">${esc(isDefault ? t("isDefaultModel") : t("useDefaultModel"))}</button>`
                             : `<span class="cc-badge" title="${esc(t("askOnlyTip"))}">Ask-only</span>`}
                           <button class="cc-btn ${isFast ? "cc-btn-success" : ""}" data-set-fast-model="${esc(m.id)}">${esc(isFast ? t("isFastModel") : t("useFastModel"))}</button>
                           <button class="cc-btn" data-copy-model="${esc(m.id)}">${copiedId === m.id ? esc(t("copied")) : esc(t("copy"))}</button>
                         </td>
                       </tr>`;
                   }).join("")}
                 </tbody>
               </table>`}
        </div>

        <div class="cc-card">
          <div class="cc-card-head">
            <h3 class="cc-section-title">${esc(t("extProvidersTitle"))}</h3>
            <div style="display:flex;gap:5px;flex-wrap:wrap">
              ${Object.values(presets).map((pr) => `<button class="cc-btn" data-preset-id="${esc(pr.id)}">+ ${esc(pr.name)}</button>`).join("")}
              <button class="cc-btn cc-btn-primary" id="cc-toggle-add-prov">${esc(showAddForm ? t("cancelEdit") : t("addProvider"))}</button>
            </div>
          </div>

          ${showAddForm ? `
            <div class="cc-form-grid">
              <div class="cc-field"><label>ID (slug)${editingProviderId ? " · locked" : ""}</label><input class="cc-input" id="f-prov-id" value="${esc(editingProviderId || formDraft.id)}" ${editingProviderId ? "readonly disabled" : ""} /></div>
              <div class="cc-field"><label>Name</label><input class="cc-input" id="f-prov-name" value="${esc(formDraft.name)}" /></div>
              <div class="cc-field"><label>Base URL</label><input class="cc-input" id="f-prov-url" value="${esc(formDraft.baseUrl)}" /></div>
              <div class="cc-field"><label>Default Model</label><input class="cc-input" id="f-prov-model" value="${esc(formDraft.defaultModel)}" /></div>
              <div class="cc-field"><label>API Key (stored masked, never sent to LLM; leave blank to keep existing on same origin)</label><input class="cc-input" type="password" id="f-prov-key" placeholder="sk-..." /></div>
              <div class="cc-field" style="grid-column:1 / -1">
                <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:12px">
                  <input type="checkbox" id="f-prov-cli" ${formDraft.allowCodexCli ? "checked" : ""} />
                  <span>${esc(t("extCliCheckbox"))}</span>
                </label>
              </div>
              <div class="cc-field" style="justify-content:flex-end">
                <button class="cc-btn cc-btn-primary" id="cc-save-prov">${esc(t("saveProvider"))}</button>
              </div>
              ${providerSaveFailed ? `<div role="alert" style="grid-column:1 / -1;color:var(--cc-warning)">${esc(t("saveProviderFailed"))}</div>` : ""}
            </div>` : ""}

          ${providerActionError ? `<div role="alert" style="margin:6px 0;font-size:11.5px;color:var(--cc-warning)">${esc(providerActionError)}</div>` : ""}

          ${extProviders.length === 0
            ? `<div class="cc-empty" style="padding:14px">No external OpenAI-compatible endpoints configured yet. Click "+ DeepSeek" or "${esc(t("addProvider"))}" to enable direct routing & cost-saving ` + "`codex_ask`" + `.</div>`
            : `<div class="cc-prov-grid">
                 ${extProviders.map((ep) => `
                   <div class="cc-prov-card ${ep.enabled ? "is-active" : ""}">
                     <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
                       <strong>${esc(ep.name)} <span class="cc-mono" style="color:var(--cc-text-dim);font-size:11px">(${esc(ep.id)})</span></strong>
                       <span class="cc-pill">
                         <span class="cc-dot ${ep.lastError ? "err" : (ep.enabled ? "ok" : "")}"></span>
                         ${ep.lastLatencyMs !== null ? `<span class="cc-latency">${ep.lastLatencyMs}ms</span>` : (ep.enabled ? "ON" : "OFF")}
                       </span>
                     </div>
                     <div class="cc-mono" style="font-size:10.5px;color:var(--cc-text-muted);word-break:break-all">${esc(ep.baseUrl)}</div>
                     <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;font-size:11px;color:var(--cc-text-muted)">
                       <span>model: <code>${esc(ep.defaultModel || "—")}</code> · key: <code>${esc(ep.apiKeyPreview || "none")}</code> · ${(ep.models || []).length} models</span>
                       <span class="cc-badge ${ep.allowCodexCli ? "worktree" : ""}">${esc(ep.allowCodexCli ? t("extCliBadgeOn") : t("extCliBadgeOff"))}</span>
                     </div>
                     ${ep.lastError ? `<div style="font-size:10.5px;color:var(--cc-danger)">${esc(ep.lastError)}</div>` : ""}
                     <div style="display:flex;gap:5px;flex-wrap:wrap;justify-content:flex-end;margin-top:4px">
                       <button class="cc-btn ${ep.allowCodexCli ? "cc-btn-success" : ""}" data-toggle-ext-cli="${esc(ep.id)}" data-next-cli="${ep.allowCodexCli ? "false" : "true"}">${esc(ep.allowCodexCli ? t("extCliToggleOn") : t("extCliToggleOff"))}</button>
                       <button class="cc-btn" data-edit-ext="${esc(ep.id)}">${esc(t("editProvider"))}</button>
                       <button class="cc-btn" data-toggle-ext="${esc(ep.id)}" data-next="${ep.enabled ? "disable" : "enable"}">${ep.enabled ? "Disable" : "Enable"}</button>
                       <button class="cc-btn cc-btn-primary" data-ping-ext="${esc(ep.id)}">${esc(t("testPing"))}</button>
                       <button class="cc-btn cc-btn-danger" data-del-ext="${esc(ep.id)}">${esc(t("remove"))}</button>
                     </div>
                   </div>
                 `).join("")}
               </div>`}
        </div>
      </div>
    `;
  }

  function renderThreadsTab() {
    const appThreads = (threadsState && threadsState.appServer && Array.isArray(threadsState.appServer.threads))
      ? threadsState.appServer.threads
      : [];
    const localTasks = (threadsState && Array.isArray(threadsState.localTasks))
      ? threadsState.localTasks
      : ((snapshot && snapshot.tasks) || []);
    const sharedSessions = (snapshot && Array.isArray(snapshot.sessions)) ? snapshot.sessions : [];

    return `
      <div class="cc-page">
        <div class="cc-card cc-session-card">
          <div class="cc-card-head">
            <h3 class="cc-section-title">Shared Workspace Sessions (${sharedSessions.length})</h3>
          </div>
          ${sharedSessions.length === 0
            ? `<div class="cc-empty" style="padding:12px">No shared workspace contexts recorded yet.</div>`
            : `<table class="cc-table">
                 <thead><tr><th>Workspace</th><th>Goal</th><th>Warm Thread</th><th>Turns</th><th></th></tr></thead>
                 <tbody>
                   ${sharedSessions.map((s) => `
                     <tr>
                       <td class="cc-mono">${esc(s.label || s.cwd || s.key)}</td>
                       <td>${esc(String(s.goal || "—").slice(0, 72))}</td>
                       <td class="cc-mono" style="font-size:11px">${esc(s.activeThreadId || "—")}</td>
                       <td class="cc-mono">${esc(s.turnCount || 0)}</td>
                       <td style="text-align:right"><button class="cc-btn cc-btn-danger" data-clear-sess="${esc(s.key)}">${esc(t("clearBrief"))}</button></td>
                     </tr>
                   `).join("")}
                 </tbody>
               </table>`}
        </div>

        <div class="cc-card">
          <div class="cc-card-head">
            <h3 class="cc-section-title">${esc(t("threadsTitle"))} (${appThreads.length})</h3>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <button class="cc-btn" id="cc-refresh-threads">${esc(t("refresh"))}</button>
              <button class="cc-btn cc-btn-danger" id="cc-reset-app-server">${esc(t("resetAppServer"))}</button>
            </div>
          </div>
          ${appThreads.length === 0
            ? `<div class="cc-empty" style="padding:16px">No persistent app-server threads returned yet (${esc((threadsState && threadsState.appServer && threadsState.appServer.error) || "click Refresh")}).</div>`
            : `<table class="cc-table">
                 <thead><tr><th>Thread ID</th><th>Provider / Model</th><th>Preview</th><th>Status</th><th></th></tr></thead>
                 <tbody>
                   ${appThreads.slice(0, 25).map((th) => `
                     <tr>
                       <td class="cc-mono" style="font-size:11px">${esc(th.threadId)}</td>
                       <td class="cc-mono">${esc(th.modelProvider || "auto")} / ${esc(th.model || "—")}</td>
                       <td>${esc(String(th.preview || "").slice(0, 80))}</td>
                       <td><span class="cc-badge">${esc(th.status || "—")}</span></td>
                       <td style="text-align:right;white-space:nowrap">
                         <button class="cc-btn" data-copy-model="${esc(th.threadId)}">${copiedId === th.threadId ? esc(t("copied")) : esc(t("copy"))}</button>
                         <button class="cc-btn cc-btn-danger" data-archive-thread="${esc(th.threadId)}">${esc(t("archiveThread"))}</button>
                       </td>
                     </tr>
                   `).join("")}
                 </tbody>
               </table>`}
        </div>

        <div class="cc-card">
          <h3 class="cc-section-title">Local Conductor Sessions (${localTasks.length})</h3>
          ${localTasks.length === 0
            ? `<div class="cc-empty" style="padding:14px">—</div>`
            : `<table class="cc-table">
                 <thead><tr><th>Task ID</th><th>Role</th><th>Codex Thread</th><th>Workspace</th><th></th></tr></thead>
                 <tbody>
                   ${localTasks.slice(0, 15).map((tk) => `
                     <tr>
                       <td class="cc-mono">${esc(tk.taskId)}</td>
                       <td><span class="cc-badge role">${esc(tk.role)}</span></td>
                       <td class="cc-mono">${esc(tk.codexThreadId || "—")}</td>
                       <td class="cc-mono">${esc(tk.cwd || "")}</td>
                       <td style="text-align:right">
                         ${tk.cwd ? `<button class="cc-btn" data-clear-proj="${esc(tk.cwd)}">${esc(t("clearProject"))}</button>` : ""}
                       </td>
                     </tr>
                   `).join("")}
                 </tbody>
               </table>`}
        </div>
      </div>
    `;
  }

  function renderHealthTab(health, settings) {
    const caps = (health && health.capabilities) || {};
    const warnings = (health && Array.isArray(health.warnings) ? health.warnings : []);
    const capEntries = Object.entries(caps);
    const safety = snapshot && snapshot.safetyAudit ? snapshot.safetyAudit : null;
    const safetyPolicy = snapshot && snapshot.safetyPolicy;
    const badgeLabel = !safety
      ? "UNVERIFIED"
      : (safety.officialCliOnly && safety.officialCliProtocolOnly
          ? "OFFICIAL PROTOCOL"
          : (safety.customOverride ? "CUSTOM OVERRIDE" : "UNVERIFIED"));
    const badgeCls = safety && safety.officialCliOnly ? "safe" : "";
    const boolColor = (v) => (v === true ? "var(--cc-success)" : (v === false ? "var(--cc-warning)" : "var(--cc-text-dim)"));
    const boolStr = (v) => (v === true ? "true" : (v === false ? "false" : "unverified"));

    const toggleRow = (id, label, desc, on) => `
      <div class="cc-setting-row">
        <div>
          <div class="cc-setting-label">${esc(label)}</div>
          <div class="cc-setting-desc">${esc(desc)}</div>
        </div>
        <button class="cc-switch-btn ${on ? "is-on" : ""}" id="${esc(id)}" role="switch" aria-checked="${on ? "true" : "false"}">
          <span class="cc-switch-track"><span class="cc-switch-thumb"></span></span>
          <span>${on ? "ON" : "OFF"}</span>
        </button>
      </div>
    `;

    return `
      <div class="cc-page">
        <div class="cc-card cc-safety-card">
          <div class="cc-card-head">
            <h3 class="cc-section-title">${esc(t("safetyTitle"))}</h3>
            <span class="cc-pill ${badgeCls}"><span class="cc-dot ${safety && safety.officialCliOnly ? "ok" : "warn"}"></span><strong>${esc(badgeLabel)}</strong></span>
          </div>
          <div class="cc-cap-grid">
            <div class="cc-cap-item"><span>Binary Discovery</span><span style="color:${boolColor(safety && safety.officialCliOnly)}">${esc((safety && safety.binaryProvenance) || "unverified")}</span></div>
            <div class="cc-cap-item"><span>Official CLI Only</span><span style="color:${boolColor(safety && safety.officialCliOnly)}">${esc(boolStr(safety && safety.officialCliOnly))}</span></div>
            <div class="cc-cap-item"><span>Zero Cookie / Hijack</span><span style="color:${boolColor(safetyPolicy && safetyPolicy.noCookieOrSessionAccess)}">${esc(boolStr(safetyPolicy && safetyPolicy.noCookieOrSessionAccess))}</span></div>
            <div class="cc-cap-item"><span>Zero Key Exfiltration</span><span style="color:${boolColor(safetyPolicy && safetyPolicy.noCredentialExfiltration)}">${esc(boolStr(safetyPolicy && safetyPolicy.noCredentialExfiltration))}</span></div>
          </div>
          <div style="font-size:11.5px;color:var(--cc-text-muted)">${esc((safety && safety.note) || "Safety audit telemetry unavailable on this snapshot.")}</div>
        </div>

        <div class="cc-card">
          <h3 class="cc-section-title">${esc(t("settingsTitle"))}</h3>
          ${toggleRow("cc-set-auto-share", t("autoShareLabel"), t("autoShareDesc"), settings.autoShareSession !== false)}
          ${toggleRow("cc-set-quota-saver", t("quotaSaverLabel"), t("quotaSaverDesc"), settings.quotaSaverMode !== false)}
          ${toggleRow("cc-set-quota-banner", t("quotaBannerLabel"), t("quotaBannerDesc"), settings.showQuotaBanner !== false)}
          ${toggleRow("cc-set-ephemeral", t("ephemeralLabel"), t("ephemeralDesc"), Boolean(settings.defaultEphemeral))}
          ${toggleRow("cc-set-diff-snapshots", t("diffSnapshotsLabel"), t("diffSnapshotsDesc"), Boolean(settings.saveDiffSnapshots))}
          ${toggleRow("cc-set-telemetry", t("telemetryLabel"), t("telemetryDesc"), settings.telemetryEnabled !== false)}
          ${toggleRow("cc-set-privacy", t("privacyLabel"), t("privacyDesc"), Boolean(settings.hideTelemetryContent))}
          <div style="display:flex;justify-content:flex-end;margin-top:6px">
            <button class="cc-btn cc-btn-danger" id="cc-clear-telemetry">${esc(t("clearTelemetry"))}</button>
          </div>
        </div>

        <div class="cc-card">
          <h3 class="cc-section-title">${esc(t("healthSummary"))}</h3>
          <div class="cc-meta-grid">
            <div class="cc-meta-item"><span class="cc-meta-k">Platform</span><span class="cc-meta-v">${esc((health && health.platform) || "—")}</span></div>
            <div class="cc-meta-item"><span class="cc-meta-k">Codex CLI</span><span class="cc-meta-v">${esc((health && health.version) || "—")}</span></div>
            <div class="cc-meta-item"><span class="cc-meta-k">Dual Engine</span><span class="cc-meta-v">exec=${caps.exec ? "on" : "off"}, app-server=${caps.appServer ? "on" : "off"}</span></div>
            <div class="cc-meta-item"><span class="cc-meta-k">Auth Method</span><span class="cc-meta-v">${esc((health && health.auth && health.auth.method) || "none")}</span></div>
            <div class="cc-meta-item"><span class="cc-meta-k">Git</span><span class="cc-meta-v">${esc((health && health.git && health.git.version) || "unavailable")}</span></div>
          </div>
        </div>

        <div class="cc-card">
          <h3 class="cc-section-title">${esc(t("capabilitiesTitle"))}</h3>
          <div class="cc-cap-grid">
            ${capEntries.map(([k, v]) => `
              <div class="cc-cap-item">
                <span>${esc(k)}</span>
                <span style="color:${v ? "var(--cc-success)" : "var(--cc-text-dim)"}">${v ? "true" : "false"}</span>
              </div>
            `).join("")}
          </div>
        </div>

        <div class="cc-card">
          <h3 class="cc-section-title">${esc(t("warningsTitle"))}</h3>
          ${warnings.length === 0
            ? `<div style="color:var(--cc-success)">${esc(t("noWarnings"))}</div>`
            : warnings.map((w) => `<div class="cc-evt" style="border-color:rgba(251,191,36,0.4)">${esc(w)}</div>`).join("")}
        </div>
      </div>
    `;
  }

  function render() {
    const root = document.getElementById("app");
    if (!root) return;
    if (renderedTab) scrollPositionsByTab.set(renderedTab, getScrollPositions(root));

    const health = snapshot && snapshot.health;
    const settings = (snapshot && snapshot.settings) || {};
    const tasks = (snapshot && snapshot.tasks) || [];
    const runningCount = (snapshot && snapshot.stats && snapshot.stats.running) || 0;

    if (!selectedTaskId || !tasks.some((x) => x.taskId === selectedTaskId)) {
      selectedTaskId = (snapshot && snapshot.selectedTaskId) || (tasks[0] && tasks[0].taskId) || "";
      bridge.setSelectedTaskId(selectedTaskId, { fromSnapshot: true });
    }

    const hasSelectedTaskDetail = snapshot?.selectedTask?.taskId === selectedTaskId;
    const selectedTask = (hasSelectedTaskDetail
      ? snapshot.selectedTask
      : tasks.find((x) => x.taskId === selectedTaskId)) || null;
    const selectedDiff = hasSelectedTaskDetail ? snapshot.selectedDiff : null;

    const orbState = selectedTask ? (selectedTask.phase || selectedTask.status || "idle") : "idle";
    const binOk = Boolean(health && health.binary && health.binary.ok);
    const authOk = Boolean(health && health.auth && health.auth.configured);
    const collabEnabled = Boolean(settings.collaborationEnabled);
    const quotaSaver = settings.quotaSaverMode !== false;
    const autoShare = settings.autoShareSession !== false;

    const custom = (health && health.auth && health.auth.customProvider) || {};
    const profiles = Array.isArray(custom.providers) ? custom.providers : [];
    const currentProvName = settings.preferredProvider || custom.activeProvider || "";
    const currentProvProfile = profiles.find((p) => p.name === currentProvName) || null;
    const localOfflineMsg =
      currentProvProfile && currentProvProfile.endpointType === "local-loopback" && currentProvProfile.localListening === false
        ? t("localOfflineBanner").replace("{provider}", currentProvProfile.name).replace("{port}", String(currentProvProfile.localPort || ""))
        : "";

    let pageHtml = "";
    if (activeTab === "overview") pageHtml = renderOverviewTab(health, settings);
    else if (activeTab === "workers") pageHtml = renderWorkersTab(selectedTask, selectedDiff);
    else if (activeTab === "providers") pageHtml = renderProvidersTab(health, settings);
    else if (activeTab === "threads") pageHtml = renderThreadsTab();
    else pageHtml = renderHealthTab(health, settings);

    root.innerHTML = `
      <div class="cc-shell">
        <header class="cc-header">
          <div class="cc-brand">
            <canvas id="cc-orb-canvas" class="cc-orb-lg" width="40" height="40"></canvas>
            <div class="cc-title-wrap">
              <div class="cc-title-row">
                <span class="cc-title">${esc(t("title"))}</span>
                <span class="cc-ver">v${esc((snapshot && snapshot.version) || "dev")}</span>
              </div>
              <span class="cc-subtitle">${esc(t("subtitle"))} · ${esc(phaseText(orbState))}</span>
            </div>
          </div>
          <div class="cc-header-controls">
            <span class="cc-pill">
              <span class="cc-dot ${binOk ? (runningCount > 0 ? "pulse" : "ok") : "err"}"></span>
              <span>${esc(binOk ? `${t("okBin")} ${health && health.version ? "(" + health.version + ")" : ""}` : t("missingBin"))}</span>
            </span>
            <button class="cc-btn" id="cc-refresh">${esc(t("refresh"))}</button>
            <button class="cc-btn" id="cc-clear">${esc(t("clearFinished"))}</button>
            <button class="cc-btn" id="cc-lang">${lang === "zh" ? "EN" : "中文"}</button>
          </div>
        </header>

        <div class="cc-collab-bar ${collabEnabled ? "is-on" : ""}">
          <div class="cc-deck-top">
            <div class="cc-collab-left">
              <button class="cc-switch-btn ${collabEnabled ? "is-on" : ""}" id="cc-collab-toggle" role="switch" aria-checked="${collabEnabled ? "true" : "false"}">
                <span class="cc-switch-track"><span class="cc-switch-thumb"></span></span>
                <span>${esc(collabEnabled ? t("collabOnTitle") : t("collabOffTitle"))}</span>
              </button>
              <span class="cc-collab-desc">${esc(collabEnabled ? t("collabOnHint") : t("collabOffHint"))}</span>
            </div>
            <div class="cc-deck-controls">
              <span class="cc-pill ${quotaSaver ? "safe" : ""}">${esc(quotaSaver ? t("quotaSaverBadge") : t("quotaSaverOffBadge"))}</span>
              ${autoShare ? `<span class="cc-pill active-soft">${esc(t("sharedSessionBadge"))}</span>` : ""}
              <span class="cc-pill safe">${esc(t("officialSafeBadge"))}</span>
            </div>
          </div>
          <div class="cc-deck-bottom">
            <div class="cc-deck-controls">
              ${renderProviderSelect(health, settings)}
              ${renderModelSelect(settings)}
              ${renderEffortSelect(settings)}
              ${renderServiceTierSelect(settings)}
            </div>
          </div>
        </div>

        ${renderUpdateBar()}
        ${tierSaveError ? `<div class="cc-banner" role="alert">${esc(tierSaveError)}</div>` : ""}
        ${localOfflineMsg ? `<div class="cc-banner">${esc(localOfflineMsg)}</div>` : (!authOk && health ? `<div class="cc-banner">${esc(t("authWarn"))}</div>` : "")}

        <nav class="cc-tabs">
          <button class="cc-tab ${activeTab === "overview" ? "active" : ""}" data-tab="overview">${esc(t("tabOverview"))}</button>
          <button class="cc-tab ${activeTab === "workers" ? "active" : ""}" data-tab="workers">${esc(t("tabWorkers"))} <span class="cc-tab-badge">${tasks.length}</span></button>
          <button class="cc-tab ${activeTab === "providers" ? "active" : ""}" data-tab="providers">${esc(t("tabProviders"))}</button>
          <button class="cc-tab ${activeTab === "threads" ? "active" : ""}" data-tab="threads">${esc(t("tabThreads"))}</button>
          <button class="cc-tab ${activeTab === "health" ? "active" : ""}" data-tab="health">${esc(t("tabHealth"))}</button>
        </nav>

        <main class="cc-main">${pageHtml}</main>
      </div>
    `;
    renderedTab = activeTab;
    restoreScrollPositions(root, scrollPositionsByTab.get(renderedTab) || []);

    if (/** @type {any} */ (window).CodexConductorOrb) {
      const orbT = previewCfg && typeof previewCfg.orbTime === "number" ? previewCfg.orbTime : undefined;
      /** @type {any} */ (window).CodexConductorOrb.mount("cc-orb-canvas", orbState, orbT);
    }

    const bind = (id, fn) => {
      const el = document.getElementById(id);
      if (el) el.onclick = fn;
    };

    bind("cc-refresh", () => void bridge.refresh());
    bind("cc-clear", () => void bridge.clearFinished());
    bind("cc-lang", () => { lang = lang === "zh" ? "en" : "zh"; render(); });
    bind("cc-collab-toggle", () => void bridge.setCollabMode(!collabEnabled));
    bind("cc-refresh-quota", () => void bridge.getQuota(true));
    bind("cc-refresh-models", () => void bridge.getModels(true));
    bind("cc-reset-model-auto", () => void bridge.setModel({ model: "", fastModel: "", reasoningEffort: "", serviceTier: "" }));
    bind("cc-dismiss-update", () => {
      if (snapshot && snapshot.updateCheck && snapshot.updateCheck.latestVersion) {
        dismissedUpdateVersions.add(snapshot.updateCheck.latestVersion);
        render();
      }
    });
    const updateLink = document.getElementById("cc-update-link");
    if (updateLink) {
      updateLink.onclick = (ev) => {
        const bridgeCaps = bridge.getCapabilities ? bridge.getCapabilities() : null;
        const canOpenLinks = Boolean((bridgeCaps && bridgeCaps.openLinks) || (capabilities && capabilities.openLinks));
        const href = updateLink.getAttribute ? updateLink.getAttribute("href") : updateLink.href;
        if (canOpenLinks && typeof bridge.openExternalLink === "function" && href) {
          if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
          void bridge.openExternalLink(href);
        }
      };
    }
    bind("cc-refresh-threads", () => void bridge.manageThreads({ action: "list" }));
    bind("cc-reset-app-server", () => void bridge.manageThreads({ action: "reset_app_server" }));

    const runLocalPing = async () => {
      const res = await bridge.manageProviders({ action: "ping_local" });
      const probes = res && res.actionResult && res.actionResult.localProbes;
      if (Array.isArray(probes)) {
        for (const pr of probes) localProbes[pr.name] = pr;
        render();
      }
    };
    bind("cc-ping-local-top", () => void runLocalPing());
    bind("cc-ping-local-btn", () => void runLocalPing());

    const providerSelect = document.getElementById("cc-provider-select");
    if (providerSelect) {
      providerSelect.onchange = () => void bridge.setProvider(/** @type {HTMLSelectElement} */ (providerSelect).value);
    }

    const saveModelPatch = async (patch) => {
      try {
        const res = await bridge.setModel(patch);
        if (res && res.isError) {
          tierSaveError = (Array.isArray(res.content) && res.content[0] && res.content[0].text) || "Failed to update model settings.";
          render();
          return;
        }
        if (tierSaveError) {
          tierSaveError = "";
          render();
        }
      } catch (err) {
        tierSaveError = (err && err.message) || "Failed to update model settings.";
        render();
      }
    };

    const modelSelect = document.getElementById("cc-model-select");
    if (modelSelect) {
      modelSelect.onchange = () => saveModelPatch({ model: /** @type {HTMLSelectElement} */ (modelSelect).value });
    }

    const effortSelect = document.getElementById("cc-effort-select");
    if (effortSelect) {
      effortSelect.onchange = () => saveModelPatch({ reasoningEffort: /** @type {HTMLSelectElement} */ (effortSelect).value });
    }

    const tierSelect = document.getElementById("cc-tier-select");
    if (tierSelect) {
      tierSelect.onchange = () => saveModelPatch({ serviceTier: /** @type {HTMLSelectElement} */ (tierSelect).value });
    }

    bind("cc-edit-session", () => {
      const sess = getActiveSession();
      const tasksList = (snapshot && Array.isArray(snapshot.tasks)) ? snapshot.tasks : [];
      const selTk = tasksList.find((tk) => tk.taskId === selectedTaskId) || tasksList[0] || null;
      sessionDraft = {
        key: (sess && sess.key) || (selTk && selTk.sessionKey) || "",
        cwd: (sess && sess.cwd) || (selTk && selTk.cwd) || "",
        goal: (sess && sess.goal) || "",
        decisions: sess && Array.isArray(sess.decisions) ? sess.decisions.join("\n") : "",
        constraints: sess && Array.isArray(sess.constraints) ? sess.constraints.join("\n") : "",
      };
      editingSession = true;
      render();
    });
    const goalDraftEl = /** @type {HTMLInputElement | null} */ (document.getElementById("f-sess-goal"));
    if (goalDraftEl) goalDraftEl.oninput = () => { sessionDraft.goal = goalDraftEl.value; };
    const decDraftEl = /** @type {HTMLTextAreaElement | null} */ (document.getElementById("f-sess-decisions"));
    if (decDraftEl) decDraftEl.oninput = () => { sessionDraft.decisions = decDraftEl.value; };
    const conDraftEl = /** @type {HTMLTextAreaElement | null} */ (document.getElementById("f-sess-constraints"));
    if (conDraftEl) conDraftEl.oninput = () => { sessionDraft.constraints = conDraftEl.value; };
    bind("cc-cancel-session", () => { editingSession = false; render(); });
    bind("cc-save-session", async () => {
      const gEl = /** @type {HTMLInputElement | null} */ (document.getElementById("f-sess-goal"));
      const dEl = /** @type {HTMLTextAreaElement | null} */ (document.getElementById("f-sess-decisions"));
      const cEl = /** @type {HTMLTextAreaElement | null} */ (document.getElementById("f-sess-constraints"));
      const splitLines = (v) => String(v || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const saved = await bridge.manageSession({
        action: "update",
        key: sessionDraft.key || undefined,
        cwd: sessionDraft.cwd || undefined,
        goal: gEl ? gEl.value : sessionDraft.goal,
        decisions: splitLines(dEl ? dEl.value : sessionDraft.decisions),
        constraints: splitLines(cEl ? cEl.value : sessionDraft.constraints),
      });
      if (saved) {
        editingSession = false;
        render();
      }
    });
    bind("cc-clear-session", async () => {
      const btn = document.getElementById("cc-clear-session");
      const key = btn ? btn.getAttribute("data-sess-key") : "";
      if (key) await bridge.manageSession({ action: "clear", key });
    });

    root.querySelectorAll("[data-clear-sess]").forEach((el) => {
      el.addEventListener("click", () => {
        void bridge.manageSession({ action: "clear", key: el.getAttribute("data-clear-sess") || "" });
      });
    });

    root.querySelectorAll("[data-tab]").forEach((el) => {
      el.addEventListener("click", () => {
        activeTab = el.getAttribute("data-tab") || "overview";
        if (activeTab === "providers" && !didInitialModels) {
          didInitialModels = true;
          void bridge.getModels(false);
        } else if (activeTab === "threads" && !didInitialThreads) {
          didInitialThreads = true;
          void bridge.manageThreads({ action: "list" });
        }
        render();
      });
    });

    root.querySelectorAll("[data-metric]").forEach((el) => {
      el.addEventListener("click", () => {
        trendMetric = el.getAttribute("data-metric") || "runs";
        render();
      });
    });

    root.querySelectorAll("[data-chart-idx]").forEach((el) => {
      el.addEventListener("mouseenter", () => {
        hoveredDayIdx = Number(el.getAttribute("data-chart-idx") || -1);
        render();
      });
    });

    const searchInput = /** @type {HTMLInputElement | null} */ (document.getElementById("cc-worker-search"));
    if (searchInput) {
      searchInput.oninput = () => {
        searchQuery = searchInput.value;
        render();
        const nextEl = /** @type {HTMLInputElement | null} */ (document.getElementById("cc-worker-search"));
        if (nextEl) {
          nextEl.focus();
          nextEl.setSelectionRange(searchQuery.length, searchQuery.length);
        }
      };
    }

    const modelSearchInput = /** @type {HTMLInputElement | null} */ (document.getElementById("cc-model-search"));
    if (modelSearchInput) {
      modelSearchInput.oninput = () => {
        modelQuery = modelSearchInput.value;
        render();
        const nextEl = /** @type {HTMLInputElement | null} */ (document.getElementById("cc-model-search"));
        if (nextEl) {
          nextEl.focus();
          nextEl.setSelectionRange(modelQuery.length, modelQuery.length);
        }
      };
    }

    root.querySelectorAll("[data-model-src]").forEach((el) => {
      el.addEventListener("click", () => {
        modelSourceFilter = el.getAttribute("data-model-src") || "all";
        render();
      });
    });

    root.querySelectorAll("[data-set-default-model]").forEach((el) => {
      el.addEventListener("click", () => saveModelPatch({ model: el.getAttribute("data-set-default-model") || "" }));
    });

    root.querySelectorAll("[data-set-fast-model]").forEach((el) => {
      el.addEventListener("click", () => {
        void bridge.setModel({ fastModel: el.getAttribute("data-set-fast-model") || "" });
      });
    });

    root.querySelectorAll("[data-status-filter]").forEach((el) => {
      el.addEventListener("click", () => {
        statusFilter = el.getAttribute("data-status-filter") || "all";
        render();
      });
    });

    root.querySelectorAll("[data-task-id]").forEach((el) => {
      el.addEventListener("click", () => {
        selectedTaskId = el.getAttribute("data-task-id") || "";
        reworkOpen = false;
        reworkError = "";
        bridge.setSelectedTaskId(selectedTaskId);
        render();
        void bridge.refresh();
      });
    });

    root.querySelectorAll("[data-use-provider]").forEach((el) => {
      el.addEventListener("click", () => {
        void bridge.setProvider(el.getAttribute("data-use-provider") || "auto");
      });
    });

    root.querySelectorAll("[data-preset-id]").forEach((el) => {
      el.addEventListener("click", () => {
        const id = el.getAttribute("data-preset-id") || "";
        const pr = ((snapshot && snapshot.providerPresets) || {})[id];
        if (pr) {
          resetProviderForm();
          formDraft = { id: pr.id, name: pr.name, baseUrl: pr.baseUrl, apiKey: "", defaultModel: pr.defaultModel, allowCodexCli: false };
          showAddForm = true;
          render();
        }
      });
    });

    bind("cc-toggle-add-prov", () => {
      if (showAddForm) resetProviderForm();
      else showAddForm = true;
      render();
    });
    const idDraft = /** @type {HTMLInputElement | null} */ (document.getElementById("f-prov-id"));
    if (idDraft) idDraft.oninput = () => { formDraft.id = idDraft.value; };
    const nameDraft = /** @type {HTMLInputElement | null} */ (document.getElementById("f-prov-name"));
    if (nameDraft) nameDraft.oninput = () => { formDraft.name = nameDraft.value; };
    const urlDraft = /** @type {HTMLInputElement | null} */ (document.getElementById("f-prov-url"));
    if (urlDraft) urlDraft.oninput = () => { formDraft.baseUrl = urlDraft.value; };
    const modelDraft = /** @type {HTMLInputElement | null} */ (document.getElementById("f-prov-model"));
    if (modelDraft) modelDraft.oninput = () => { formDraft.defaultModel = modelDraft.value; };
    const keyDraft = /** @type {HTMLInputElement | null} */ (document.getElementById("f-prov-key"));
    if (keyDraft) {
      keyDraft.value = formDraft.apiKey;
      keyDraft.oninput = () => { formDraft.apiKey = keyDraft.value; };
    }
    const cliDraft = /** @type {HTMLInputElement | null} */ (document.getElementById("f-prov-cli"));
    if (cliDraft) {
      cliDraft.checked = Boolean(formDraft.allowCodexCli);
      cliDraft.onchange = () => { formDraft.allowCodexCli = Boolean(cliDraft.checked); };
    }
    const saveProviderButton = /** @type {HTMLButtonElement | null} */ (document.getElementById("cc-save-prov"));
    if (savingProviderDraft === formDraft) {
      for (const field of [idDraft, nameDraft, urlDraft, modelDraft, keyDraft, cliDraft, saveProviderButton]) {
        if (field) field.disabled = true;
      }
    }
    bind("cc-save-prov", async () => {
      const draft = formDraft;
      if (savingProviderDraft === draft) return;
      const provider = {
        id: editingProviderId || (idDraft?.value ?? draft.id),
        name: nameDraft?.value ?? draft.name,
        baseUrl: urlDraft?.value ?? draft.baseUrl,
        defaultModel: modelDraft?.value ?? draft.defaultModel,
        apiKey: keyDraft?.value ?? draft.apiKey,
        allowCodexCli: Boolean(cliDraft ? cliDraft.checked : draft.allowCodexCli),
      };
      Object.assign(draft, provider);
      savingProviderDraft = draft;
      providerSaveFailed = false;
      providerActionError = "";
      render();

      let saved = false;
      try {
        const result = await bridge.manageProviders({ action: "upsert", ...provider });
        saved = result?.action === "upsert" && !result.isError &&
          Boolean(result.actionResult?.id && result.actionResult.id === provider.id.trim().toLowerCase());
      } catch {
        // Transport failures leave the draft available for retry.
      }
      if (savingProviderDraft === draft) savingProviderDraft = null;
      if (formDraft === draft) {
        if (saved) resetProviderForm();
        else providerSaveFailed = true;
        if (activeTab === "providers") render();
      }
      if (saved) {
        void bridge.refresh();
        void bridge.getModels(false);
      }
    });

    root.querySelectorAll("[data-edit-ext]").forEach((el) => {
      el.addEventListener("click", () => {
        const targetId = el.getAttribute("data-edit-ext") || "";
        const extList = (snapshot && Array.isArray(snapshot.externalProviders)) ? snapshot.externalProviders : [];
        const existing = extList.find((p) => p && p.id === targetId);
        if (!existing) return;
        resetProviderForm();
        editingProviderId = existing.id;
        formDraft = {
          id: existing.id,
          name: existing.name || existing.id,
          baseUrl: existing.baseUrl || "",
          apiKey: "",
          defaultModel: existing.defaultModel || "",
          allowCodexCli: Boolean(existing.allowCodexCli),
        };
        showAddForm = true;
        render();
      });
    });

    root.querySelectorAll("[data-toggle-ext-cli]").forEach((el) => {
      el.addEventListener("click", async () => {
        const id = el.getAttribute("data-toggle-ext-cli") || "";
        const nextCli = el.getAttribute("data-next-cli") === "true";
        providerActionError = "";
        try {
          const res = await bridge.manageProviders({
            action: "set_codex_cli",
            id,
            allowCodexCli: nextCli,
          });
          if (res && res.isError) {
            providerActionError = (Array.isArray(res.content) && res.content[0] && res.content[0].text) || "Failed to update Codex CLI mode.";
            render();
            return;
          }
        } catch (err) {
          providerActionError = (err && err.message) || "Failed to update Codex CLI mode.";
          render();
          return;
        }
        void bridge.refresh();
        void bridge.getModels(false);
      });
    });

    root.querySelectorAll("[data-toggle-ext]").forEach((el) => {
      el.addEventListener("click", async () => {
        await bridge.manageProviders({
          action: el.getAttribute("data-next") || "enable",
          id: el.getAttribute("data-toggle-ext") || "",
        });
        void bridge.refresh();
        void bridge.getModels(false);
      });
    });

    root.querySelectorAll("[data-ping-ext]").forEach((el) => {
      el.addEventListener("click", async () => {
        await bridge.manageProviders({
          action: "ping",
          id: el.getAttribute("data-ping-ext") || "",
        });
        void bridge.refresh();
        void bridge.getModels(true);
      });
    });

    root.querySelectorAll("[data-del-ext]").forEach((el) => {
      el.addEventListener("click", async () => {
        await bridge.manageProviders({
          action: "remove",
          id: el.getAttribute("data-del-ext") || "",
        });
        void bridge.refresh();
        void bridge.getModels(false);
      });
    });

    root.querySelectorAll("[data-copy-model]").forEach((el) => {
      el.addEventListener("click", () => {
        const val = el.getAttribute("data-copy-model") || "";
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(val).catch(() => {});
        }
        copiedId = val;
        render();
      });
    });

    root.querySelectorAll("[data-archive-thread]").forEach((el) => {
      el.addEventListener("click", () => {
        void bridge.manageThreads({
          action: "archive",
          threadId: el.getAttribute("data-archive-thread") || "",
        });
      });
    });

    root.querySelectorAll("[data-clear-proj]").forEach((el) => {
      el.addEventListener("click", () => {
        void bridge.manageThreads({
          action: "clear_project",
          projectPath: el.getAttribute("data-clear-proj") || "",
        });
        void bridge.refresh();
      });
    });

    root.querySelectorAll("[data-open-file]").forEach((el) => {
      el.addEventListener("click", () => {
        void bridge.openFileInAntigravity(
          el.getAttribute("data-open-file") || "",
          el.getAttribute("data-cwd") || ""
        );
      });
    });

    bind("cc-copy-thread", () => {
      if (!selectedTask || !selectedTask.codexThreadId) return;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(selectedTask.codexThreadId).catch(() => {});
      }
      copiedId = selectedTask.codexThreadId;
      render();
    });
    bind("cc-cancel", () => selectedTask && void bridge.cancelTask(selectedTask.taskId));
    bind("cc-open-rework", () => {
      if (!selectedTask) return;
      reworkDraft = {
        targetTaskId: pickDefaultReworkTarget(selectedTask, tasks),
        reviewTaskId: selectedTask.reviewResult ? selectedTask.taskId : "",
        feedback: selectedTask.reviewResult ? formatFindingsForDraft(selectedTask.reviewResult) : "",
        serviceTier: "",
      };
      reworkError = "";
      reworkOpen = true;
      render();
    });
    bind("cc-rework-from-review", () => {
      if (!selectedTask) return;
      reworkDraft = {
        targetTaskId: pickDefaultReworkTarget(selectedTask, tasks),
        reviewTaskId: selectedTask.taskId,
        feedback: formatFindingsForDraft(selectedTask.reviewResult),
        serviceTier: "",
      };
      reworkError = "";
      reworkOpen = true;
      render();
    });
    bind("cc-cancel-rework", () => {
      if (submittingReworkDraft && typeof bridge.setSelectedTaskId === "function" && selectedTaskId) {
        bridge.setSelectedTaskId(selectedTaskId);
      }
      reworkOpen = false;
      reworkDraft = { targetTaskId: "", reviewTaskId: "", feedback: "", serviceTier: "" };
      reworkError = "";
      render();
    });
    const rwTargetEl = /** @type {HTMLSelectElement | null} */ (document.getElementById("f-rework-target"));
    if (rwTargetEl) rwTargetEl.onchange = () => { reworkDraft.targetTaskId = rwTargetEl.value; };
    const rwTierEl = /** @type {HTMLSelectElement | null} */ (document.getElementById("f-rework-tier"));
    if (rwTierEl) rwTierEl.onchange = () => { reworkDraft.serviceTier = rwTierEl.value; };
    const rwFbEl = /** @type {HTMLTextAreaElement | null} */ (document.getElementById("f-rework-feedback"));
    if (rwFbEl) rwFbEl.oninput = () => { reworkDraft.feedback = rwFbEl.value; };
    bind("cc-submit-rework", async () => {
      const draft = reworkDraft;
      if (submittingReworkDraft === draft) return;
      const targetTaskId = (rwTargetEl ? rwTargetEl.value : draft.targetTaskId || "").trim();
      const feedback = (rwFbEl ? rwFbEl.value : draft.feedback || "").trim();
      const serviceTier = (rwTierEl ? rwTierEl.value : draft.serviceTier || "").trim();
      Object.assign(draft, { targetTaskId, feedback, serviceTier });
      if (!targetTaskId || !feedback) {
        reworkError = t("reworkFailed");
        render();
        return;
      }
      submittingReworkDraft = draft;
      reworkError = "";
      render();
      try {
        const res = await bridge.reworkTask({
          taskId: targetTaskId,
          feedback,
          findings: [],
          reviewTaskId: draft.reviewTaskId || undefined,
          serviceTier: serviceTier || undefined,
        });
        if (submittingReworkDraft === draft) submittingReworkDraft = null;
        if (reworkDraft !== draft || !reworkOpen) return;
        if (!res || res.isError) {
          reworkError = (res && Array.isArray(res.content) && res.content[0] && res.content[0].text) || t("reworkFailed");
          render();
          return;
        }
        reworkOpen = false;
        reworkDraft = { targetTaskId: "", reviewTaskId: "", feedback: "", serviceTier: "" };
        reworkError = "";
        if (res.selectedTaskId) {
          selectedTaskId = res.selectedTaskId;
        }
        render();
      } catch (err) {
        if (submittingReworkDraft === draft) submittingReworkDraft = null;
        if (reworkDraft !== draft || !reworkOpen) return;
        reworkError = (err && err.message) || t("reworkFailed");
        render();
      }
    });
    bind("cc-send-chat", () => {
      if (!selectedTask) return;
      void bridge.sendToChat(
        `Codex task ${selectedTask.taskId} [${selectedTask.status}]${selectedTask.codexThreadId ? ` (thread: ${selectedTask.codexThreadId})` : ""}\n\n${selectedTask.lastMessage || selectedTask.error || ""}`
      );
    });

    bind("cc-diff-live", () => {
      if (typeof bridge.setDiffSource === "function") bridge.setDiffSource("live");
      void bridge.refresh();
    });
    bind("cc-diff-snapshot", () => {
      if (typeof bridge.setDiffSource === "function") bridge.setDiffSource("snapshot");
      void bridge.refresh();
    });
    bind("cc-set-auto-share", () => void bridge.updateSettings({ autoShareSession: settings.autoShareSession === false }));
    bind("cc-set-quota-saver", () => void bridge.updateSettings({ quotaSaverMode: settings.quotaSaverMode === false }));
    bind("cc-set-quota-banner", () => void bridge.updateSettings({ showQuotaBanner: settings.showQuotaBanner === false }));
    bind("cc-set-ephemeral", () => void bridge.updateSettings({ defaultEphemeral: !settings.defaultEphemeral }));
    bind("cc-set-diff-snapshots", () => void bridge.updateSettings({ saveDiffSnapshots: !settings.saveDiffSnapshots }));
    bind("cc-set-telemetry", () => void bridge.updateSettings({ telemetryEnabled: settings.telemetryEnabled === false }));
    bind("cc-set-privacy", () => void bridge.updateSettings({ hideTelemetryContent: !settings.hideTelemetryContent }));
    bind("cc-clear-telemetry", () => void bridge.clearTelemetry());
  }

  bridge.onEvent((evt) => {
    if (!evt) return;
    if (evt.type === "capabilities") {
      capabilities = evt.capabilities || {};
      renderFromBridge();
    } else if (evt.type === "locale" && evt.locale) {
      if (!(previewCfg && previewCfg.lang)) {
        lang = /^zh/i.test(evt.locale) ? "zh" : "en";
      }
      renderFromBridge();
    } else if (evt.type === "snapshot") {
      const nextProv = (evt.data && evt.data.settings && evt.data.settings.preferredProvider) || "";
      const providerChanged = lastKnownProvider !== null && nextProv !== lastKnownProvider;
      lastKnownProvider = nextProv;
      snapshot = evt.data;
      if (providerChanged) {
        modelsState = evt.data && evt.data.models ? evt.data.models : null;
        if (!modelsState) void bridge.getModels(true);
      } else if (evt.data && evt.data.models && !modelsState) {
        modelsState = evt.data.models;
      }
      if (evt.data && evt.data.quota && !quotaState) quotaState = evt.data.quota;
      if (!didInitialQuota) {
        didInitialQuota = true;
        void bridge.getQuota(false);
      }
      if (!didInitialModels) {
        didInitialModels = true;
        void bridge.getModels(false);
      }
      renderFromBridge();
    } else if (evt.type === "quota") {
      quotaState = evt.data;
      renderFromBridge();
    } else if (evt.type === "models") {
      modelsState = evt.data;
      renderFromBridge();
    } else if (evt.type === "threads") {
      threadsState = evt.data;
      renderFromBridge();
    } else if (evt.type === "providers" && snapshot && evt.data && Array.isArray(evt.data.providers)) {
      snapshot.externalProviders = evt.data.providers;
      renderFromBridge();
    }
  });

  render();
  void bridge.connect();
})();
