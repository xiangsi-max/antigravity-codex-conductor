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
    stateReadError: false,
    collaborationEnabled: false,
    preferredProvider: null,
    preferredModel: null,
    fastModel: null,
    preferredReasoningEffort: null,
    autoShareSession: true,
    quotaSaverMode: true,
  };
  if (!statePath) return defaults;
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath, "utf8"));
    // Mirror TaskStore._readDiskStateRaw without loading the store in the hook.
    const isRecord = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
    if (
      !isRecord(parsed) ||
      ["tasks", "settings", "deletedTasks", "settingsFieldVersions"].some(
        (key) => Object.hasOwn(parsed, key) && !isRecord(parsed[key])
      ) ||
      (isRecord(parsed.tasks) && Object.values(parsed.tasks).some((task) => !isRecord(task)))
    ) {
      return { ...defaults, stateReadError: true };
    }
    const s = parsed.settings;
    if (!s) return defaults;
    const cleanStr = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
    return {
      stateReadError: false,
      collaborationEnabled: Boolean(s.collaborationEnabled),
      preferredProvider: cleanStr(s.preferredProvider),
      preferredModel: cleanStr(s.preferredModel),
      fastModel: cleanStr(s.fastModel),
      preferredReasoningEffort: cleanStr(s.preferredReasoningEffort),
      autoShareSession: typeof s.autoShareSession === "boolean" ? s.autoShareSession : true,
      quotaSaverMode: typeof s.quotaSaverMode === "boolean" ? s.quotaSaverMode : true,
    };
  } catch (err) {
    // Only a missing file implies the default mode. An access or parse failure leaves it unknown.
    return /** @type {any} */ (err)?.code === "ENOENT" ? defaults : { ...defaults, stateReadError: true };
  }
}

/**
 * Evaluate the Antigravity `PreInvocation` hook payload and return strict `PreInvocationHookResult`.
 * Never throws. Skip non-0 invocations and repeated OFF or error messages per conversation.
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
    const signature = settings.stateReadError
      ? "error"
      : settings.collaborationEnabled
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
    if (settings.stateReadError) {
      message =
        "[Codex Conductor] Warning: could not read Conductor state.json; run codex_doctor before assuming Solo Mode.";
    } else if (!settings.collaborationEnabled) {
      message =
        "[Codex Conductor] Collaboration Mode is OFF (Antigravity Solo Mode). Work solo as Antigravity only; do NOT call Codex dispatch/review tools unless the user turns Collaboration Mode ON.";
    } else {
      const intro = wasUnchanged
        ? `[Codex Conductor] Collaboration ON (${settings.preferredProvider || "auto"}, ${modelHint}) — ` +
          "For non-trivial coding/tests/debugging, multi-file/script/deliverable edits and audits, "
        : `[Codex Conductor] Collaboration Mode is ON (provider: ${settings.preferredProvider || "auto"}, ${modelHint}, sharedSession: ${settings.autoShareSession ? "ON" : "OFF"}, quotaSaver: ${settings.quotaSaverMode ? "ON" : "OFF"}). ` +
          "MANDATORY WORKFLOW: For non-trivial coding, refactoring, debugging, multi-file changes, batch scripts, or multi-document/deliverable audits and fixes, ";
      const rechecks = wasUnchanged ? "explicit re-checks" : "explicit user re-check requests";
      message =
        intro +
        "sync via codex_sync_context/sessionContext, delegate edits via codex_dispatch (worktree: true only for parallel Git edits) and read-only audits via codex_ask. " +
        "Outside Git, pass trusted target cwd and skipGitRepoCheck: true to codex_ask, codex_dispatch (worktree: false for serial edits), and codex_resume. " +
        `Before finishing or committing and for ${rechecks}, use codex_review for tracked text Git diffs (check reviewCoverage.complete) and read-only codex_ask with explicit files outside Git or for standalone, unchanged, untracked, binary or truncated deliverables even in Git. ` +
        (wasUnchanged ? "" : "Do NOT silently complete multi-file/deliverable work solo. ") +
        "If no codex_* tool ran, state why in 1 line in your reply (including Fast-Path or Codex self-repair). Never silently skip.";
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
