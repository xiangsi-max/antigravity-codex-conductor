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
 * Read `{ collaborationEnabled, preferredProvider }` safely (defaulting OFF).
 * @param {string} statePath
 * @returns {{ collaborationEnabled: boolean, preferredProvider: string | null }}
 */
function readConductorSettings(statePath) {
  try {
    if (!statePath || !fs.existsSync(statePath)) {
      return { collaborationEnabled: false, preferredProvider: null };
    }
    const parsed = JSON.parse(fs.readFileSync(statePath, "utf8"));
    const s = parsed && typeof parsed === "object" ? parsed.settings : null;
    return {
      collaborationEnabled: Boolean(s && s.collaborationEnabled),
      preferredProvider:
        s && typeof s.preferredProvider === "string" && s.preferredProvider.trim()
          ? s.preferredProvider.trim()
          : null,
    };
  } catch {
    return { collaborationEnabled: false, preferredProvider: null };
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
      ? `on:${settings.preferredProvider || "auto"}`
      : "off";

    const artifactDir =
      typeof payload.artifactDirectoryPath === "string" ? payload.artifactDirectoryPath.trim() : "";
    const convId =
      typeof payload.conversationId === "string" ? payload.conversationId.trim() : "";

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

      if (markers[convId] === signature) {
        return {};
      }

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

    const message = settings.collaborationEnabled
      ? `[Codex Conductor] Collaboration Mode is ON (provider: ${settings.preferredProvider || "auto"}). Default to Antigravity × OpenAI Codex collaboration for non-trivial coding, refactoring, debugging, and code review: Antigravity leads planning/verification while delegating scoped coding or cross-model review to Codex.`
      : "[Codex Conductor] Collaboration Mode is OFF (Antigravity Solo Mode). Work solo as Antigravity only; do NOT call Codex dispatch/review tools unless the user turns Collaboration Mode ON.";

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
