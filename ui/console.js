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
      tabWorkers: "Workers & Diff",
      tabProviders: "Providers & Settings",
      tabHealth: "Health",
      collabOnTitle: "Collaboration ON",
      collabOffTitle: "Solo Mode (Antigravity Only)",
      collabOnHint: "Antigravity × Codex dual-agent collaboration active",
      collabOffHint: "Antigravity works solo; Codex dispatch paused",
      provider: "Provider",
      providerAuto: "Auto (CC Switch)",
      localOnline: "local :{port} online",
      localOffline: "local :{port} offline",
      authWarn: "No Codex auth detected — configure a custom model_provider (e.g. Magpie / CC Switch), set OPENAI_API_KEY, or run `codex login`.",
      localOfflineBanner: "Local provider \"{provider}\" (127.0.0.1:{port}) is offline. Start that local relay (e.g. Magpie) or pick another provider above.",
      missingBin: "Codex CLI missing",
      okBin: "Codex Ready",
      kpiRuns: "Total Runs",
      kpiSuccess: "Success Rate",
      kpiTokens: "Total Tokens",
      kpiAvgDur: "Avg Duration",
      trendTitle: "7-Day Activity",
      metricRuns: "Runs",
      metricTokens: "Tokens",
      byRole: "Usage by Role",
      byProject: "Recent Workspaces",
      role: "Role",
      runs: "Runs",
      tokens: "Tokens",
      project: "Workspace",
      workers: "Workers",
      running: "running",
      emptyWorkers: "No Codex workers dispatched yet. Turn Collaboration ON and ask Antigravity to delegate implementation, debugging, or cross-model review.",
      inspectorEmpty: "Select a worker on the left to inspect its thread, Git Delta, diff patch, and structured review findings.",
      metadata: "Worker & Thread",
      status: "Status",
      sandbox: "Sandbox",
      threadId: "Codex Thread ID",
      cwd: "Workspace",
      duration: "Duration",
      tokenBreakdown: "Tokens (in / cached / out)",
      cancel: "Cancel Worker",
      sendToChat: "Send Summary to Chat",
      copy: "Copy",
      copied: "Copied ✓",
      filesChanged: "Files Touched",
      gitDeltaBadge: "Git Delta Verified",
      reviewFindings: "Structured Review Findings",
      lastMessage: "Codex Handoff Summary",
      diffStat: "Scoped Git Status & Diff",
      timeline: "Live Event Timeline",
      sev: "Severity",
      file: "File",
      finding: "Finding",
      suggestion: "Suggestion",
      providersTitle: "Detected Providers (Magpie / CC Switch / Custom)",
      activeChannel: "Active Channel",
      switchTo: "Use Provider",
      settingsTitle: "Conductor Settings & Privacy",
      ephemeralLabel: "Default Ephemeral Mode (--ephemeral)",
      ephemeralDesc: "Skip persisting Codex CLI session rollouts unless disabled per task.",
      telemetryLabel: "Local Usage Telemetry",
      telemetryDesc: "Store anonymized run counts, durations, and token totals locally in telemetry.jsonl under PLUGIN_DATA / dataDir.",
      privacyLabel: "Hide Prompt & Diff Titles (Metadata Only)",
      privacyDesc: "Scrub task titles/labels from local telemetry records.",
      clearTelemetry: "Clear Local Telemetry",
      healthSummary: "Runtime Environment & Binary",
      capabilitiesTitle: "CLI Capabilities Matrix",
      warningsTitle: "Environment Warnings",
      noWarnings: "No environment warnings.",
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
      subtitle: "Antigravity × OpenAI Codex 协同控制面",
      refresh: "刷新",
      clearFinished: "清理已结束",
      tabOverview: "总览分析",
      tabWorkers: "任务与变更",
      tabProviders: "通道与设置",
      tabHealth: "环境体检",
      collabOnTitle: "双 Agent 协作：已开启",
      collabOffTitle: "单兵模式：仅 Antigravity",
      collabOnHint: "默认由 Antigravity 与 Codex 协同工作",
      collabOffHint: "当前仅 Antigravity 独立工作，不调用 Codex",
      provider: "通道",
      providerAuto: "跟随 CC Switch",
      localOnline: "本地 :{port} 在线",
      localOffline: "本地 :{port} 未启动",
      authWarn: "未检测到 Codex 鉴权 — 请通过 Magpie / CC Switch 配置自定义 model_provider，或设置 OPENAI_API_KEY。",
      localOfflineBanner: "本地通道 \"{provider}\" (127.0.0.1:{port}) 当前未启动。请开启本地服务（如 Magpie），或在上方切换其他通道。",
      missingBin: "未检测到 Codex CLI",
      okBin: "Codex 就绪",
      kpiRuns: "累计调用",
      kpiSuccess: "成功率",
      kpiTokens: "累计 Token",
      kpiAvgDur: "平均耗时",
      trendTitle: "近 7 天趋势",
      metricRuns: "次数",
      metricTokens: "Token",
      byRole: "按角色统计",
      byProject: "近期项目分布",
      role: "角色",
      runs: "次数",
      tokens: "Token",
      project: "工作区",
      workers: "任务队列",
      running: "运行中",
      emptyWorkers: "暂无 Codex 协同任务。开启协同模式后，在对话中让 Antigravity 派单给 Codex 即可实时监控。",
      inspectorEmpty: "从左侧选择一个任务，查看线程 ID、Git Delta 精准文件改动与结构化评审结果。",
      metadata: "任务与线程信息",
      status: "状态",
      sandbox: "沙箱策略",
      threadId: "Codex 线程 ID",
      cwd: "工作目录",
      duration: "耗时",
      tokenBreakdown: "Token (输入 / 缓存 / 输出)",
      cancel: "终止任务",
      sendToChat: "发送摘要到对话",
      copy: "复制",
      copied: "已复制 ✓",
      filesChanged: "涉及文件",
      gitDeltaBadge: "Git Delta 精准审计",
      reviewFindings: "结构化交叉评审结果",
      lastMessage: "Codex 交接摘要",
      diffStat: "作用域 Git 状态与补丁",
      timeline: "实时事件流",
      sev: "级别",
      file: "文件",
      finding: "问题",
      suggestion: "建议",
      providersTitle: "已检测通道 (Magpie / CC Switch / 自定义中转)",
      activeChannel: "当前使用",
      switchTo: "切换此通道",
      settingsTitle: "调度设置与隐私控制",
      ephemeralLabel: "默认临时会话 (--ephemeral)",
      ephemeralDesc: "除非单任务显式覆盖，否则不持久化 Codex CLI 会话历史文件。",
      telemetryLabel: "本地使用统计 (JSONL)",
      telemetryDesc: "仅在本机 PLUGIN_DATA / dataDir 目录下的 telemetry.jsonl 中统计调用次数、耗时与 Token。",
      privacyLabel: "隐藏标题与摘要内容 (仅记录元数据)",
      privacyDesc: "在本地统计日志中彻底脱敏任务标题与摘要文本。",
      clearTelemetry: "清空本地统计记录",
      healthSummary: "运行环境与二进制",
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
  let trendMetric = (previewCfg && previewCfg.trendMetric) || "runs";
  let hoveredDayIdx = -1;
  let snapshot = null;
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
        tag = (p.localListening ? t("localOnline") : t("localOffline")).replace(
          "{port}",
          String(p.localPort)
        );
      }
      options.push(
        `<option value="${esc(p.name)}" ${preferred === p.name ? "selected" : ""}>${esc(p.name)} (${esc(tag)})</option>`
      );
    }
    return `
      <label class="cc-pill" style="gap:6px;padding:2px 6px;">
        <span>${esc(t("provider"))}</span>
        <select class="cc-select" id="cc-provider-select">${options.join("")}</select>
      </label>
    `;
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

  function renderOverviewTab() {
    const tel = (snapshot && snapshot.telemetry) || {};
    const days = Array.isArray(tel.dailyTrend) ? tel.dailyTrend : [];
    const byRole = tel.byRole && typeof tel.byRole === "object" ? Object.entries(tel.byRole) : [];
    const byProject = Array.isArray(tel.byProject) ? tel.byProject : [];

    return `
      <div class="cc-page">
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
            <div class="cc-kpi-value">${esc(fmtTokens(tel.totalTokens || 0))}</div>
            <div class="cc-kpi-sub">${esc(fmtTokens(tel.totalCachedTokens || 0))} cached</div>
          </div>
          <div class="cc-kpi-card">
            <div class="cc-kpi-label">${esc(t("kpiAvgDur"))}</div>
            <div class="cc-kpi-value">${esc(tel.avgDurationSec || 0)}s</div>
            <div class="cc-kpi-sub">${esc((snapshot && snapshot.stats && snapshot.stats.running) || 0)} active now</div>
          </div>
        </div>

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
    const prov = task.provider ? `<span class="cc-badge">${esc(task.provider)}</span>` : "";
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
          ${prov}
          ${wt}
          ${filesBadge}
          <span class="cc-badge">${esc(fmtDur(task))}</span>
        </div>
      </button>
    `;
  }

  function renderWorkersTab(selectedTask, selectedDiff) {
    const tasks = (snapshot && snapshot.tasks) || [];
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

      const findings = selectedTask.reviewResult && Array.isArray(selectedTask.reviewResult.findings)
        ? selectedTask.reviewResult.findings
        : [];
      const reviewSection = selectedTask.reviewResult
        ? `<div class="cc-card">
             <div class="cc-card-head">
               <h3 class="cc-section-title">${esc(t("reviewFindings"))} — ${esc(selectedTask.reviewResult.verdict)} (${esc(selectedTask.reviewResult.riskLevel)})</h3>
             </div>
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

      const diffBody = selectedDiff && selectedDiff.available
        ? `${selectedDiff.stat || selectedDiff.status || ""}${selectedDiff.patch ? "\n\n" + selectedDiff.patch : ""}`
        : "";

      const events = Array.isArray(selectedTask.recentEvents) ? selectedTask.recentEvents : [];

      inspectorHtml = `
        <div class="cc-card">
          <div class="cc-card-head">
            <h3 class="cc-section-title">${esc(t("metadata"))}</h3>
            ${delta ? `<span class="cc-badge status-completed">${esc(t("gitDeltaBadge"))}</span>` : ""}
          </div>
          <div class="cc-meta-grid">
            <div class="cc-meta-item"><span class="cc-meta-k">${esc(t("role"))}</span><span class="cc-meta-v">${esc(selectedTask.roleLabel || selectedTask.role)}</span></div>
            <div class="cc-meta-item"><span class="cc-meta-k">${esc(t("status"))}</span><span class="cc-meta-v">${esc(phaseText(selectedTask.phase || selectedTask.status))}</span></div>
            <div class="cc-meta-item"><span class="cc-meta-k">${esc(t("sandbox"))}</span><span class="cc-meta-v">${esc(selectedTask.sandbox)}</span></div>
            <div class="cc-meta-item"><span class="cc-meta-k">${esc(t("duration"))}</span><span class="cc-meta-v">${esc(fmtDur(selectedTask))}</span></div>
            <div class="cc-meta-item"><span class="cc-meta-k">${esc(t("tokenBreakdown"))}</span><span class="cc-meta-v">${esc(tokenText)}</span></div>
            <div class="cc-meta-item"><span class="cc-meta-k">${esc(t("cwd"))}</span><span class="cc-meta-v">${esc(diffCwd)}</span></div>
          </div>
          ${selectedTask.codexThreadId ? `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border:1px solid var(--cc-border);border-radius:6px;background:var(--cc-bg)">
              <span class="cc-mono" style="font-size:11px;overflow:hidden;text-overflow:ellipsis">${esc(t("threadId"))}: ${esc(selectedTask.codexThreadId)}</span>
              <button class="cc-btn" id="cc-copy-thread">${esc(copiedId === selectedTask.codexThreadId ? t("copied") : t("copy"))}</button>
            </div>` : ""}
          <div class="cc-actions">
            ${canCancel ? `<button class="cc-btn cc-btn-danger" id="cc-cancel">${esc(t("cancel"))}</button>` : ""}
            ${canSendToChat ? `<button class="cc-btn cc-btn-primary" id="cc-send-chat">${esc(t("sendToChat"))}</button>` : ""}
          </div>
        </div>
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
        ${diffBody ? `
          <div class="cc-card">
            <div class="cc-card-head">
              <h3 class="cc-section-title">${esc(t("diffStat"))}</h3>
              ${selectedDiff && selectedDiff.scoped ? `<span class="cc-badge worktree">scoped</span>` : ""}
            </div>
            <pre class="cc-pre">${esc(diffBody)}</pre>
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
      <div class="cc-workspace">
        <aside class="cc-sidebar">
          <div class="cc-pane-head">
            <span>${esc(t("workers"))} (${tasks.length})</span>
            <span>${esc(runningCount)} ${esc(t("running"))}</span>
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

    return `
      <div class="cc-page">
        <div class="cc-card">
          <div class="cc-card-head">
            <h3 class="cc-section-title">${esc(t("providersTitle"))}</h3>
            <span class="cc-pill">${esc(t("activeChannel"))}: <strong>${esc(preferred || custom.activeProvider || "auto")}</strong></span>
          </div>
          ${profiles.length === 0
            ? `<div class="cc-empty" style="padding:16px">No custom model_provider profiles found in ~/.codex/config.toml.</div>`
            : `<div class="cc-prov-grid">
                 ${profiles.map((p) => {
                   const isSel = preferred ? preferred === p.name : p.isActiveInConfig;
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
                         <span class="cc-pill"><span class="cc-dot ${dotCls}"></span>${esc(loc)}</span>
                       </div>
                       <div style="font-size:11px;color:var(--cc-text-muted)">
                         ${p.envKeyName ? `env: <code>${esc(p.envKeyName)}</code> (${p.envKeyPresent ? "set" : "missing"})` : (p.hasBearerToken ? "experimental_bearer_token configured" : "config.toml profile")}
                       </div>
                       <div style="display:flex;justify-content:flex-end;margin-top:4px">
                         <button class="cc-btn ${isSel ? "cc-btn-primary" : ""}" data-use-provider="${esc(p.name)}">${esc(isSel ? t("activeChannel") : t("switchTo"))}</button>
                       </div>
                     </div>`;
                 }).join("")}
               </div>`}
        </div>

        <div class="cc-card">
          <h3 class="cc-section-title">${esc(t("settingsTitle"))}</h3>
          <div class="cc-setting-row">
            <div>
              <div class="cc-setting-label">${esc(t("ephemeralLabel"))}</div>
              <div class="cc-setting-desc">${esc(t("ephemeralDesc"))}</div>
            </div>
            <button class="cc-switch-btn ${settings.defaultEphemeral ? "is-on" : ""}" id="cc-set-ephemeral" role="switch" aria-checked="${settings.defaultEphemeral ? "true" : "false"}">
              <span class="cc-switch-track"><span class="cc-switch-thumb"></span></span>
              <span>${settings.defaultEphemeral ? "ON" : "OFF"}</span>
            </button>
          </div>

          <div class="cc-setting-row">
            <div>
              <div class="cc-setting-label">${esc(t("telemetryLabel"))}</div>
              <div class="cc-setting-desc">${esc(t("telemetryDesc"))}</div>
            </div>
            <button class="cc-switch-btn ${settings.telemetryEnabled !== false ? "is-on" : ""}" id="cc-set-telemetry" role="switch" aria-checked="${settings.telemetryEnabled !== false ? "true" : "false"}">
              <span class="cc-switch-track"><span class="cc-switch-thumb"></span></span>
              <span>${settings.telemetryEnabled !== false ? "ON" : "OFF"}</span>
            </button>
          </div>

          <div class="cc-setting-row">
            <div>
              <div class="cc-setting-label">${esc(t("privacyLabel"))}</div>
              <div class="cc-setting-desc">${esc(t("privacyDesc"))}</div>
            </div>
            <button class="cc-switch-btn ${settings.hideTelemetryContent ? "is-on" : ""}" id="cc-set-privacy" role="switch" aria-checked="${settings.hideTelemetryContent ? "true" : "false"}">
              <span class="cc-switch-track"><span class="cc-switch-thumb"></span></span>
              <span>${settings.hideTelemetryContent ? "ON" : "OFF"}</span>
            </button>
          </div>

          <div style="display:flex;justify-content:flex-end;margin-top:6px">
            <button class="cc-btn cc-btn-danger" id="cc-clear-telemetry">${esc(t("clearTelemetry"))}</button>
          </div>
        </div>
      </div>
    `;
  }

  function renderHealthTab(health) {
    const caps = (health && health.capabilities) || {};
    const warnings = (health && Array.isArray(health.warnings) ? health.warnings : []);
    const capEntries = Object.entries(caps);
    return `
      <div class="cc-page">
        <div class="cc-card">
          <h3 class="cc-section-title">${esc(t("healthSummary"))}</h3>
          <div class="cc-meta-grid">
            <div class="cc-meta-item"><span class="cc-meta-k">Platform</span><span class="cc-meta-v">${esc(health && health.platform || "—")}</span></div>
            <div class="cc-meta-item"><span class="cc-meta-k">Codex CLI</span><span class="cc-meta-v">${esc((health && health.version) || "—")}</span></div>
            <div class="cc-meta-item"><span class="cc-meta-k">Binary Source</span><span class="cc-meta-v">${esc((health && health.binary && health.binary.source) || "—")}</span></div>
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

    const health = snapshot && snapshot.health;
    const settings = (snapshot && snapshot.settings) || {};
    const tasks = (snapshot && snapshot.tasks) || [];
    const runningCount = (snapshot && snapshot.stats && snapshot.stats.running) || 0;

    if (!selectedTaskId || !tasks.some((x) => x.taskId === selectedTaskId)) {
      selectedTaskId = (snapshot && snapshot.selectedTaskId) || (tasks[0] && tasks[0].taskId) || "";
      bridge.setSelectedTaskId(selectedTaskId);
    }

    const selectedTask =
      (snapshot && snapshot.selectedTask && snapshot.selectedTask.taskId === selectedTaskId
        ? snapshot.selectedTask
        : tasks.find((x) => x.taskId === selectedTaskId)) || null;
    const selectedDiff = snapshot && snapshot.selectedDiff ? snapshot.selectedDiff : null;

    const orbState = selectedTask ? (selectedTask.phase || selectedTask.status || "idle") : "idle";
    const binOk = Boolean(health && health.binary && health.binary.ok);
    const authOk = Boolean(health && health.auth && health.auth.configured);
    const collabEnabled = Boolean(settings.collaborationEnabled);

    const custom = (health && health.auth && health.auth.customProvider) || {};
    const profiles = Array.isArray(custom.providers) ? custom.providers : [];
    const currentProvName = settings.preferredProvider || custom.activeProvider || "";
    const currentProvProfile = profiles.find((p) => p.name === currentProvName) || null;
    const localOfflineMsg =
      currentProvProfile && currentProvProfile.endpointType === "local-loopback" && currentProvProfile.localListening === false
        ? t("localOfflineBanner").replace("{provider}", currentProvProfile.name).replace("{port}", String(currentProvProfile.localPort || ""))
        : "";

    let pageHtml = "";
    if (activeTab === "overview") pageHtml = renderOverviewTab();
    else if (activeTab === "workers") pageHtml = renderWorkersTab(selectedTask, selectedDiff);
    else if (activeTab === "providers") pageHtml = renderProvidersTab(health, settings);
    else pageHtml = renderHealthTab(health);

    root.innerHTML = `
      <div class="cc-shell">
        <header class="cc-header">
          <div class="cc-brand">
            <canvas id="cc-orb-canvas" class="cc-orb-lg" width="42" height="42"></canvas>
            <div class="cc-title-wrap">
              <div class="cc-title-row">
                <span class="cc-title">${esc(t("title"))}</span>
                <span class="cc-ver">v${esc((snapshot && snapshot.version) || "0.5.0")}</span>
              </div>
              <span class="cc-subtitle">${esc(t("subtitle"))} · ${esc(phaseText(orbState))}</span>
            </div>
          </div>
          <div class="cc-header-controls">
            <span class="cc-pill">
              <span class="cc-dot ${binOk ? (runningCount > 0 ? "pulse" : "ok") : "err"}"></span>
              <span>${esc(binOk ? `${t("okBin")} ${health && health.version ? "(" + health.version + ")" : ""}` : t("missingBin"))}</span>
            </span>
            ${renderProviderSelect(health, settings)}
            <button class="cc-btn" id="cc-refresh">${esc(t("refresh"))}</button>
            <button class="cc-btn" id="cc-clear">${esc(t("clearFinished"))}</button>
            <button class="cc-btn" id="cc-lang">${lang === "zh" ? "EN" : "中文"}</button>
          </div>
        </header>

        <div class="cc-collab-bar ${collabEnabled ? "is-on" : ""}">
          <div class="cc-collab-left">
            <button class="cc-switch-btn ${collabEnabled ? "is-on" : ""}" id="cc-collab-toggle" role="switch" aria-checked="${collabEnabled ? "true" : "false"}">
              <span class="cc-switch-track"><span class="cc-switch-thumb"></span></span>
              <span>${esc(collabEnabled ? t("collabOnTitle") : t("collabOffTitle"))}</span>
            </button>
            <span class="cc-collab-desc">${esc(collabEnabled ? t("collabOnHint") : t("collabOffHint"))}</span>
          </div>
        </div>

        ${localOfflineMsg ? `<div class="cc-banner">${esc(localOfflineMsg)}</div>` : (!authOk && health ? `<div class="cc-banner">${esc(t("authWarn"))}</div>` : "")}

        <nav class="cc-tabs">
          <button class="cc-tab ${activeTab === "overview" ? "active" : ""}" data-tab="overview">${esc(t("tabOverview"))}</button>
          <button class="cc-tab ${activeTab === "workers" ? "active" : ""}" data-tab="workers">${esc(t("tabWorkers"))} <span class="cc-tab-badge">${tasks.length}</span></button>
          <button class="cc-tab ${activeTab === "providers" ? "active" : ""}" data-tab="providers">${esc(t("tabProviders"))}</button>
          <button class="cc-tab ${activeTab === "health" ? "active" : ""}" data-tab="health">${esc(t("tabHealth"))}</button>
        </nav>

        <main class="cc-main">${pageHtml}</main>
      </div>
    `;

    if (/** @type {any} */ (window).CodexConductorOrb) {
      /** @type {any} */ (window).CodexConductorOrb.mount("cc-orb-canvas", orbState);
    }

    const refreshBtn = document.getElementById("cc-refresh");
    if (refreshBtn) refreshBtn.onclick = () => void bridge.refresh();

    const clearBtn = document.getElementById("cc-clear");
    if (clearBtn) clearBtn.onclick = () => void bridge.clearFinished();

    const langBtn = document.getElementById("cc-lang");
    if (langBtn) {
      langBtn.onclick = () => {
        lang = lang === "zh" ? "en" : "zh";
        render();
      };
    }

    const collabBtn = document.getElementById("cc-collab-toggle");
    if (collabBtn) collabBtn.onclick = () => void bridge.setCollabMode(!collabEnabled);

    const providerSelect = document.getElementById("cc-provider-select");
    if (providerSelect) {
      providerSelect.onchange = () => {
        void bridge.setProvider(/** @type {HTMLSelectElement} */ (providerSelect).value);
      };
    }

    root.querySelectorAll("[data-tab]").forEach((el) => {
      el.addEventListener("click", () => {
        activeTab = el.getAttribute("data-tab") || "overview";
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

    root.querySelectorAll("[data-task-id]").forEach((el) => {
      el.addEventListener("click", () => {
        selectedTaskId = el.getAttribute("data-task-id") || "";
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

    root.querySelectorAll("[data-open-file]").forEach((el) => {
      el.addEventListener("click", () => {
        void bridge.openFileInAntigravity(
          el.getAttribute("data-open-file") || "",
          el.getAttribute("data-cwd") || ""
        );
      });
    });

    const copyBtn = document.getElementById("cc-copy-thread");
    if (copyBtn && selectedTask && selectedTask.codexThreadId) {
      copyBtn.onclick = () => {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(selectedTask.codexThreadId).catch(() => {});
        }
        copiedId = selectedTask.codexThreadId;
        render();
      };
    }

    const cancelBtn = document.getElementById("cc-cancel");
    if (cancelBtn && selectedTask) {
      cancelBtn.onclick = () => void bridge.cancelTask(selectedTask.taskId);
    }

    const sendBtn = document.getElementById("cc-send-chat");
    if (sendBtn && selectedTask) {
      sendBtn.onclick = () => {
        void bridge.sendToChat(
          `Codex task ${selectedTask.taskId} [${selectedTask.status}]${selectedTask.codexThreadId ? ` (thread: ${selectedTask.codexThreadId})` : ""}\n\n${selectedTask.lastMessage || selectedTask.error || ""}`
        );
      };
    }

    const ephBtn = document.getElementById("cc-set-ephemeral");
    if (ephBtn) ephBtn.onclick = () => void bridge.updateSettings({ defaultEphemeral: !settings.defaultEphemeral });

    const telBtn = document.getElementById("cc-set-telemetry");
    if (telBtn) telBtn.onclick = () => void bridge.updateSettings({ telemetryEnabled: settings.telemetryEnabled === false });

    const privBtn = document.getElementById("cc-set-privacy");
    if (privBtn) privBtn.onclick = () => void bridge.updateSettings({ hideTelemetryContent: !settings.hideTelemetryContent });

    const clearTelBtn = document.getElementById("cc-clear-telemetry");
    if (clearTelBtn) clearTelBtn.onclick = () => void bridge.clearTelemetry();
  }

  bridge.onEvent((evt) => {
    if (!evt) return;
    if (evt.type === "capabilities") {
      capabilities = evt.capabilities || {};
      render();
    } else if (evt.type === "locale" && evt.locale) {
      if (!(previewCfg && previewCfg.lang)) {
        lang = /^zh/i.test(evt.locale) ? "zh" : "en";
      }
      render();
    } else if (evt.type === "snapshot") {
      snapshot = evt.data;
      render();
    }
  });

  render();
  void bridge.connect();
})();
