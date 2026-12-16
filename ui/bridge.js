// @ts-check
/**
 * SEP-1865 MCP App iframe bridge for Codex Conductor.
 * Runs inside an isolated iframe with strict CSP (no external network / storage).
 */
(function () {
  "use strict";

  const PROTOCOL_VERSION = "2026-01-26";
  const MAX_IN_FLIGHT = 4;
  let nextRpcId = 1;
  /** @type {Map<number, { resolve: (v: any) => void, reject: (e: any) => void }>} */
  const pending = new Map();
  /** @type {((msg: any) => void)[]} */
  const listeners = [];
  let inFlight = 0;
  let hostCapabilities = {};
  let selectedTaskId = "";
  let diffSource = "live";
  let selectionGeneration = 0;
  let hasLocalTaskSelection = false;
  let pollTimer = 0;
  let currentPollMs = 8000;
  let snapshotRequestPending = false;
  let snapshotRefreshQueued = false;

  function emit(evt) {
    for (const fn of listeners) {
      try {
        fn(evt);
      } catch {
        // Ignore subscriber error
      }
    }
  }

  function sendRaw(payload) {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(payload, "*");
    }
  }

  function rpcRequest(method, params, timeoutMs) {
    const id = nextRpcId++;
    const effectiveTimeout = typeof timeoutMs === "number" && timeoutMs > 0 ? timeoutMs : 15000;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!pending.has(id)) return;
        pending.delete(id);
        reject(new Error("RPC timeout: " + method));
      }, effectiveTimeout);
      pending.set(id, { resolve, reject, timer });
      sendRaw({ jsonrpc: "2.0", id, method, params: params || {} });
    });
  }

  function rpcNotify(method, params) {
    sendRaw({ jsonrpc: "2.0", method, params: params || {} });
  }

  function applyHostContext(ctx) {
    if (!ctx || typeof ctx !== "object") return;
    const rawTheme = typeof ctx.theme === "string" ? ctx.theme.trim().toLowerCase() : "";
    const normalizedTheme =
      rawTheme === "light" || rawTheme.includes("light")
        ? "light"
        : (rawTheme === "dark" || rawTheme.includes("dark") ? "dark" : "");
    if (normalizedTheme) {
      if (document.documentElement) {
        if (document.documentElement.dataset) {
          document.documentElement.dataset.theme = normalizedTheme;
        }
        if (document.documentElement.style) {
          document.documentElement.style.colorScheme = normalizedTheme;
        }
      }
    }
    const vars = ctx.styles && ctx.styles.variables;
    if (vars && typeof vars === "object") {
      for (const [k, v] of Object.entries(vars)) {
        if (typeof k === "string" && k.startsWith("--") && typeof v === "string") {
          document.documentElement.style.setProperty(k, v);
        }
      }
    }
    if (ctx.locale) {
      emit({ type: "locale", locale: String(ctx.locale) });
    }
  }

  async function callServerTool(name, args, opts) {
    if (inFlight >= MAX_IN_FLIGHT) return null;
    inFlight += 1;
    try {
      const timeoutMs = opts && typeof opts.timeoutMs === "number" ? opts.timeoutMs : 15000;
      const res = await rpcRequest("tools/call", { name, arguments: args || {} }, timeoutMs);
      // Keep the MCP envelope for transcript errors and structured results.
      if (name === "codex_ui_export_transcript") return res;
      return res && res.structuredContent ? res.structuredContent : res;
    } finally {
      inFlight = Math.max(0, inFlight - 1);
    }
  }

  function schedulePolling(hasRunning) {
    const targetMs = hasRunning ? 2000 : 8000;
    if (pollTimer && currentPollMs === targetMs) return;
    if (pollTimer) clearInterval(pollTimer);
    currentPollMs = targetMs;
    pollTimer = setInterval(() => {
      if (document.visibilityState === "hidden") return;
      void refreshSnapshot();
    }, currentPollMs);
  }

  function updateSelectedTaskId(taskId) {
    if (taskId === selectedTaskId) return;
    selectedTaskId = taskId;
    selectionGeneration += 1;
    if (snapshotRequestPending) snapshotRefreshQueued = true;
  }

  async function refreshSnapshot() {
    if (snapshotRequestPending) {
      snapshotRefreshQueued = true;
      return;
    }
    snapshotRequestPending = true;
    const requestedTaskId = selectedTaskId;
    const requestedDiffSource = diffSource;
    try {
      /** @type {Record<string, any>} */
      const snapArgs = { taskId: requestedTaskId || undefined };
      if (requestedDiffSource === "snapshot") snapArgs.diffSource = "snapshot";
      const sc = await callServerTool("codex_ui_snapshot", snapArgs);
      if (sc && requestedTaskId === selectedTaskId && requestedDiffSource === diffSource) {
        const hasRunning = Boolean(sc.stats && sc.stats.running > 0);
        schedulePolling(hasRunning);
        emit({ type: "snapshot", data: sc });
      }
    } catch {
      // Keep last snapshot on transient error
    } finally {
      snapshotRequestPending = false;
      if (snapshotRefreshQueued) {
        snapshotRefreshQueued = false;
        void refreshSnapshot();
      }
    }
  }

  window.addEventListener("message", (event) => {
    if (window.parent && window.parent !== window && event.source !== window.parent) return;
    const msg = event.data;
    if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") return;

    if (msg.id !== undefined && pending.has(msg.id)) {
      const entry = pending.get(msg.id);
      pending.delete(msg.id);
      if (entry.timer && typeof clearTimeout === "function") clearTimeout(entry.timer);
      if (msg.error) entry.reject(new Error(msg.error.message || "RPC error"));
      else entry.resolve(msg.result);
      return;
    }

    const method = String(msg.method || "");
    const params = msg.params || {};
    if (method === "ui/notifications/host-context-changed") {
      applyHostContext(params);
    } else if (method === "ui/notifications/tool-input") {
      const args = params.arguments || {};
      if (!hasLocalTaskSelection && args.taskId) updateSelectedTaskId(String(args.taskId));
    } else if (method === "ui/notifications/tool-result") {
      const snapshot = params.structuredContent;
      if (!snapshot) return;
      const taskId = String(snapshot.selectedTaskId || "");
      // Host tool results can arrive after the user has selected another task in this view.
      if (hasLocalTaskSelection && taskId !== selectedTaskId) return;
      if (taskId) updateSelectedTaskId(taskId);
      schedulePolling(Boolean(snapshot.stats && snapshot.stats.running > 0));
      emit({ type: "snapshot", data: snapshot });
    } else if (method === "ping" && msg.id !== undefined) {
      sendRaw({ jsonrpc: "2.0", id: msg.id, result: {} });
    }
  });

  async function connectHost() {
    const preview = /** @type {any} */ (window).__CODEX_CONDUCTOR_PREVIEW__;
    if (preview && typeof preview === "object") {
      if (preview.hostContext) applyHostContext(preview.hostContext);
      hostCapabilities = preview.capabilities || { message: true };
      emit({ type: "capabilities", capabilities: hostCapabilities });
      if (preview.snapshot) emit({ type: "snapshot", data: preview.snapshot });
      if (preview.quota) emit({ type: "quota", data: preview.quota });
      if (preview.models) emit({ type: "models", data: preview.models });
      if (preview.threads) emit({ type: "threads", data: preview.threads });
      if (preview.sessions) emit({ type: "sessions", data: preview.sessions });
      return;
    }

    try {
      const init = await rpcRequest("ui/initialize", {
        protocolVersion: PROTOCOL_VERSION,
        appInfo: { name: "codex-conductor", version: "__CONDUCTOR_VERSION__" },
        appCapabilities: {},
      });
      if (init && typeof init === "object") {
        hostCapabilities = init.hostCapabilities || {};
        if (init.hostContext) applyHostContext(init.hostContext);
      }
      rpcNotify("ui/notifications/initialized", {});
      emit({ type: "capabilities", capabilities: hostCapabilities });
      schedulePolling(false);
      await refreshSnapshot();
    } catch {
      emit({ type: "standalone" });
    }
  }

  function toFileUri(filePath, cwd) {
    let abs = String(filePath || "").trim();
    if (!abs) return "";
    const isUnc = /^(?:\\\\|\/\/)[^\\/]+[\\/][^\\/]+/.test(abs);
    if (!isUnc && !abs.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(abs) && cwd) {
      const sep = cwd.includes("\\") ? "\\" : "/";
      abs = cwd.replace(/[\\/]+$/, "") + sep + abs.replace(/^[\\/]+/, "");
    }
    const encodePath = path => path.split("/").map(encodeURIComponent).join("/");
    const uncMatch = abs.match(/^(?:\\\\|\/\/)([^\\/]+)[\\/]([^\\/]+)(.*)$/);
    if (uncMatch) {
      const host = encodeURIComponent(uncMatch[1]);
      const share = encodeURIComponent(uncMatch[2]);
      const rest = uncMatch[3].replace(/\\/g, "/").split("/").filter(Boolean).map(encodeURIComponent).join("/");
      return `file://${host}/${share}${rest ? "/" + rest : ""}`;
    }
    const normalized = abs.replace(/\\/g, "/");
    if (/^[A-Za-z]:\//.test(normalized)) {
      return "file:///" + normalized.slice(0, 2) + encodePath(normalized.slice(2));
    }
    if (normalized.startsWith("/")) {
      return "file://" + encodePath(normalized);
    }
    return "";
  }

  /** @type {any} */ (window).CodexConductorBridge = {
    onEvent(fn) {
      listeners.push(fn);
    },
    connect: connectHost,
    refresh: refreshSnapshot,
    setSelectedTaskId(id, { fromSnapshot = false } = {}) {
      if (!fromSnapshot) {
        hasLocalTaskSelection = true;
        selectionGeneration += 1;
      }
      updateSelectedTaskId(String(id || ""));
    },
    setDiffSource(nextSource) {
      const normalized = nextSource === "snapshot" ? "snapshot" : "live";
      if (normalized === diffSource) return;
      diffSource = normalized;
      if (snapshotRequestPending) snapshotRefreshQueued = true;
    },
    getCapabilities() {
      return hostCapabilities;
    },
    async cancelTask(taskId) {
      const sc = await callServerTool("codex_ui_cancel_task", { taskId });
      if (sc) emit({ type: "snapshot", data: sc });
    },
    async clearFinished() {
      const sc = await callServerTool("codex_ui_clear_finished", {});
      if (sc) emit({ type: "snapshot", data: sc });
    },
    async setProvider(provider) {
      const sc = await callServerTool("codex_ui_set_provider", {
        provider: provider || "auto",
      });
      if (sc && !sc.isError) {
        emit({ type: "models", data: null });
        emit({ type: "snapshot", data: sc });
        void this.getModels(true);
      }
      return sc;
    },
    async setCollabMode(enabled) {
      const sc = await callServerTool("codex_ui_set_collab_mode", {
        enabled: Boolean(enabled),
      });
      if (sc) emit({ type: "snapshot", data: sc });
    },
    async updateSettings(patch) {
      const sc = await callServerTool("codex_ui_update_settings", patch || {});
      if (sc && !sc.isError) emit({ type: "snapshot", data: sc });
      return sc;
    },
    async checkUpdates(force = true) {
      const sc = await callServerTool("codex_ui_check_updates", {
        force: force !== false,
      });
      if (sc && !sc.isError) {
        if ((hasLocalTaskSelection || selectedTaskId || diffSource === "snapshot") && sc.updateCheck) {
          emit({ type: "updateCheck", data: sc.updateCheck });
        } else {
          emit({ type: "snapshot", data: sc });
        }
      }
      return sc;
    },
    async setModel(patch) {
      const sc = await callServerTool("codex_ui_set_model", patch || {});
      if (sc && !sc.isError) emit({ type: "snapshot", data: sc });
      return sc;
    },
    async reworkTask(args) {
      const submitSelectionGen = selectionGeneration;
      const sc = await callServerTool("codex_ui_rework", args || {});
      if (sc && !sc.isError && sc.selectedTaskId) {
        if (selectionGeneration === submitSelectionGen) {
          hasLocalTaskSelection = true;
          updateSelectedTaskId(String(sc.selectedTaskId));
          if (Array.isArray(sc.tasks)) {
            emit({ type: "snapshot", data: sc });
          } else {
            void refreshSnapshot();
          }
        } else {
          void refreshSnapshot();
        }
      }
      return sc;
    },
    async exportTranscript(args) {
      const res = await callServerTool("codex_ui_export_transcript", args, { timeoutMs: 30000 });
      if (res && !res.isError && res.structuredContent && args.action === "inspect") {
        emit({ type: "transcript", data: res.structuredContent });
      }
      return res;
    },
    async manageSession(args) {
      const sc = await callServerTool("codex_ui_session", args || { action: "list" });
      if (sc) emit({ type: "snapshot", data: sc });
      return sc;
    },
    async clearTelemetry() {
      const sc = await callServerTool("codex_ui_clear_telemetry", {});
      if (sc) emit({ type: "snapshot", data: sc });
    },
    async getQuota(forceRefresh = false) {
      const sc = await callServerTool("codex_ui_quota", { refresh: Boolean(forceRefresh) });
      if (sc && sc.quota) emit({ type: "quota", data: sc.quota });
      return sc && sc.quota ? sc.quota : null;
    },
    async getModels(forceRefresh = false) {
      const sc = await callServerTool("codex_ui_models", { refresh: Boolean(forceRefresh) });
      if (sc) emit({ type: "models", data: sc });
      return sc;
    },
    async manageProviders(args) {
      const sc = await callServerTool("codex_ui_providers", args || { action: "list" });
      if (sc) emit({ type: "providers", data: sc });
      return sc;
    },
    async manageThreads(args) {
      const sc = await callServerTool("codex_ui_threads", args || { action: "list" });
      if (sc) emit({ type: "threads", data: sc });
      return sc;
    },
    async dshSetup(args) {
      const payload = args || { action: "inspect" };
      const timeoutMs =
        payload.action === "install"
          ? 600000
          : payload.action === "uninstall"
            ? 90000
            : 30000;
      const sc = await callServerTool("codex_ui_dsh_setup", payload, { timeoutMs });
      if (sc && !sc.isError) {
        emit({ type: "dsh", data: sc });
        if (sc.collabUpdated) {
          void refreshSnapshot();
        }
      }
      return sc;
    },
    async sendToChat(text) {
      if (!hostCapabilities.message) return false;
      try {
        await rpcRequest("ui/message", {
          role: "user",
          content: [{ type: "text", text }],
        });
        return true;
      } catch {
        return false;
      }
    },
    async openExternalLink(url) {
      const safeUrl = typeof url === "string" ? url.trim() : "";
      if (!/^https:\/\//i.test(safeUrl)) return false;
      if (!hostCapabilities || !hostCapabilities.openLinks) return false;
      try {
        const res = await rpcRequest("ui/open-link", { url: safeUrl });
        return res !== false && !res?.isError && !res?.error;
      } catch {
        return false;
      }
    },
    async openFileInAntigravity(filePath, cwd) {
      const uri = toFileUri(filePath, cwd);
      if (!uri) return false;
      try {
        const res = await rpcRequest("com.google.antigravity/toggle-aux-pane", {
          tabType: "fileView",
          uri,
        });
        return res !== false && !res?.isError && !res?.error;
      } catch {
        return false;
      }
    },
  };
})();
