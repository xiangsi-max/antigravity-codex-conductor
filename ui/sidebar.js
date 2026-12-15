// @ts-check
(function () {
  "use strict";

  const I18N = {
    en: {
      title: "Codex Status",
      idle: "Ready · Idle",
      queued: "Queued (Write Lock)",
      connecting: "Connecting…",
      thinking: "Reasoning…",
      coding: "Editing Files…",
      executing: "Running Commands…",
      completed: "Completed",
      failed: "Failed",
      cancelled: "Cancelled",
      collabOn: "Collab ON",
      collabOff: "Solo Mode",
      channel: "Channel",
      model: "Model",
      speedTier: "Speed",
      tierAuto: "Auto",
      tierStandard: "Standard",
      tierFast: "Fast (priority)",
      tierUltrafast: "Ultrafast",
      tierFlex: "Flex",
      tierUnsupported: "unsupported",
      modelAuto: "Auto (Channel Default)",
      extModelInactive: "Ask-only / disabled",
      providerAutoResolved: "Auto → {provider}",
      providerOpenAI: "OpenAI (official)",
      providerBuiltInLocal: "built-in local",
      providerMissing: "missing from config.toml",
      localOnline: ":{port} online",
      localOffline: ":{port} offline",
      quotaSaver: "Quota-Saver",
      sharedCtx: "Shared Session",
      reusedSession: "Warm Thread Reused",
      reworkRound: "Rework #{n}",
      updateAvailable: "Update v{latest} available",
      viewRelease: "Release ↗",
      checkUpdates: "Updates",
      checkingUpdates: "…",
      updateUpToDate: "Up to date (v{current})",
      updateCheckFailed: "Update check failed",
      updateDisabled: "Update checks disabled",
      sharedGoal: "Shared Session Goal",
      warmThread: "Warm thread",
      turns: "turns",
      empty: "No active Codex workers yet. Turn Collaboration ON and ask Antigravity to dispatch a task or review.",
      steps: "Live Steps",
      files: "Exact Git Delta Files",
      handoff: "Handoff Summary",
      review: "Review Verdict",
      copy: "Copy",
      copied: "Copied ✓",
      cancel: "Cancel",
      send: "Send to Chat",
      clear: "Clear",
      offlineBanner: "Local provider \"{provider}\" (127.0.0.1:{port}) is offline.",
    },
    zh: {
      title: "Codex 实时状态",
      idle: "空闲就绪",
      queued: "排队等待写锁",
      connecting: "正在连接…",
      thinking: "深度思考中…",
      coding: "修改代码…",
      executing: "执行命令…",
      completed: "已完成",
      failed: "执行失败",
      cancelled: "已取消",
      collabOn: "协同：开启",
      collabOff: "单兵模式",
      channel: "通道",
      model: "模型",
      speedTier: "档位",
      tierAuto: "自动",
      tierStandard: "标准",
      tierFast: "Fast (priority)",
      tierUltrafast: "Ultrafast",
      tierFlex: "Flex",
      tierUnsupported: "不支持",
      modelAuto: "自动 (通道默认)",
      extModelInactive: "仅限快问/已停用",
      providerAutoResolved: "自动 → {provider}",
      providerOpenAI: "OpenAI（官方内置）",
      providerBuiltInLocal: "内置本地通道",
      providerMissing: "配置中已缺失",
      localOnline: ":{port} 在线",
      localOffline: ":{port} 未启动",
      quotaSaver: "省额模式",
      sharedCtx: "共享会话",
      reusedSession: "已复用热线程",
      reworkRound: "第 {n} 轮返工",
      updateAvailable: "发现新版本 v{latest}",
      viewRelease: "查看 ↗",
      checkUpdates: "检查更新",
      checkingUpdates: "…",
      updateUpToDate: "已是最新 (v{current})",
      updateCheckFailed: "检查更新失败",
      updateDisabled: "更新检查已禁用",
      sharedGoal: "当前共享目标",
      warmThread: "热线程",
      turns: "轮",
      empty: "暂无运行中的 Codex 任务。开启协同开关后，在对话中让 Antigravity 派单即可实时监控。",
      steps: "执行步骤流",
      files: "本任务精准变更文件",
      handoff: "交接摘要",
      review: "评审结论",
      copy: "复制",
      copied: "已复制 ✓",
      cancel: "终止",
      send: "发到对话",
      clear: "清理",
      offlineBanner: "本地通道 \"{provider}\" (127.0.0.1:{port}) 未启动。",
    },
  };

  const previewCfg = (/** @type {any} */ (window)).__CODEX_CONDUCTOR_PREVIEW__ || null;
  let lang = (previewCfg && previewCfg.lang) || (/^zh/i.test(navigator.language || "") ? "zh" : "en");
  let snapshot = null;
  let modelsState = (previewCfg && previewCfg.models) || null;
  let didFetchModels = Boolean(modelsState);
  let selectedTaskId = "";
  let capabilities = {};
  let copiedId = "";
  let lastKnownProvider = null;
  let tierSaveError = "";
  let checkingUpdates = false;
  let updateCheckNotice = "";
  let updateCheckFailed = false;
  const PERSISTABLE_SERVICE_TIERS = new Set(["standard", "priority", "ultrafast", "flex"]);
  const BUILT_IN_LOCAL_PROVIDERS = new Set(["ollama", "lmstudio"]);
  const dismissedUpdateVersions = new Set();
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
    for (const selector of [".cs-body", ".cs-workers-strip", ".cs-pre"]) {
      root.querySelectorAll(selector).forEach((el, index) => {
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

  function fmtDur(task) {
    const start = Date.parse(task.startedAt || task.createdAt || "");
    if (!Number.isFinite(start)) return "—";
    const end = task.finishedAt ? Date.parse(task.finishedAt) : Date.now();
    const sec = Math.max(0, Math.round((end - start) / 1000));
    return sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${sec % 60}s`;
  }

  function stepSvg(kind) {
    const stroke =
      kind === "command_execution" ? "#f59e0b" :
      kind === "file_change" ? "#34d399" :
      kind === "error" ? "#f87171" :
      "#38bdf8";
    if (kind === "command_execution") {
      return `<svg class="cs-step-ico" viewBox="0 0 16 16" fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linecap="round"><path d="M3 4l4 4-4 4M8.5 12H13"/></svg>`;
    }
    if (kind === "file_change") {
      return `<svg class="cs-step-ico" viewBox="0 0 16 16" fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linecap="round"><path d="M3 3h6l4 4v6H3z"/><path d="M9 3v4h4"/></svg>`;
    }
    if (kind === "error") {
      return `<svg class="cs-step-ico" viewBox="0 0 16 16" fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linecap="round"><circle cx="8" cy="8" r="6"/><path d="M8 5v3.5M8 11h.01"/></svg>`;
    }
    return `<svg class="cs-step-ico" viewBox="0 0 16 16" fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linecap="round"><circle cx="8" cy="8" r="5.5"/><path d="M8 5.5v2.5l1.8 1.2"/></svg>`;
  }

  function renderProviderSelect(health, settings) {
    const preferred = (settings && settings.preferredProvider) || "";
    const profiles = (health && health.auth && health.auth.customProvider && health.auth.customProvider.providers) || [];
    const resolvedAuto = (health && health.auth && health.auth.customProvider && health.auth.customProvider.activeProvider) || "openai";
    const autoLabel = t("providerAutoResolved").replace("{provider}", resolvedAuto);
    const opts = [`<option value="" ${preferred === "" ? "selected" : ""}>${esc(autoLabel)}</option>`];
    if (preferred && preferred !== "openai" && !profiles.some((p) => p && p.name === preferred)) {
      const labelSuffix = BUILT_IN_LOCAL_PROVIDERS.has(preferred)
        ? t("providerBuiltInLocal")
        : t("providerMissing");
      opts.push(`<option value="${esc(preferred)}" selected>${esc(preferred)} (${esc(labelSuffix)})</option>`);
    }
    if (!profiles.some((p) => p && p.name === "openai")) {
      opts.push(`<option value="openai" ${preferred === "openai" ? "selected" : ""}>${esc(t("providerOpenAI"))}</option>`);
    }
    for (const p of profiles) {
      let tag = p.endpointType === "remote" ? "remote" : (p.endpointType || "");
      if (p.endpointType === "local-loopback" && p.localPort) {
        tag = (p.localListening ? t("localOnline") : t("localOffline")).replace("{port}", String(p.localPort));
      }
      opts.push(`<option value="${esc(p.name)}" ${preferred === p.name ? "selected" : ""}>${esc(p.name)} (${esc(tag)})</option>`);
    }
    return `<label class="cs-field-inline"><span>${esc(t("channel"))}</span><select class="cs-select" id="cs-provider">${opts.join("")}</select></label>`;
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
    const listedIds = new Set([
      ...codexCliModels.slice(0, 24).map((m) => m.id),
      ...extCliModels.slice(0, 16).map((m) => m.id),
    ]);
    const seen = new Set();
    const opts = [`<option value="" ${preferred === "" ? "selected" : ""}>${esc(t("modelAuto"))}</option>`];
    if (preferred && !listedIds.has(preferred)) {
      seen.add(preferred);
      let inactiveExternal = false;
      if (preferred.includes("/")) {
        const extProviders = (snapshot && Array.isArray(snapshot.externalProviders)) ? snapshot.externalProviders : [];
        const provId = preferred.slice(0, preferred.indexOf("/")).toLowerCase();
        const matchProv = extProviders.find((p) => p && p.id === provId);
        if (matchProv && (!matchProv.enabled || !matchProv.allowCodexCli)) {
          inactiveExternal = true;
        }
      }
      const prefLabel = inactiveExternal ? `${preferred} (${t("extModelInactive")})` : preferred;
      opts.push(`<option value="${esc(preferred)}" selected>${esc(prefLabel)}</option>`);
    }
    for (const m of codexCliModels.slice(0, 24)) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      opts.push(`<option value="${esc(m.id)}" ${preferred === m.id ? "selected" : ""}>${esc(m.id)}</option>`);
    }
    for (const m of extCliModels.slice(0, 16)) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      opts.push(`<option value="${esc(m.id)}" ${preferred === m.id ? "selected" : ""}>${esc(m.id)}</option>`);
    }
    return `<label class="cs-field-inline"><span>${esc(t("model"))}</span><select class="cs-select" id="cs-model">${opts.join("")}</select></label>`;
  }

  function tierDisplayName(id, fallbackName) {
    if (id === "priority") return t("tierFast");
    if (id === "ultrafast") return t("tierUltrafast");
    if (id === "flex") return t("tierFlex");
    if (id === "standard") return t("tierStandard");
    return fallbackName || id;
  }

  function renderTierSelect(settings) {
    const preferredTier = (settings && settings.preferredServiceTier) || "";
    const preferredModel = (settings && settings.preferredModel) || "";
    const merged = (modelsState && Array.isArray(modelsState.models)) ? modelsState.models : [];
    let modelInfo = preferredModel
      ? (merged.find((m) => m && m.id === preferredModel) || null)
      : (merged.find((m) => m && m.isDefault && m.source !== "external") || null);
    if (modelInfo && modelInfo.source === "external") {
      modelInfo = { ...modelInfo, serviceTiers: [] };
    } else if (!modelInfo && preferredModel && preferredModel.includes("/")) {
      const extProviders = (snapshot && Array.isArray(snapshot.externalProviders)) ? snapshot.externalProviders : [];
      const provId = preferredModel.slice(0, preferredModel.indexOf("/")).toLowerCase();
      if (extProviders.some((p) => p && p.id === provId)) {
        modelInfo = { id: preferredModel, source: "external", serviceTiers: [] };
      }
    }
    const rawTiers = modelInfo
      ? (Array.isArray(modelInfo.serviceTiers) ? modelInfo.serviceTiers : [])
      : [{ id: "priority", name: "Fast" }, { id: "ultrafast", name: "Ultrafast" }, { id: "flex", name: "Flex" }];
    const opts = [
      `<option value="" ${preferredTier === "" ? "selected" : ""}>${esc(t("tierAuto"))}</option>`,
      `<option value="standard" ${preferredTier === "standard" ? "selected" : ""}>${esc(t("tierStandard"))}</option>`,
    ];
    const seen = new Set(["", "standard"]);
    for (const tier of rawTiers) {
      if (!tier || !tier.id || seen.has(tier.id) || !PERSISTABLE_SERVICE_TIERS.has(tier.id)) continue;
      seen.add(tier.id);
      opts.push(`<option value="${esc(tier.id)}" ${preferredTier === tier.id ? "selected" : ""}>${esc(tierDisplayName(tier.id, tier.name))}</option>`);
    }
    if (preferredTier && !seen.has(preferredTier)) {
      opts.push(`<option value="${esc(preferredTier)}" selected>${esc(tierDisplayName(preferredTier))} (${esc(t("tierUnsupported"))})</option>`);
    }
    return `<label class="cs-field-inline"><span>${esc(t("speedTier"))}</span><select class="cs-select" id="cs-tier">${opts.join("")}</select></label>`;
  }

  function renderUpdateBar() {
    const uc = snapshot && snapshot.updateCheck;
    if ((updateCheckFailed && updateCheckNotice) || (uc && uc.status === "error")) {
      if (!updateCheckNotice) return "";
      return `
        <div class="cs-update-bar">
          <span>${esc(updateCheckNotice)}</span>
          <button class="cs-btn" id="cs-dismiss-update-notice" title="Dismiss">×</button>
        </div>
      `;
    }
    if (uc && uc.updateAvailable && uc.latestVersion && !dismissedUpdateVersions.has(uc.latestVersion)) {
      const safeUrl = typeof uc.releaseUrl === "string" && /^https:\/\//i.test(uc.releaseUrl) ? uc.releaseUrl : "";
      return `
        <div class="cs-update-bar">
          <span>${esc(t("updateAvailable").replace("{latest}", uc.latestVersion))}${safeUrl ? ` · <a id="cs-update-link" href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">${esc(t("viewRelease"))}</a>` : ""}</span>
          <button class="cs-btn" id="cs-dismiss-update" title="Dismiss">×</button>
        </div>
      `;
    }
    if (updateCheckNotice) {
      return `
        <div class="cs-update-bar">
          <span>${esc(updateCheckNotice)}</span>
          <button class="cs-btn" id="cs-dismiss-update-notice" title="Dismiss">×</button>
        </div>
      `;
    }
    return "";
  }

  function normWsPath(p) {
    const s = String(p || "").trim().replace(/[\\/]+$/, "");
    return /^[A-Za-z]:[\\/]/.test(s) ? s.replace(/\\/g, "/").toLowerCase() : s;
  }

  function renderSharedSessionCard(task) {
    const sessions = (snapshot && Array.isArray(snapshot.sessions)) ? snapshot.sessions : [];
    let sess = null;
    if (task) {
      if (task.sessionKey) {
        sess = sessions.find((s) => s.key === task.sessionKey) || null;
      }
      if (!sess) {
        const taskCwd = normWsPath(task.cwd || task.worktreePath);
        sess = (taskCwd && sessions.find((s) => normWsPath(s.cwd) === taskCwd || normWsPath(s.key) === taskCwd)) || null;
      }
    } else {
      sess = sessions[0] || null;
    }
    if (!sess || (!sess.goal && !sess.activeThreadId)) return "";
    return `
      <div class="cs-card cs-session-card">
        <div class="cs-sec-label">
          <span>${esc(t("sharedGoal"))}</span>
          <span class="cs-badge ok">${esc(String(sess.turnCount || 0))} ${esc(t("turns"))}</span>
        </div>
        ${sess.goal ? `<div style="font-size:11.5px;color:var(--cc-text)">${esc(sess.goal.slice(0, 140))}</div>` : ""}
        ${sess.activeThreadId ? `<div class="cs-mono" style="font-size:10px;color:var(--cc-text-muted)">${esc(t("warmThread"))}: ${esc(sess.activeThreadId)}</div>` : ""}
      </div>
    `;
  }

  function renderBody(task) {
    const sessCard = renderSharedSessionCard(task);
    if (!task) {
      return `${sessCard}<div class="cs-empty">${esc(t("empty"))}</div>`;
    }
    const statusCls = task.status === "completed" ? "ok" : (task.status === "failed" ? "err" : "");
    const deltaFiles = (task.gitDelta && Array.isArray(task.gitDelta.allTouchedFiles) && task.gitDelta.allTouchedFiles.length > 0)
      ? task.gitDelta.allTouchedFiles.map((p) => ({ path: p, kind: "delta" }))
      : (task.filesChanged || []);

    const events = Array.isArray(task.recentEvents)
      ? task.recentEvents.filter((e) => e && e.kind !== "raw_log").slice(-10).reverse()
      : [];

    const rr = task.reviewResult;
    const reviewHtml = rr && typeof rr === "object"
      ? `<div class="cs-card">
           <div class="cs-sec-label">${esc(t("review"))}</div>
           <div><strong>${esc(rr.verdict)}</strong> (${esc(rr.riskLevel)}) — ${Array.isArray(rr.findings) ? rr.findings.length : 0} findings</div>
           <div style="color:var(--cc-text-muted);font-size:11px">${esc(rr.summary || "")}</div>
         </div>`
      : "";

    const filesHtml = deltaFiles.length > 0
      ? `<div class="cs-card">
           <div class="cs-sec-label">${esc(t("files"))} (${deltaFiles.length})</div>
           <div class="cs-files">
             ${deltaFiles.map((f) => `<button class="cs-file" data-open-file="${esc(f.path)}" data-cwd="${esc(task.worktreePath || task.cwd)}">${esc(f.path)}</button>`).join("")}
           </div>
         </div>`
      : "";

    const msgText = task.lastMessage || task.error || "";
    const msgHtml = msgText
      ? `<div class="cs-card">
           <div class="cs-sec-label">${esc(t("handoff"))}</div>
           <pre class="cs-pre">${esc(msgText)}</pre>
         </div>`
      : "";

    const diffData = snapshot && snapshot.selectedTask && snapshot.selectedTask.taskId === task.taskId
      ? snapshot.selectedDiff
      : null;
    const patchSnippet = diffData && diffData.available && diffData.patch && diffData.patch !== "No workspace changes produced by this task."
      ? diffData.patch.split(/\r?\n/).slice(0, 14).map((line) => {
          const cls = line.startsWith("+") && !line.startsWith("+++")
            ? "cs-diff-add"
            : line.startsWith("-") && !line.startsWith("---")
              ? "cs-diff-del"
              : line.startsWith("@@")
                ? "cs-diff-hunk"
                : "";
          return `<span class="cs-diff-line ${cls}">${esc(line)}</span>`;
        }).join("")
      : "";
    const diffHtml = patchSnippet
      ? `<div class="cs-card">
           <div class="cs-sec-label">Diff Preview</div>
           <pre class="cs-pre">${patchSnippet}</pre>
         </div>`
      : "";

    return `
      ${sessCard}
      <div class="cs-card">
        <div class="cs-card-title">${esc(task.title || task.taskId)}</div>
        <div class="cs-badges">
          <span class="cs-badge role">${esc(task.roleLabel || task.role)}</span>
          <span class="cs-badge ${statusCls}">${esc(task.phase || task.status)}</span>
          ${task.reworkRound > 0 ? `<span class="cs-badge role">${esc(t("reworkRound").replace("{n}", String(task.reworkRound)))}</span>` : ""}
          ${task.reusedSession ? `<span class="cs-badge ok">${esc(t("reusedSession"))}</span>` : ""}
          ${task.worktree ? `<span class="cs-badge wt">worktree</span>` : ""}
          ${task.provider ? `<span class="cs-badge">${esc(task.provider)}</span>` : ""}
          ${task.model ? `<span class="cs-badge">${esc(task.model)}</span>` : ""}
          ${task.serviceTier ? `<span class="cs-badge ${task.serviceTierDegraded ? "err" : "wt"}">${esc(task.serviceTier)}</span>` : ""}
          <span class="cs-badge">${esc(fmtDur(task))}</span>
        </div>
        ${task.serviceTierWarning ? `<div class="cs-warn-callout">${esc(task.serviceTierWarning)}</div>` : ""}
        ${task.codexThreadId ? `
          <div class="cs-copy-row">
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(task.codexThreadId)}</span>
            <button class="cs-btn" id="cs-copy-thread">${esc(copiedId === task.codexThreadId ? t("copied") : t("copy"))}</button>
          </div>` : ""}
        <div class="cs-actions">
          ${task.status === "running" || task.status === "queued" ? `<button class="cs-btn cs-btn-danger" id="cs-cancel">${esc(t("cancel"))}</button>` : ""}
          ${capabilities && capabilities.message ? `<button class="cs-btn cs-btn-primary" id="cs-send">${esc(t("send"))}</button>` : ""}
        </div>
      </div>
      ${reviewHtml}
      ${filesHtml}
      ${diffHtml}
      ${msgHtml}
      <div class="cs-card">
        <div class="cs-sec-label">${esc(t("steps"))} (${events.length})</div>
        <div class="cs-steps">
          ${events.length === 0 ? `<span style="color:var(--cc-text-dim)">—</span>` : events.map((e) => {
            const label = e.command
              ? `$ ${e.command}${e.exitCode !== null && e.exitCode !== undefined ? ` (exit ${e.exitCode})` : ""}`
              : e.text || (e.files ? e.files.map((f) => `${f.kind} ${f.path}`).join(", ") : e.kind);
            return `<div class="cs-step">${stepSvg(e.kind)}<span class="cs-step-txt">${esc(label)}</span></div>`;
          }).join("")}
        </div>
      </div>
    `;
  }

  function render() {
    const root = document.getElementById("app");
    if (!root) return;
    const scrollPositions = getScrollPositions(root);

    const health = snapshot && snapshot.health;
    const settings = (snapshot && snapshot.settings) || {};
    const tasks = (snapshot && snapshot.tasks) || [];
    if (!selectedTaskId || !tasks.some((x) => x.taskId === selectedTaskId)) {
      selectedTaskId = (snapshot && snapshot.selectedTaskId) || (tasks[0] && tasks[0].taskId) || "";
      bridge.setSelectedTaskId(selectedTaskId, { fromSnapshot: true });
    }
    const task =
      (snapshot && snapshot.selectedTask && snapshot.selectedTask.taskId === selectedTaskId
        ? snapshot.selectedTask
        : tasks.find((x) => x.taskId === selectedTaskId)) || null;

    const orbState = task ? (task.phase || task.status || "idle") : "idle";
    const phaseLabel = t(orbState) || orbState;
    const collab = Boolean(settings.collaborationEnabled);
    const quotaSaver = settings.quotaSaverMode !== false;
    const autoShare = settings.autoShareSession !== false;

    const profiles = (health && health.auth && health.auth.customProvider && health.auth.customProvider.providers) || [];
    const activeProv = settings.preferredProvider || (health && health.auth && health.auth.customProvider && health.auth.customProvider.activeProvider) || "";
    const activeProfile = profiles.find((p) => p.name === activeProv) || null;
    const offlineMsg =
      activeProfile && activeProfile.endpointType === "local-loopback" && activeProfile.localListening === false
        ? t("offlineBanner").replace("{provider}", activeProfile.name).replace("{port}", String(activeProfile.localPort || ""))
        : "";

    const workersStrip = tasks.length > 1
      ? `<div class="cs-workers-strip">
           ${tasks.slice(0, 8).map((w) => {
             const dotCls = w.status === "completed" ? "ok" : (w.status === "failed" ? "err" : (w.status === "running" ? "run" : "warn"));
             return `<button class="cs-worker-chip ${w.taskId === selectedTaskId ? "active" : ""}" data-select-task="${esc(w.taskId)}"><span class="cs-dot ${dotCls}"></span>${esc(w.title || w.taskId).slice(0, 22)}</button>`;
           }).join("")}
         </div>`
      : "";

    root.innerHTML = `
      <div class="cs-shell">
        <header class="cs-head">
          <div class="cs-head-left">
            <canvas id="cs-orb-canvas" class="cs-orb" width="34" height="34"></canvas>
            <div class="cs-head-meta">
              <div class="cs-title-row">
                <span class="cs-title">${esc(t("title"))}</span>
                <span class="cs-ver">v${esc((snapshot && snapshot.version) || "dev")}</span>
              </div>
              <span class="cs-phase">${esc(phaseLabel)}</span>
            </div>
          </div>
          <div class="cs-head-actions">
            <button class="cs-btn" id="cs-check-updates" ${checkingUpdates ? "disabled" : ""} title="${esc(t("checkUpdates"))}">${esc(checkingUpdates ? t("checkingUpdates") : t("checkUpdates"))}</button>
            <button class="cs-btn" id="cs-clear">${esc(t("clear"))}</button>
            <button class="cs-btn" id="cs-lang">${lang === "zh" ? "EN" : "中文"}</button>
          </div>
        </header>
        <div class="cs-collab-bar ${collab ? "is-on" : ""}">
          <div class="cs-collab-top">
            <button class="cs-switch ${collab ? "is-on" : ""}" id="cs-collab" role="switch" aria-checked="${collab ? "true" : "false"}">
              <span class="cs-track"><span class="cs-thumb"></span></span>
              <span>${esc(collab ? t("collabOn") : t("collabOff"))}</span>
            </button>
            <div class="cs-mini-pills">
              <span class="cs-mini-pill ${quotaSaver ? "ok" : ""}">${esc(t("quotaSaver"))}</span>
              <span class="cs-mini-pill ${autoShare ? "ok" : ""}">${esc(t("sharedCtx"))}</span>
            </div>
          </div>
          <div class="cs-deck-row">
            ${renderProviderSelect(health, settings)}
            ${renderModelSelect(settings)}
            ${renderTierSelect(settings)}
          </div>
        </div>
        ${renderUpdateBar()}
        ${tierSaveError ? `<div class="cs-banner" role="alert">${esc(tierSaveError)}</div>` : ""}
        ${offlineMsg ? `<div class="cs-banner">${esc(offlineMsg)}</div>` : ""}
        ${workersStrip}
        <div class="cs-body">${renderBody(task)}</div>
      </div>
    `;
    restoreScrollPositions(root, scrollPositions);

    if (/** @type {any} */ (window).CodexConductorOrb) {
      const orbT = previewCfg && typeof previewCfg.orbTime === "number" ? previewCfg.orbTime : undefined;
      /** @type {any} */ (window).CodexConductorOrb.mount("cs-orb-canvas", orbState, orbT);
    }

    const collabBtn = document.getElementById("cs-collab");
    if (collabBtn) collabBtn.onclick = () => void bridge.setCollabMode(!collab);

    const provSel = document.getElementById("cs-provider");
    if (provSel) provSel.onchange = () => void bridge.setProvider(/** @type {HTMLSelectElement} */ (provSel).value);

    const modSel = document.getElementById("cs-model");
    if (modSel) modSel.onchange = () => void bridge.setModel({ model: /** @type {HTMLSelectElement} */ (modSel).value });

    const tierSel = document.getElementById("cs-tier");
    if (tierSel) {
      tierSel.onchange = async () => {
        const nextVal = /** @type {HTMLSelectElement} */ (tierSel).value;
        try {
          const res = await bridge.setModel({ serviceTier: nextVal });
          if (res && res.isError) {
            tierSaveError = (Array.isArray(res.content) && res.content[0] && res.content[0].text) || "Failed to save speed tier.";
            render();
            return;
          }
          if (tierSaveError) {
            tierSaveError = "";
            render();
          }
        } catch (err) {
          tierSaveError = (err && err.message) || "Failed to save speed tier.";
          render();
        }
      };
    }

    const dismissUpdate = document.getElementById("cs-dismiss-update");
    if (dismissUpdate) {
      dismissUpdate.onclick = () => {
        if (snapshot && snapshot.updateCheck && snapshot.updateCheck.latestVersion) {
          dismissedUpdateVersions.add(snapshot.updateCheck.latestVersion);
          render();
        }
      };
    }

    const updateLink = document.getElementById("cs-update-link");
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

    const dismissUpdateNotice = document.getElementById("cs-dismiss-update-notice");
    if (dismissUpdateNotice) {
      dismissUpdateNotice.onclick = () => {
        updateCheckNotice = "";
        updateCheckFailed = false;
        render();
      };
    }

    const checkUpdatesBtn = document.getElementById("cs-check-updates");
    if (checkUpdatesBtn) {
      checkUpdatesBtn.onclick = async () => {
        if (checkingUpdates || typeof bridge.checkUpdates !== "function") return;
        checkingUpdates = true;
        updateCheckNotice = "";
        updateCheckFailed = false;
        render();
        try {
          const res = await bridge.checkUpdates(true);
          if (!res || res.isError) {
            updateCheckNotice = t("updateCheckFailed");
            updateCheckFailed = true;
          } else {
            const uc = res.updateCheck ? res.updateCheck : (snapshot && snapshot.updateCheck);
            if (uc && uc.disabled) {
              updateCheckNotice = t("updateDisabled");
              updateCheckFailed = false;
            } else if (uc && uc.status === "error") {
              updateCheckNotice = t("updateCheckFailed");
              updateCheckFailed = true;
            } else if (uc && uc.updateAvailable && uc.latestVersion) {
              dismissedUpdateVersions.delete(uc.latestVersion);
              updateCheckNotice = "";
              updateCheckFailed = false;
            } else {
              const cur = (uc && uc.currentVersion) || (snapshot && snapshot.version) || "dev";
              updateCheckNotice = t("updateUpToDate").replace("{current}", cur);
              updateCheckFailed = false;
            }
          }
        } catch {
          updateCheckNotice = t("updateCheckFailed");
          updateCheckFailed = true;
        } finally {
          checkingUpdates = false;
          render();
        }
      };
    }

    const clearBtn = document.getElementById("cs-clear");
    if (clearBtn) clearBtn.onclick = () => void bridge.clearFinished();

    const langBtn = document.getElementById("cs-lang");
    if (langBtn) {
      langBtn.onclick = () => {
        lang = lang === "zh" ? "en" : "zh";
        render();
      };
    }

    const copyBtn = document.getElementById("cs-copy-thread");
    if (copyBtn && task && task.codexThreadId) {
      copyBtn.onclick = () => {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(task.codexThreadId).catch(() => {});
        }
        copiedId = task.codexThreadId;
        render();
      };
    }

    const cancelBtn = document.getElementById("cs-cancel");
    if (cancelBtn && task) cancelBtn.onclick = () => void bridge.cancelTask(task.taskId);

    const sendBtn = document.getElementById("cs-send");
    if (sendBtn && task) {
      sendBtn.onclick = () => {
        void bridge.sendToChat(
          `Codex ${task.taskId} [${task.status}]${task.codexThreadId ? ` (thread: ${task.codexThreadId})` : ""}\n\n${task.lastMessage || task.error || ""}`
        );
      };
    }

    root.querySelectorAll("[data-select-task]").forEach((el) => {
      el.addEventListener("click", () => {
        selectedTaskId = el.getAttribute("data-select-task") || "";
        bridge.setSelectedTaskId(selectedTaskId);
        render();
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
  }

  bridge.onEvent((evt) => {
    if (!evt) return;
    if (evt.type === "capabilities") {
      capabilities = evt.capabilities || {};
      render();
    } else if (evt.type === "locale" && evt.locale) {
      lang = /^zh/i.test(evt.locale) ? "zh" : "en";
      render();
    } else if (evt.type === "snapshot") {
      const nextProv = (evt.data && evt.data.settings && evt.data.settings.preferredProvider) || "";
      const providerChanged = lastKnownProvider !== null && nextProv !== lastKnownProvider;
      lastKnownProvider = nextProv;
      snapshot = evt.data;
      if (snapshot && snapshot.updateCheck && !updateCheckFailed) {
        if (snapshot.updateCheck.status === "error") {
          if (updateCheckNotice && updateCheckNotice !== t("updateCheckFailed")) updateCheckNotice = "";
        } else if (snapshot.updateCheck.updateAvailable) {
          updateCheckNotice = "";
        }
      }
      if (providerChanged) {
        modelsState = evt.data && evt.data.models ? evt.data.models : null;
        if (!modelsState) void bridge.getModels(true);
      } else if (evt.data && evt.data.models && !modelsState) {
        modelsState = evt.data.models;
      }
      if (!didFetchModels) {
        didFetchModels = true;
        void bridge.getModels(false);
      }
      render();
    } else if (evt.type === "updateCheck" && snapshot && evt.data) {
      snapshot = { ...snapshot, updateCheck: evt.data };
      if (evt.data.status === "error") {
        if (updateCheckNotice && updateCheckNotice !== t("updateCheckFailed")) updateCheckNotice = "";
      } else if (evt.data.updateAvailable) {
        updateCheckNotice = "";
      }
      render();
    } else if (evt.type === "models") {
      modelsState = evt.data;
      render();
    }
  });

  render();
  void bridge.connect();
})();
