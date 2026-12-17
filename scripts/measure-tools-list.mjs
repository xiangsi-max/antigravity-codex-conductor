#!/usr/bin/env node
// @ts-check
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const out = {
    check: false,
    serverPath: path.join(REPO_ROOT, "src", "server.js"),
    baselinePath: path.join(REPO_ROOT, "docs", "bench", "v0.8.0.json"),
  };
  for (const arg of argv) {
    if (arg === "--check") out.check = true;
    else if (arg.startsWith("--server=")) out.serverPath = path.resolve(arg.slice("--server=".length));
    else if (arg.startsWith("--baseline=")) out.baselinePath = path.resolve(arg.slice("--baseline=".length));
  }
  return out;
}

function isAppOnlyTool(tool) {
  const v = tool && tool._meta && tool._meta.ui && tool._meta.ui.visibility;
  return Array.isArray(v) && v.length === 1 && v[0] === "app";
}

async function queryToolsList(serverPath, { withUiExtension = false, exposeAll = false } = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-measure-tools-"));
  const env = { ...process.env, CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK: "1" };
  delete env.CODEX_CONDUCTOR_EXPOSE_ALL_TOOLS;
  if (exposeAll) env.CODEX_CONDUCTOR_EXPOSE_ALL_TOOLS = "1";

  const proc = spawn(process.execPath, [serverPath, `--data-dir=${tmpDir}`], {
    stdio: ["pipe", "pipe", "pipe"],
    env,
    windowsHide: true,
  });

  let stdoutBuf = "";
  let nextId = 1;
  /** @type {Map<number, { resolve: (v: any) => void, reject: (e: Error) => void, timer: NodeJS.Timeout }>} */
  const pending = new Map();

  proc.stdout.setEncoding("utf8").on("data", (chunk) => {
    stdoutBuf += chunk;
    let nl;
    while ((nl = stdoutBuf.indexOf("\n")) >= 0) {
      const line = stdoutBuf.slice(0, nl).trim();
      stdoutBuf = stdoutBuf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const entry = pending.get(msg.id);
        pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) entry.reject(new Error(msg.error.message || "RPC error"));
        else entry.resolve(msg.result);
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
      pending.set(id, { resolve, reject, timer });
      proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  try {
    const capabilities = withUiExtension
      ? { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } }
      : {};
    await request("initialize", {
      protocolVersion: "2025-11-25",
      capabilities,
      clientInfo: { name: "measure-tools-list", version: "1.0.0" },
    });
    const result = await request("tools/list", {});
    const tools = Array.isArray(result?.tools) ? result.tools : [];
    const bytes = Buffer.byteLength(JSON.stringify(result), "utf8");
    const coreTools = tools.filter((t) => !isAppOnlyTool(t));
    const appTools = tools.filter((t) => isAppOnlyTool(t));
    return {
      toolCount: tools.length,
      bytes,
      coreCount: coreTools.length,
      appCount: appTools.length,
      coreBytes: Buffer.byteLength(JSON.stringify({ tools: coreTools }), "utf8"),
      appBytes: Buffer.byteLength(JSON.stringify({ tools: appTools }), "utf8"),
    };
  } finally {
    try { proc.stdin.end(); } catch {}
    await new Promise((resolve) => {
      const killTimer = setTimeout(() => {
        try { proc.kill(); } catch {}
        resolve();
      }, 1500);
      proc.once("exit", () => {
        clearTimeout(killTimer);
        resolve();
      });
    });
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); } catch {}
  }
}

export async function measureToolsList(serverPath = path.join(REPO_ROOT, "src", "server.js")) {
  const nonUi = await queryToolsList(serverPath, { withUiExtension: false, exposeAll: false });
  const ui = await queryToolsList(serverPath, { withUiExtension: true, exposeAll: false });
  const exposeAll = await queryToolsList(serverPath, { withUiExtension: false, exposeAll: true });
  return {
    nodeVersion: process.version,
    platform: process.platform,
    nonUi,
    ui,
    exposeAll,
    groups: {
      coreToolCount: ui.coreCount,
      coreBytes: ui.coreBytes,
      appToolCount: ui.appCount,
      appBytes: ui.appBytes,
    },
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const metrics = await measureToolsList(opts.serverPath);

  if (opts.check) {
    let nonUiMaxBytes = 52000;
    if (fs.existsSync(opts.baselinePath)) {
      const baseline = JSON.parse(fs.readFileSync(opts.baselinePath, "utf8"));
      if (typeof baseline?.thresholds?.nonUiMaxBytes === "number") {
        nonUiMaxBytes = baseline.thresholds.nonUiMaxBytes;
      }
    }
    const failures = [];
    if (metrics.nonUi.bytes > nonUiMaxBytes) {
      failures.push(`non-UI tools/list bytes ${metrics.nonUi.bytes} > ceiling ${nonUiMaxBytes}`);
    }
    if (metrics.ui.toolCount !== 36) {
      failures.push(`UI toolCount ${metrics.ui.toolCount} !== 36`);
    }
    if (metrics.nonUi.toolCount !== 19) {
      failures.push(`non-UI toolCount ${metrics.nonUi.toolCount} !== 19`);
    }
    if (metrics.exposeAll.toolCount !== 36) {
      failures.push(`exposeAll toolCount ${metrics.exposeAll.toolCount} !== 36`);
    }
    if (failures.length > 0) {
      console.error("measure-tools-list --check FAILED:\n- " + failures.join("\n- "));
      console.error(JSON.stringify(metrics, null, 2));
      process.exit(1);
    }
    console.log(
      `measure-tools-list --check PASS: non-UI ${metrics.nonUi.bytes} bytes (${metrics.nonUi.toolCount} tools, ceiling ${nonUiMaxBytes}), UI ${metrics.ui.bytes} bytes (${metrics.ui.toolCount} tools), exposeAll ${metrics.exposeAll.toolCount} tools.`
    );
    return;
  }

  console.log(JSON.stringify(metrics, null, 2));
}

function isDirectEntrypoint(moduleFile) {
  if (!process.argv[1]) return false;
  const norm = (p) => {
    let real;
    try { real = fs.realpathSync(p); } catch { real = path.resolve(p); }
    return process.platform === "win32" ? real.toLowerCase() : real;
  };
  return norm(process.argv[1]) === norm(moduleFile);
}

if (isDirectEntrypoint(__filename)) {
  main().catch((err) => {
    console.error("measure-tools-list failed:", err);
    process.exit(1);
  });
}
