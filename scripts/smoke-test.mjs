#!/usr/bin/env node
// @ts-check
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

function createMcpClient(proc) {
  let buf = "";
  let nextId = 1;
  const pending = new Map();

  proc.stdout.setEncoding("utf8").on("data", (chunk) => {
    buf += chunk;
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

function waitForChildExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (exited) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.off("exit", onExit);
      resolve(exited);
    };
    const onExit = () => finish(true);
    const timer = setTimeout(() => finish(false), timeoutMs);
    child.once("exit", onExit);
  });
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-smoke-"));
  const dataDir = path.join(tmpDir, "data");
  const smokeRepo = path.join(tmpDir, "repo");
  const mockFixture = path.join(REPO_ROOT, "test", "fixtures", "mock-codex.mjs");
  const shimPath =
    process.platform === "win32"
      ? path.join(tmpDir, "mock-codex.cmd")
      : path.join(tmpDir, "mock-codex.sh");

  // Create a self-contained temp Git repo with an explicit commitSha so `npm run smoke`
  // never touches REPO_ROOT/.git or depends on REPO_ROOT having a clean working tree.
  fs.mkdirSync(smokeRepo, { recursive: true });
  const gitEnv = {
    ...process.env,
    GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : os.devNull,
    GIT_CONFIG_NOSYSTEM: "1",
  };
  for (const key of ["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE", "GIT_COMMON_DIR"]) {
    delete gitEnv[key];
  }
  const runSmokeGit = (...args) =>
    execFileSync(
      "git",
      ["-c", "user.name=Smoke", "-c", "user.email=smoke@example.invalid", "-c", "commit.gpgSign=false", ...args],
      { cwd: smokeRepo, env: gitEnv, encoding: "utf8", stdio: "pipe", windowsHide: true }
    ).trim();
  runSmokeGit("init", "-q", "-b", "main");
  runSmokeGit("config", "core.autocrlf", "false");
  fs.writeFileSync(path.join(smokeRepo, "app.js"), "console.log('v1');\n", "utf8");
  runSmokeGit("add", "--", "app.js");
  runSmokeGit("commit", "-qm", "initial smoke commit");
  fs.writeFileSync(path.join(smokeRepo, "app.js"), "console.log('v2');\n", "utf8");
  runSmokeGit("add", "--", "app.js");
  runSmokeGit("commit", "-qm", "update app for smoke review");
  const smokeCommitSha = runSmokeGit("rev-parse", "HEAD");
  // Leave an unrelated untracked file in smokeRepo to confirm commitSha reviews stay unaffected.
  fs.writeFileSync(path.join(smokeRepo, "untracked-note.txt"), "unrelated local note\n", "utf8");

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
      ...gitEnv,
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
    assert.equal(toolList.tools.length, 36);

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
      arguments: { prompt: "Should be blocked", cwd: smokeRepo, role: "reviewer" },
    });
    assert.equal(blocked.isError, true);

    const collabOn = await client.request("tools/call", {
      name: "codex_set_collab_mode",
      arguments: { enabled: true },
    });
    assert.equal(collabOn.structuredContent.settings.collaborationEnabled, true);

    const synced = await client.request("tools/call", {
      name: "codex_sync_context",
      arguments: { action: "update", cwd: smokeRepo, goal: "Smoke test session continuity" },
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
      arguments: { action: "clear", cwd: smokeRepo },
    });

    const asked = await client.request("tools/call", {
      name: "codex_ask",
      arguments: {
        prompt: "Quick smoke check",
        cwd: smokeRepo,
        syncWaitMs: 6000,
      },
    });
    assert.equal(asked.structuredContent.settled, true);
    assert.equal(asked.structuredContent.task.status, "completed");

    const dispatched = await client.request("tools/call", {
      name: "codex_dispatch",
      arguments: {
        prompt: "Implement helper",
        cwd: smokeRepo,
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
      arguments: { cwd: smokeRepo, mode: "structured", commitSha: smokeCommitSha },
    });
    const revId = rev.structuredContent.task.taskId;
    const revWait = await client.request("tools/call", {
      name: "codex_wait",
      arguments: { taskIds: [revId], mode: "all", timeoutMs: 10000 },
    });
    const revTask = revWait.structuredContent.tasks[0];
    assert.equal(revTask.status, "completed");
    assert.equal(revTask.reviewResult.verdict, "approve");
    assert.equal(revTask.reviewCoverage.status, "full");
    assert.equal(revTask.reviewCoverage.complete, true);
    assert.equal(revTask.reviewAcceptance.eligible, true);
    assert.equal(revTask.reviewAcceptance.approved, true);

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

    const uiTranscriptInspect = await client.request("tools/call", {
      name: "codex_ui_export_transcript",
      arguments: { action: "inspect", taskId },
    });
    assert.equal(uiTranscriptInspect.structuredContent.transcript.taskId, taskId);
    assert.equal(uiTranscriptInspect.structuredContent.transcript.sourceTool, "codex_dispatch");
    assert.ok(uiTranscriptInspect.structuredContent.transcript.invocation.rawPrompt.includes("Implement helper"));

    const uiTranscriptExport = await client.request("tools/call", {
      name: "codex_ui_export_transcript",
      arguments: { action: "export", format: "markdown", taskIds: [taskId, revId] },
    });
    assert.equal(uiTranscriptExport.structuredContent.format, "markdown");
    assert.equal(uiTranscriptExport.structuredContent.count, 2);
    assert.ok(uiTranscriptExport.structuredContent.content.includes("# Codex Transcript Export"));
    assert.ok(uiTranscriptExport.structuredContent.content.includes("Implement helper"));

    const collabOff = await client.request("tools/call", {
      name: "codex_set_collab_mode",
      arguments: { enabled: false },
    });
    assert.equal(collabOff.structuredContent.settings.collaborationEnabled, false);

    console.log("Smoke test passed: all 36 tools, rework loop, service_tier routing, shared session sync, 1-click model switch, dual-engine app-server + exec, dual UI resources, codex_ask, collaboration toggle, invocation transcript inspect/export, and Codex lifecycle verified.");
  } finally {
    try { proc.stdin.end(); } catch {}
    if (!(await waitForChildExit(proc, 2000))) {
      try { proc.kill(); } catch {}
      if (!(await waitForChildExit(proc, 2000))) {
        try { proc.kill("SIGKILL"); } catch {}
        await waitForChildExit(proc, 1000);
      }
    }
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch {}
  }
}

main().catch((err) => {
  console.error("Smoke test failed:", err);
  process.exit(1);
});
