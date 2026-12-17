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
  /** @type {Map<number, { resolve: (v: any) => void, reject: (e: any) => void, timer: ReturnType<typeof setTimeout> }>} */
  const pending = new Map();
  /** @type {((msg: any) => void)[]} */
  const listeners = [];
  let inFlight = 0;
  /** @type {Array<() => void>} */
  const waiting = [];
  let lastFailedTool = "";
  let provider = null;
  let providerGeneration = 0;
  let settingsVersion;
  let hostCapabilities = {};
  let selectedTaskId = "";
  let diffSource = "live";
  let hasLocalDiffSelection = false;
  let selectionGeneration = 0;
  let hasLocalTaskSelection = false;
  let pollTimer = 0;
  let currentPollMs = 8000;
  let snapshotRequestPending = false;
  let snapshotRefreshQueued = false;
  let snapshotGeneration = 0;

  function emit(evt) {
    if (evt.data?.isError) return;
    if (evt.type === "snapshot" && evt.data?.settings) {
      snapshotGeneration += 1;
      settingsVersion = evt.data.health?.store?.settingsVersion;
      const next = evt.data.settings.preferredProvider || "";
      if (provider !== null && provider !== next) providerGeneration += 1;
      provider = next;
    }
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
      try {
        sendRaw({ jsonrpc: "2.0", id, method, params: params || {} });
      } catch (err) {
        pending.delete(id);
        clearTimeout(timer);
        reject(err);
      }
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
    // Hand the freed slot directly to the next request instead of dropping clicks.
    if (inFlight >= MAX_IN_FLIGHT) await new Promise((resolve) => waiting.push(() => resolve(undefined)));
    else inFlight += 1;
    try {
      const timeoutMs = opts && typeof opts.timeoutMs === "number" ? opts.timeoutMs : 15000;
      let res;
      try {
        res = await rpcRequest("tools/call", { name, arguments: args || {} }, timeoutMs);
      } catch (err) {
        res = { isError: true, content: [{ type: "text", text: err.message || String(err) }] };
      }
      if (res?.isError) {
        // Keep structured diagnostics (especially export retries) out of snapshot state.
        if (!["codex_ui_export_transcript", "codex_ui_dsh_setup", "codex_ui_rework", "codex_ui_check_updates"].includes(name)) {
          lastFailedTool = name;
          emit({ type: "toolError", message: res.content?.[0]?.text || "Failed to call " + name });
        }
        return res;
      }
      if (name === lastFailedTool) {
        lastFailedTool = "";
        emit({ type: "toolError", message: "" });
      }
      if (name === "codex_ui_export_transcript") return res;
      return res && res.structuredContent ? res.structuredContent : res;
    } finally {
      const next = waiting.shift();
      if (next) next();
      else inFlight -= 1;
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
    const generation = snapshotGeneration;
    const requestedTaskId = selectedTaskId;
    const requestedDiffSource = diffSource;
    try {
      /** @type {Record<string, any>} */
      const snapArgs = { taskId: requestedTaskId || undefined };
      if (requestedDiffSource === "snapshot") snapArgs.diffSource = "snapshot";
      const sc = await callServerTool("codex_ui_snapshot", snapArgs);
      if (sc && !sc.isError && generation === snapshotGeneration &&
          requestedTaskId === selectedTaskId && requestedDiffSource === diffSource) {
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

    if (msg.method === undefined && msg.id !== undefined && pending.has(msg.id)) {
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
      if (!hasLocalDiffSelection && args.diffSource) updateDiffSource(args.diffSource);
    } else if (method === "ui/notifications/tool-result") {
      const snapshot = params.structuredContent;
      if (params.isError || !snapshot) return;
      const taskId = String(snapshot.selectedTaskId || "");
      // Host tool results can arrive after the user has selected another task in this view.
      if (hasLocalTaskSelection && taskId !== selectedTaskId) return;
      const source = snapshot.selectedDiff?.source;
      if (hasLocalDiffSelection && source && source !== diffSource) return;
      if (source) updateDiffSource(source);
      if (taskId) updateSelectedTaskId(taskId);
      schedulePolling(Boolean(snapshot.stats && snapshot.stats.running > 0));
      emit({ type: "snapshot", data: snapshot });
    } else if (method === "ping" && msg.id !== undefined) {
      sendRaw({ jsonrpc: "2.0", id: msg.id, result: {} });
    }
  });

  function updateDiffSource(source) {
    const normalized = source === "snapshot" ? "snapshot" : "live";
    if (normalized === diffSource) return;
    diffSource = normalized;
    if (snapshotRequestPending) snapshotRefreshQueued = true;
  }

  // Mutation results normally select the newest task and use its live diff.
  // Re-fetch the requested detail instead of switching the user's view.
  function publishMutation(sc) {
    if (!sc || sc.isError) return;
    // The newer view already includes any older settings writes.
    if (sc.health?.store?.settingsVersion < settingsVersion) return;
    if ((selectedTaskId && sc.selectedTaskId !== selectedTaskId) ||
        (sc.selectedDiff && sc.selectedDiff.source !== diffSource)) {
      snapshotGeneration += 1;
      void refreshSnapshot();
      return;
    }
    emit({ type: "snapshot", data: sc });
  }

  async function saveSettings(name, patch) {
    // Keep the displayed revision even if this request has to wait for a slot.
    const sc = await callServerTool(name, {
      ...(Number.isInteger(settingsVersion) ? { expectedSettingsVersion: settingsVersion } : {}),
      ...patch,
    });
    publishMutation(sc);
    return sc;
  }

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
      hasLocalDiffSelection = true;
      updateDiffSource(nextSource);
    },
    getCapabilities() {
      return hostCapabilities;
    },
    async cancelTask(taskId) {
      const sc = await callServerTool("codex_ui_cancel_task", { taskId });
      publishMutation(sc);
      return sc;
    },
    async clearFinished() {
      const sc = await callServerTool("codex_ui_clear_finished", {});
      publishMutation(sc);
      return sc;
    },
    setProvider(provider) {
      return saveSettings("codex_ui_set_provider", { provider: provider || "auto" });
    },
    setCollabMode(enabled) {
      return saveSettings("codex_ui_set_collab_mode", { enabled: Boolean(enabled) });
    },
    updateSettings(patch) {
      return saveSettings("codex_ui_update_settings", patch);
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
    setModel(patch) {
      return saveSettings("codex_ui_set_model", patch);
    },
    async reworkTask(args) {
      const submitSelectionGen = selectionGeneration;
      const sc = await callServerTool("codex_ui_rework", args || {});
      if (sc && !sc.isError && sc.selectedTaskId) {
        if (selectionGeneration === submitSelectionGen) {
          hasLocalTaskSelection = true;
          updateSelectedTaskId(String(sc.selectedTaskId));
          if (Array.isArray(sc.tasks)) {
            publishMutation(sc);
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
      publishMutation(sc);
      return sc;
    },
    async clearTelemetry() {
      const sc = await callServerTool("codex_ui_clear_telemetry", {});
      publishMutation(sc);
      return sc;
    },
    async getQuota(forceRefresh = false) {
      const generation = providerGeneration;
      const sc = await callServerTool("codex_ui_quota", { refresh: Boolean(forceRefresh) });
      if (generation !== providerGeneration) return null;
      if (sc && sc.quota) emit({ type: "quota", data: sc.quota });
      return sc && sc.quota ? sc.quota : null;
    },
    async getModels(forceRefresh = false) {
      const generation = providerGeneration;
      const sc = await callServerTool("codex_ui_models", { refresh: Boolean(forceRefresh) });
      if (generation !== providerGeneration) return null;
      if (sc) emit({ type: "models", data: sc });
      return sc;
    },
    async manageProviders(args) {
      const sc = await callServerTool("codex_ui_providers", args || { action: "list" });
      if (sc) emit({ type: "providers", data: sc });
      return sc;
    },
    async manageThreads(args) {
      const generation = providerGeneration;
      const sc = await callServerTool("codex_ui_threads", args || { action: "list" });
      if (generation !== providerGeneration) return null;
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
