// @ts-check
(function () {
  "use strict";

  const I18N = {
    en: {
      title: "Codex Conductor",
      subtitle: "Antigravity × OpenAI Codex Control Plane",
      refresh: "Refresh",
      clearFinished: "Clear Finished",
      workers: "Workers",
      running: "running",
      empty: "No Codex workers dispatched yet. Ask Antigravity to delegate implementation, debugging, or cross-model review to Codex.",
      inspectorEmpty: "Select a worker from the list to inspect its thread, events, diff, and review findings.",
      metadata: "Worker & Thread",
      role: "Role",
      status: "Status",
      sandbox: "Sandbox",
      threadId: "Codex Thread ID",
      cwd: "Workspace",
      duration: "Duration",
      tokens: "Tokens (in / cached / out)",
      cancel: "Cancel Worker",
      sendToChat: "Send Summary to Chat",
      filesChanged: "Files Touched",
      reviewFindings: "Structured Review Findings",
      lastMessage: "Codex Handoff Summary",
      diffStat: "Git Status & Diff",
      timeline: "Live Event Timeline",
      sev: "Severity",
      file: "File",
      finding: "Finding",
      suggestion: "Suggestion",
      authWarn: "No Codex auth detected — configure a custom model_provider (e.g. CC Switch), set OPENAI_API_KEY, or run `codex login`.",
      localOfflineBanner: "Local provider \"{provider}\" (127.0.0.1:{port}) is offline. Start that local relay (e.g. Magpie) or pick another provider above.",
      provider: "Provider",
      providerAuto: "Auto (config.toml / CC Switch)",
      localOnline: "local :{port} online",
      localOffline: "local :{port} offline",
      collabOnTitle: "Collaboration ON",
      collabOffTitle: "Solo Mode (Antigravity Only)",
      collabOnHint: "Defaulting to Antigravity × Codex collaboration",
      collabOffHint: "Antigravity works solo; Codex dispatch paused",
      missingBin: "Codex CLI binary not detected.",
      okBin: "Codex Ready",
    },
    zh: {
      title: "Codex Conductor",
      subtitle: "Antigravity × OpenAI Codex 协同控制面",
      refresh: "刷新",
      clearFinished: "清理已结束",
      workers: "任务队列",
      running: "运行中",
      empty: "暂无 Codex 协同任务。在对话中让 Antigravity 将编码、调试或交叉评审任务派单给 Codex。",
      inspectorEmpty: "从左侧选择一个任务，查看线程 ID、执行事件流、文件改动与评审结果。",
      metadata: "任务与线程信息",
      role: "角色",
      status: "状态",
      sandbox: "沙箱策略",
      threadId: "Codex 线程 ID",
      cwd: "工作目录",
      duration: "耗时",
      tokens: "Token (输入 / 缓存 / 输出)",
      cancel: "终止任务",
      sendToChat: "发送摘要到对话",
      filesChanged: "涉及文件",
      reviewFindings: "结构化交叉评审结果",
      lastMessage: "Codex 交接摘要",
      diffStat: "Git 状态与变更",
      timeline: "实时事件流",
      sev: "级别",
      file: "文件",
      finding: "问题",
      suggestion: "建议",
      authWarn: "未检测到 Codex 鉴权配置 — 请通过 CC Switch 配置自定义 model_provider、设置 OPENAI_API_KEY 或运行 `codex login`。",
      localOfflineBanner: "本地通道 \"{provider}\" (127.0.0.1:{port}) 当前未启动。请开启本地服务（如 Magpie），或在上方切换其他通道。",
      provider: "通道",
      providerAuto: "跟随 config.toml / CC Switch",
      localOnline: "本地 :{port} 在线",
      localOffline: "本地 :{port} 未启动",
      collabOnTitle: "双 Agent 协作：已开启",
      collabOffTitle: "单兵模式：仅 Antigravity",
      collabOnHint: "默认由 Antigravity 与 Codex 协同工作",
      collabOffHint: "当前仅 Antigravity 独立工作，不调用 Codex",
      missingBin: "未检测到本地 Codex CLI。",
      okBin: "Codex 就绪",
    },
  };

  let lang = /^zh/i.test(navigator.language || "") ? "zh" : "en";
  let snapshot = null;
  let selectedTaskId = "";
  let capabilities = {};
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

  function fmtDuration(task) {
    const start = Date.parse(task.startedAt || task.createdAt || "");
    if (!Number.isFinite(start)) return "—";
    const end = task.finishedAt ? Date.parse(task.finishedAt) : Date.now();
    const sec = Math.max(0, Math.round((end - start) / 1000));
    if (sec < 60) return `${sec}s`;
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}m ${s}s`;
  }

  function renderHealthPill(health) {
    if (!health) {
      return `<span class="cc-pill"><span class="cc-dot"></span>Checking…</span>`;
    }
    if (!health.ok) {
      return `<span class="cc-pill" title="${esc(health.binary?.error || "")}"><span class="cc-dot err"></span>${esc(t("missingBin"))}</span>`;
    }
    const authed = Boolean(
      health.auth && (health.auth.configured || health.auth.cliLoggedIn || health.auth.hasOpenAiApiKey)
    );
    const dotClass = authed ? "ok" : "warn";
    const ver = health.version ? health.version.replace(/^codex-cli\s+/i, "") : t("okBin");
    const provider =
      health.auth &&
      health.auth.customProvider &&
      health.auth.customProvider.configured &&
      health.auth.customProvider.activeProvider
        ? ` · ${health.auth.customProvider.activeProvider}`
        : "";
    return `<span class="cc-pill"><span class="cc-dot ${dotClass}"></span>Codex ${esc(ver)}${esc(provider)}</span>`;
  }

  function renderTaskList(tasks) {
    if (!tasks || tasks.length === 0) {
      return `<div class="cc-empty">${esc(t("empty"))}</div>`;
    }
    return tasks
      .map((task) => {
        const active = task.taskId === selectedTaskId ? "active" : "";
        const pulse = task.status === "running" ? "pulse" : (task.status === "completed" ? "ok" : (task.status === "failed" ? "err" : "warn"));
        return `
          <button class="cc-task-card ${active}" data-task-id="${esc(task.taskId)}">
            <div class="cc-task-top">
              <span class="cc-task-title">${esc(task.title || task.taskId)}</span>
              <span class="cc-dot ${pulse}"></span>
            </div>
            <div class="cc-badge-row">
              <span class="cc-badge role">${esc(task.roleLabel || task.role)}</span>
              <span class="cc-badge status-${esc(task.status)}">${esc(task.status)}</span>
              ${task.worktree ? `<span class="cc-badge worktree">worktree</span>` : ""}
              <span class="cc-badge">${esc(fmtDuration(task))}</span>
            </div>
          </button>
        `;
      })
      .join("");
  }

  function renderInspector(task, diff) {
    if (!task) {
      return `<div class="cc-empty">${esc(t("inspectorEmpty"))}</div>`;
    }

    const usage = task.usage
      ? `${task.usage.inputTokens || 0} / ${task.usage.cachedInputTokens || 0} / ${task.usage.outputTokens || 0}`
      : "—";

    const canSend = Boolean(capabilities && capabilities.message);
    const isRunning = task.status === "running";

    const filesHtml =
      Array.isArray(task.filesChanged) && task.filesChanged.length > 0
        ? `<div class="cc-section">
             <h3 class="cc-section-title">${esc(t("filesChanged"))}</h3>
             <div class="cc-file-list">
               ${task.filesChanged
                 .map(
                   (f) =>
                     `<button class="cc-file-link" data-open-file="${esc(f.path)}" data-cwd="${esc(task.worktreePath || task.cwd)}">${esc(f.kind)}: ${esc(f.path)}</button>`
                 )
                 .join("")}
             </div>
           </div>`
        : "";

    let reviewHtml = "";
    if (task.reviewResult && typeof task.reviewResult === "object") {
      const rr = task.reviewResult;
      const findings = Array.isArray(rr.findings) ? rr.findings : [];
      reviewHtml = `
        <div class="cc-section">
          <h3 class="cc-section-title">${esc(t("reviewFindings"))} — ${esc(rr.verdict || "")} (${esc(rr.riskLevel || "")})</h3>
          <p style="margin:0 0 8px 0">${esc(rr.summary || "")}</p>
          ${
            findings.length > 0
              ? `<table class="cc-findings">
                   <thead><tr><th>${esc(t("sev"))}</th><th>${esc(t("file"))}</th><th>${esc(t("finding"))}</th><th>${esc(t("suggestion"))}</th></tr></thead>
                   <tbody>
                     ${findings
                       .map(
                         (f) => `
                           <tr>
                             <td><span class="cc-sev ${esc(f.severity)}">${esc(f.severity)}</span></td>
                             <td><code>${esc(f.file)}${f.line ? ":" + esc(f.line) : ""}</code></td>
                             <td><strong>${esc(f.title)}</strong><br/>${esc(f.detail)}</td>
                             <td>${esc(f.suggestion)}</td>
                           </tr>
                         `
                       )
                       .join("")}
                   </tbody>
                 </table>`
              : `<div style="color:var(--cc-success)">No issues found.</div>`
          }
        </div>
      `;
    }

    const msgText = task.lastMessage || task.error || "";
    const messageHtml = msgText
      ? `<div class="cc-section">
           <h3 class="cc-section-title">${esc(t("lastMessage"))}</h3>
           <pre class="cc-pre">${esc(msgText)}</pre>
         </div>`
      : "";

    const diffText = diff && diff.available
      ? [diff.status, diff.stat, diff.patch].filter(Boolean).join("\n\n")
      : "";
    const diffHtml = diffText
      ? `<div class="cc-section">
           <h3 class="cc-section-title">${esc(t("diffStat"))}</h3>
           <pre class="cc-pre">${esc(diffText)}</pre>
         </div>`
      : "";

    const events = Array.isArray(task.recentEvents) ? task.recentEvents.slice().reverse() : [];
    const timelineHtml = `
      <div class="cc-section">
        <h3 class="cc-section-title">${esc(t("timeline"))} (${task.eventsCount || events.length})</h3>
        <div class="cc-timeline">
          ${
            events.length === 0
              ? `<div style="color:var(--cc-text-dim)">Waiting for Codex events…</div>`
              : events
                  .map((e) => {
                    const body =
                      e.command
                        ? `$ ${e.command}${e.exitCode !== null && e.exitCode !== undefined ? ` (exit ${e.exitCode})` : ""}${e.text ? `\n${e.text}` : ""}`
                        : e.text || (e.files ? e.files.map((f) => `${f.kind} ${f.path}`).join(", ") : e.threadId || "");
                    return `
                      <div class="cc-evt">
                        <div class="cc-evt-head">
                          <span>${esc(e.kind)}</span>
                          <span>${esc((e.ts || "").slice(11, 19))}</span>
                        </div>
                        ${body ? `<div style="white-space:pre-wrap;word-break:break-word">${esc(body)}</div>` : ""}
                      </div>
                    `;
                  })
                  .join("")
          }
        </div>
      </div>
    `;

    return `
      <div class="cc-section">
        <h3 class="cc-section-title">${esc(t("metadata"))}</h3>
        <div class="cc-meta-grid">
          <div class="cc-meta-item"><span class="cc-meta-k">${esc(t("role"))}</span><span class="cc-meta-v">${esc(task.roleLabel || task.role)}</span></div>
          <div class="cc-meta-item"><span class="cc-meta-k">${esc(t("status"))}</span><span class="cc-meta-v">${esc(task.status)}</span></div>
          <div class="cc-meta-item"><span class="cc-meta-k">${esc(t("sandbox"))}</span><span class="cc-meta-v">${esc(task.sandbox)}${task.worktree ? " + worktree" : ""}</span></div>
          <div class="cc-meta-item"><span class="cc-meta-k">${esc(t("provider"))}</span><span class="cc-meta-v">${esc(task.provider || "auto")}</span></div>
          <div class="cc-meta-item"><span class="cc-meta-k">${esc(t("duration"))}</span><span class="cc-meta-v">${esc(fmtDuration(task))}</span></div>
          <div class="cc-meta-item"><span class="cc-meta-k">${esc(t("threadId"))}</span><span class="cc-meta-v">${esc(task.codexThreadId || "—")}</span></div>
          <div class="cc-meta-item"><span class="cc-meta-k">${esc(t("tokens"))}</span><span class="cc-meta-v">${esc(usage)}</span></div>
          <div class="cc-meta-item" style="grid-column:1 / -1"><span class="cc-meta-k">${esc(t("cwd"))}</span><span class="cc-meta-v">${esc(task.worktreePath || task.cwd)}</span></div>
        </div>
        <div class="cc-actions">
          ${isRunning ? `<button class="cc-btn cc-btn-danger" data-action="cancel" data-task-id="${esc(task.taskId)}">${esc(t("cancel"))}</button>` : ""}
          ${canSend ? `<button class="cc-btn cc-btn-primary" data-action="send-chat" data-task-id="${esc(task.taskId)}">${esc(t("sendToChat"))}</button>` : ""}
        </div>
      </div>
      ${reviewHtml}
      ${filesHtml}
      ${messageHtml}
      ${diffHtml}
      ${timelineHtml}
    `;
  }

  function renderProviderSelect(health, settings) {
    const preferred = (settings && settings.preferredProvider) || "";
    const profiles = (health && health.auth && health.auth.customProvider && health.auth.customProvider.providers) || [];
    const seen = new Set();
    const options = [`<option value="" ${preferred === "" ? "selected" : ""}>${esc(t("providerAuto"))}</option>`];

    for (const p of profiles) {
      seen.add(p.name);
      let tag = p.endpointType || "remote";
      if (p.endpointType === "local-loopback" && p.localPort) {
        tag = (p.localListening ? t("localOnline") : t("localOffline")).replace("{port}", String(p.localPort));
      }
      const sel = preferred === p.name ? "selected" : "";
      options.push(`<option value="${esc(p.name)}" ${sel}>${esc(p.name)} (${esc(tag)})</option>`);
    }
    if (preferred && !seen.has(preferred)) {
      options.push(`<option value="${esc(preferred)}" selected>${esc(preferred)}</option>`);
    }
    return `<select class="cc-select" id="cc-provider-select" aria-label="${esc(t("provider"))}">${options.join("")}</select>`;
  }

  function render() {
    const root = document.getElementById("app");
    if (!root) return;

    const health = snapshot && snapshot.health;
    const settings = (snapshot && snapshot.settings) || {};
    const tasks = (snapshot && snapshot.tasks) || [];
    const stats = (snapshot && snapshot.stats) || { total: tasks.length, running: 0 };

    if (!selectedTaskId || !tasks.some((x) => x.taskId === selectedTaskId)) {
      selectedTaskId = (snapshot && snapshot.selectedTaskId) || (tasks[0] && tasks[0].taskId) || "";
      bridge.setSelectedTaskId(selectedTaskId);
    }

    const selectedTask =
      (snapshot && snapshot.selectedTask && snapshot.selectedTask.taskId === selectedTaskId
        ? snapshot.selectedTask
        : tasks.find((x) => x.taskId === selectedTaskId)) || null;
    const selectedDiff = snapshot && snapshot.selectedDiff;

    const showAuthWarn = Boolean(
      health &&
        health.ok &&
        health.auth &&
        !health.auth.configured &&
        !health.auth.cliLoggedIn &&
        !health.auth.hasOpenAiApiKey
    );

    const profiles = (health && health.auth && health.auth.customProvider && health.auth.customProvider.providers) || [];
    const effectiveProviderName =
      settings.preferredProvider ||
      (health && health.auth && health.auth.customProvider && health.auth.customProvider.activeProvider) ||
      "";
    const effectiveProfile = profiles.find((p) => p.name === effectiveProviderName) || null;
    const offlineWarning =
      !showAuthWarn &&
      effectiveProfile &&
      effectiveProfile.endpointType === "local-loopback" &&
      effectiveProfile.localListening === false
        ? t("localOfflineBanner")
            .replace("{provider}", effectiveProfile.name)
            .replace("{port}", String(effectiveProfile.localPort || ""))
        : "";

    const collabEnabled = Boolean(settings.collaborationEnabled);

    root.innerHTML = `
      <div class="cc-shell">
        <header class="cc-header">
          <div class="cc-brand">
            <div class="cc-title-wrap">
              <span class="cc-title">${esc(t("title"))}</span>
              <span class="cc-subtitle">${esc(t("subtitle"))}</span>
            </div>
          </div>
          <div class="cc-header-controls">
            ${renderHealthPill(health)}
            ${renderProviderSelect(health, settings)}
            <span class="cc-pill"><span class="cc-dot ${stats.running > 0 ? "pulse" : ""}"></span>${stats.running} ${esc(t("running"))}</span>
            <button class="cc-btn" id="cc-refresh">${esc(t("refresh"))}</button>
            <button class="cc-btn" id="cc-clear">${esc(t("clearFinished"))}</button>
            <button class="cc-btn" id="cc-lang">${lang === "zh" ? "EN" : "中文"}</button>
          </div>
        </header>
        <div class="cc-collab-bar ${collabEnabled ? "is-on" : ""}">
          <button
            class="cc-switch-btn ${collabEnabled ? "is-on" : ""}"
            id="cc-collab-toggle"
            role="switch"
            aria-checked="${collabEnabled ? "true" : "false"}"
          >
            <span class="cc-switch-track"><span class="cc-switch-thumb"></span></span>
            <span>${esc(collabEnabled ? t("collabOnTitle") : t("collabOffTitle"))}</span>
          </button>
          <span class="cc-collab-desc">${esc(collabEnabled ? t("collabOnHint") : t("collabOffHint"))}</span>
        </div>
        ${showAuthWarn ? `<div class="cc-banner">${esc(t("authWarn"))}</div>` : ""}
        ${offlineWarning ? `<div class="cc-banner">${esc(offlineWarning)}</div>` : ""}
        <div class="cc-workspace">
          <aside class="cc-sidebar">
            <div class="cc-pane-head">
              <span>${esc(t("workers"))} (${tasks.length})</span>
            </div>
            <div class="cc-task-list">${renderTaskList(tasks)}</div>
          </aside>
          <main class="cc-inspector">${renderInspector(selectedTask, selectedDiff)}</main>
        </div>
      </div>
    `;

    const collabToggle = document.getElementById("cc-collab-toggle");
    if (collabToggle) {
      collabToggle.onclick = () => {
        void bridge.setCollabMode(!collabEnabled);
      };
    }

    const providerSelect = document.getElementById("cc-provider-select");
    if (providerSelect) {
      providerSelect.onchange = () => {
        void bridge.setProvider(/** @type {HTMLSelectElement} */ (providerSelect).value);
      };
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

    root.querySelectorAll("[data-task-id].cc-task-card").forEach((el) => {
      el.addEventListener("click", () => {
        selectedTaskId = el.getAttribute("data-task-id") || "";
        bridge.setSelectedTaskId(selectedTaskId);
        render();
        void bridge.refresh();
      });
    });

    root.querySelectorAll("[data-action='cancel']").forEach((el) => {
      el.addEventListener("click", () => {
        const id = el.getAttribute("data-task-id");
        if (id) void bridge.cancelTask(id);
      });
    });

    root.querySelectorAll("[data-action='send-chat']").forEach((el) => {
      el.addEventListener("click", () => {
        if (!selectedTask) return;
        const summary = [
          `Codex task ${selectedTask.taskId} (${selectedTask.roleLabel || selectedTask.role}, status=${selectedTask.status})`,
          selectedTask.codexThreadId ? `Thread: ${selectedTask.codexThreadId}` : "",
          selectedTask.lastMessage || selectedTask.error || "",
        ]
          .filter(Boolean)
          .join("\n\n");
        void bridge.sendToChat(summary);
      });
    });

    root.querySelectorAll("[data-open-file]").forEach((el) => {
      el.addEventListener("click", () => {
        const filePath = el.getAttribute("data-open-file") || "";
        const cwd = el.getAttribute("data-cwd") || "";
        void bridge.openFileInAntigravity(filePath, cwd);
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
      snapshot = evt.data;
      render();
    }
  });

  render();
  void bridge.connect();
})();
