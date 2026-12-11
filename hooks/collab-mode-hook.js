#!/usr/bin/env node
// @ts-check
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

/**
 * Resolve the Conductor `state.json` path (honoring PLUGIN_DATA or explicit override).
 * @param {{ pluginDataDir?: string }} [opts]
 * @returns {string}
 */
function resolveStatePath(opts = {}) {
  const dataDir =
    opts.pluginDataDir ||
    process.env.PLUGIN_DATA ||
    path.join(os.homedir(), ".gemini", "codex-conductor-data");
  return path.join(dataDir, "state.json");
}

/**
 * Read persisted Conductor settings safely (defaulting collaboration OFF, share/quota-saver ON).
 * @param {string} statePath
 */
function readConductorSettings(statePath) {
  const defaults = {
    collaborationEnabled: false,
    preferredProvider: null,
    preferredModel: null,
    fastModel: null,
    preferredReasoningEffort: null,
    autoShareSession: true,
    quotaSaverMode: true,
  };
  try {
    if (!statePath || !fs.existsSync(statePath)) {
      return defaults;
    }
    const parsed = JSON.parse(fs.readFileSync(statePath, "utf8"));
    const s = parsed && typeof parsed === "object" ? parsed.settings : null;
    if (!s || typeof s !== "object") return defaults;
    const cleanStr = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
    return {
      collaborationEnabled: Boolean(s.collaborationEnabled),
      preferredProvider: cleanStr(s.preferredProvider),
      preferredModel: cleanStr(s.preferredModel),
      fastModel: cleanStr(s.fastModel),
      preferredReasoningEffort: cleanStr(s.preferredReasoningEffort),
      autoShareSession: typeof s.autoShareSession === "boolean" ? s.autoShareSession : true,
      quotaSaverMode: typeof s.quotaSaverMode === "boolean" ? s.quotaSaverMode : true,
    };
  } catch {
    return defaults;
  }
}

/**
 * Evaluate the Antigravity `PreInvocation` hook payload and return strict `PreInvocationHookResult`.
 * Never throws; returns `{}` on non-0 invocations or when unchanged for this conversation.
 * @param {Record<string, any>} input
 * @param {{ pluginDataDir?: string }} [opts]
 * @returns {{ injectSteps?: Array<{ systemMessage: { systemMessage: string } }> }}
 */
function evaluatePreInvocationHook(input, opts = {}) {
  try {
    const payload = input && typeof input === "object" ? input : {};
    if (typeof payload.invocationNum === "number" && payload.invocationNum !== 0) {
      return {};
    }

    const statePath = resolveStatePath(opts);
    const settings = readConductorSettings(statePath);
    const signature = settings.collaborationEnabled
      ? `on:${settings.preferredProvider || "auto"}:${settings.preferredModel || "auto"}:${settings.fastModel || "auto"}:${settings.quotaSaverMode ? 1 : 0}:${settings.autoShareSession ? 1 : 0}`
      : "off";

    const artifactDir =
      typeof payload.artifactDirectoryPath === "string" ? payload.artifactDirectoryPath.trim() : "";
    const convId =
      typeof payload.conversationId === "string" ? payload.conversationId.trim() : "";

    let wasUnchanged = false;
    if (artifactDir && convId) {
      const scratchDir = path.join(artifactDir, "scratch");
      const markerPath = path.join(scratchDir, ".codex_collab_hook_state.json");
      let markers = {};
      try {
        if (fs.existsSync(markerPath)) {
          const parsed = JSON.parse(fs.readFileSync(markerPath, "utf8"));
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            markers = parsed;
          }
        }
      } catch {
        markers = {};
      }

      wasUnchanged = markers[convId] === signature;
      if (!settings.collaborationEnabled && wasUnchanged) {
        return {};
      }

      if (!wasUnchanged) {
        try {
          fs.mkdirSync(scratchDir, { recursive: true });
          markers[convId] = signature;
          // Keep marker map compact
          const keys = Object.keys(markers);
          if (keys.length > 50) {
            for (const oldKey of keys.slice(0, keys.length - 50)) {
              delete markers[oldKey];
            }
          }
          fs.writeFileSync(markerPath, JSON.stringify(markers), "utf8");
        } catch {
          // Non-fatal if scratch isn't writable
        }
      }
    }

    const modelHint = `model: ${settings.preferredModel || "auto"}${settings.fastModel ? `, fastAsk: ${settings.fastModel}` : ""}`;
    let message;
    if (!settings.collaborationEnabled) {
      message =
        "[Codex Conductor] Collaboration Mode is OFF (Antigravity Solo Mode). Work solo as Antigravity only; do NOT call Codex dispatch/review tools unless the user turns Collaboration Mode ON.";
    } else if (wasUnchanged) {
      message = `[Codex Conductor] Collaboration ON (${settings.preferredProvider || "auto"}, ${modelHint}). Mandatory gates: sync context (codex_sync_context/sessionContext), delegate non-trivial coding/tests/debugging via codex_dispatch (worktree: true if parallel), and run codex_review/codex_ask before finishing or committing.`;
    } else {
      message = `[Codex Conductor] Collaboration Mode is ON (provider: ${settings.preferredProvider || "auto"}, ${modelHint}, sharedSession: ${settings.autoShareSession ? "ON" : "OFF"}, quotaSaver: ${settings.quotaSaverMode ? "ON" : "OFF"}). MANDATORY WORKFLOW: For any non-trivial coding, refactoring, debugging, or multi-file change, sync requirements via codex_sync_context/sessionContext, delegate focused implementation/tests via codex_dispatch (use worktree: true when editing in parallel), and run codex_review or codex_ask before finishing or committing. Do NOT silently complete multi-file engineering work solo.`;
    }

    return {
      injectSteps: [
        {
          systemMessage: {
            systemMessage: message,
          },
        },
      ],
    };
  } catch {
    return {};
  }
}

function main() {
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    raw += chunk;
  });
  process.stdin.on("end", () => {
    let input = {};
    try {
      if (raw.trim()) input = JSON.parse(raw);
    } catch {
      input = {};
    }
    const result = evaluatePreInvocationHook(input);
    process.stdout.write(`${JSON.stringify(result)}\n`);
  });
  process.stdin.resume();
}

if (require.main === module) {
  main();
}

module.exports = {
  resolveStatePath,
  readConductorSettings,
  evaluatePreInvocationHook,
};
