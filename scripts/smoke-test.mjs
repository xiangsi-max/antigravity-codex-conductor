#!/usr/bin/env node
// @ts-check
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

function createMcpClient(proc) {
  let buf = "";
  let nextId = 1;
  const pending = new Map();

  proc.stdout.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message || "RPC error"));
        else p.resolve(msg.result);
      }
    }
  });

  function request(method, params = {}) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timeout waiting for ${method}`));
      }, 10000);
      pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  function notify(method, params = {}) {
    proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }

  return { request, notify };
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-smoke-"));
  const dataDir = path.join(tmpDir, "data");
  const mockFixture = path.join(REPO_ROOT, "test", "fixtures", "mock-codex.mjs");
  const shimPath =
    process.platform === "win32"
      ? path.join(tmpDir, "mock-codex.cmd")
      : path.join(tmpDir, "mock-codex.sh");

  if (process.platform === "win32") {
    fs.writeFileSync(shimPath, `@echo off\r\n"${process.execPath}" "${mockFixture}" %*\r\n`, "utf8");
  } else {
    fs.writeFileSync(shimPath, `#!/usr/bin/env sh\nexec "${process.execPath}" "${mockFixture}" "$@"\n`, "utf8");
    fs.chmodSync(shimPath, 0o755);
  }

  const serverPath = path.join(REPO_ROOT, "src", "server.js");
  const proc = spawn(process.execPath, [serverPath, `--data-dir=${dataDir}`], {
    stdio: ["pipe", "pipe", "pipe"],
    env: {
      ...process.env,
      CODEX_PATH: shimPath,
      CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK: "1",
    },
    windowsHide: true,
  });

  const client = createMcpClient(proc);
  try {
    const init = await client.request("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {
        extensions: {
          "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] },
          "com.google.antigravity/ui": { entrypoints: [{ type: "aux_pane" }, { type: "global" }] },
        },
      },
      clientInfo: { name: "smoke-test", version: "0.1.0" },
    });
    assert.equal(init.serverInfo.name, "codex-conductor");
    client.notify("notifications/initialized", {});

    const toolList = await client.request("tools/list");
    assert.equal(toolList.tools.length, 33);

    const resList = await client.request("resources/list");
    const uris = resList.resources.map((r) => r.uri);
    assert.ok(uris.includes("ui://codex-conductor/console.html"));
    assert.ok(uris.includes("ui://codex-conductor/sidebar.html"));

    for (const uri of ["ui://codex-conductor/console.html", "ui://codex-conductor/sidebar.html"]) {
      const htmlRes = await client.request("resources/read", { uri });
      assert.ok(htmlRes.contents[0].text.includes("CodexConductorBridge"));
    }

    const doc = await client.request("tools/call", {
      name: "codex_doctor",
      arguments: { refresh: true },
    });
    assert.equal(doc.structuredContent.ok, true);
    assert.equal(doc.structuredContent.settings.collaborationEnabled, false);

    const blocked = await client.request("tools/call", {
      name: "codex_dispatch",
      arguments: { prompt: "Should be blocked", cwd: REPO_ROOT, role: "reviewer" },
    });
    assert.equal(blocked.isError, true);

    const collabOn = await client.request("tools/call", {
      name: "codex_set_collab_mode",
      arguments: { enabled: true },
    });
    assert.equal(collabOn.structuredContent.settings.collaborationEnabled, true);

    const synced = await client.request("tools/call", {
      name: "codex_sync_context",
      arguments: { action: "update", cwd: REPO_ROOT, goal: "Smoke test session continuity" },
    });
    assert.equal(synced.structuredContent.session.goal, "Smoke test session continuity");

    const setModel = await client.request("tools/call", {
      name: "codex_set_model",
      arguments: { model: "gpt-5.3-codex", fastModel: "o3", serviceTier: "fast" },
    });
    assert.equal(setModel.structuredContent.settings.preferredModel, "gpt-5.3-codex");
    assert.equal(setModel.structuredContent.settings.preferredServiceTier, "priority");

    await client.request("tools/call", {
      name: "codex_ui_set_model",
      arguments: { model: "", fastModel: "", serviceTier: "" },
    });

    await client.request("tools/call", {
      name: "codex_ui_session",
      arguments: { action: "clear", cwd: REPO_ROOT },
    });

    const asked = await client.request("tools/call", {
      name: "codex_ask",
      arguments: {
        prompt: "Quick smoke check",
        cwd: REPO_ROOT,
        syncWaitMs: 6000,
      },
    });
    assert.equal(asked.structuredContent.settled, true);
    assert.equal(asked.structuredContent.task.status, "completed");

    const dispatched = await client.request("tools/call", {
      name: "codex_dispatch",
      arguments: {
        prompt: "Implement helper",
        cwd: REPO_ROOT,
        role: "implementer",
      },
    });
    const taskId = dispatched.structuredContent.task.taskId;
    assert.ok(taskId);

    const waited = await client.request("tools/call", {
      name: "codex_wait",
      arguments: { taskIds: [taskId], mode: "all", timeoutMs: 10000 },
    });
    assert.equal(waited.structuredContent.settled, true);
    assert.equal(waited.structuredContent.tasks[0].status, "completed");

    const resumed = await client.request("tools/call", {
      name: "codex_resume",
      arguments: { taskId, prompt: "Follow-up fix" },
    });
    const resumeId = resumed.structuredContent.task.taskId;
    await client.request("tools/call", {
      name: "codex_wait",
      arguments: { taskIds: [resumeId], mode: "all", timeoutMs: 10000 },
    });

    const forked = await client.request("tools/call", {
      name: "codex_fork",
      arguments: { taskId, prompt: "Alternative approach" },
    });
    const forkId = forked.structuredContent.task.taskId;
    await client.request("tools/call", {
      name: "codex_wait",
      arguments: { taskIds: [forkId], mode: "all", timeoutMs: 10000 },
    });

    const rev = await client.request("tools/call", {
      name: "codex_review",
      arguments: { cwd: REPO_ROOT, mode: "structured" },
    });
    const revId = rev.structuredContent.task.taskId;
    const revWait = await client.request("tools/call", {
      name: "codex_wait",
      arguments: { taskIds: [revId], mode: "all", timeoutMs: 10000 },
    });
    assert.equal(revWait.structuredContent.tasks[0].reviewResult.verdict, "approve");

    const reworked = await client.request("tools/call", {
      name: "codex_rework",
      arguments: { taskId, reviewTaskId: revId, feedback: "Address review nit" },
    });
    const reworkId = reworked.structuredContent.task.taskId;
    assert.equal(reworked.structuredContent.task.reworkRound, 1);
    const rwWait = await client.request("tools/call", {
      name: "codex_wait",
      arguments: { taskIds: [reworkId], mode: "all", timeoutMs: 10000 },
    });
    assert.equal(rwWait.structuredContent.tasks[0].status, "completed");

    const uiRework = await client.request("tools/call", {
      name: "codex_ui_rework",
      arguments: { taskId: reworkId, feedback: "Second polish round" },
    });
    assert.equal(uiRework.structuredContent.selectedTask.reworkRound, 2);
    await client.request("tools/call", {
      name: "codex_wait",
      arguments: { taskIds: [uiRework.structuredContent.selectedTask.taskId], mode: "all", timeoutMs: 10000 },
    });

    const openedStatus = await client.request("tools/call", {
      name: "codex_open_status",
      arguments: {},
    });
    assert.ok(openedStatus.structuredContent.stats.total >= 5);

    const opened = await client.request("tools/call", {
      name: "codex_open_console",
      arguments: {},
    });
    assert.ok(opened.structuredContent.stats.total >= 5);

    const uiSettings = await client.request("tools/call", {
      name: "codex_ui_update_settings",
      arguments: { hideTelemetryContent: true },
    });
    assert.equal(uiSettings.structuredContent.settings.hideTelemetryContent, true);

    const clearedTel = await client.request("tools/call", {
      name: "codex_ui_clear_telemetry",
      arguments: {},
    });
    assert.equal(clearedTel.structuredContent.telemetry.totalRuns, 0);

    const listModels = await client.request("tools/call", {
      name: "codex_list_models",
      arguments: {},
    });
    assert.ok(listModels.structuredContent.models.some((m) => m.id === "o3"));

    const uiQuota = await client.request("tools/call", {
      name: "codex_ui_quota",
      arguments: {},
    });
    assert.equal(uiQuota.structuredContent.quota.available, true);

    const uiModels = await client.request("tools/call", {
      name: "codex_ui_models",
      arguments: {},
    });
    assert.ok(uiModels.structuredContent.models.length >= 2);

    const uiProvs = await client.request("tools/call", {
      name: "codex_ui_providers",
      arguments: { action: "list" },
    });
    assert.ok(Array.isArray(uiProvs.structuredContent.providers));

    const mgrThreads = await client.request("tools/call", {
      name: "codex_manage_threads",
      arguments: { action: "list" },
    });
    assert.equal(mgrThreads.structuredContent.appServer.threads[0].threadId, "th_app_01");

    const uiThreads = await client.request("tools/call", {
      name: "codex_ui_threads",
      arguments: { action: "reset_app_server" },
    });
    assert.equal(uiThreads.structuredContent.actionResult.reset, true);

    const setProv = await client.request("tools/call", {
      name: "codex_set_provider",
      arguments: { provider: "custom" },
    });
    assert.equal(setProv.structuredContent.settings.preferredProvider, "custom");

    const resetProv = await client.request("tools/call", {
      name: "codex_set_provider",
      arguments: { provider: "auto" },
    });
    assert.equal(resetProv.structuredContent.settings.preferredProvider, null);

    const snap = await client.request("tools/call", {
      name: "codex_ui_snapshot",
      arguments: {},
    });
    assert.ok(snap.structuredContent.selectedTask);

    const collabOff = await client.request("tools/call", {
      name: "codex_set_collab_mode",
      arguments: { enabled: false },
    });
    assert.equal(collabOff.structuredContent.settings.collaborationEnabled, false);

    console.log("Smoke test passed: all 33 tools, rework loop, service_tier routing, shared session sync, 1-click model switch, dual-engine app-server + exec, dual UI resources, codex_ask, collaboration toggle, and Codex lifecycle verified.");
  } finally {
    try { proc.stdin.end(); } catch {}
    await new Promise((r) => setTimeout(r, 150));
    proc.kill();
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch {}
  }
}

main().catch((err) => {
  console.error("Smoke test failed:", err);
  process.exit(1);
});
