#!/usr/bin/env node
// @ts-check
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

const COPY_ITEMS = [
  "plugin.json",
  "mcp_config.json",
  "hooks.json",
  "LICENSE",
  "README.md",
  "docs/README.zh-CN.md",
  "assets",
  "hooks",
  "rules",
  "skills",
  "src",
  "ui",
];

function parseArgs(argv) {
  const out = { target: "", printMcpConfig: false, uninstall: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--print-mcp-config") out.printMcpConfig = true;
    else if (arg === "--uninstall") out.uninstall = true;
    else if (arg === "--target" && argv[i + 1]) {
      out.target = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--target=")) {
      out.target = arg.slice("--target=".length);
    }
  }
  return out;
}

function getDefaultPluginTarget() {
  return path.join(os.homedir(), ".gemini", "config", "plugins", "codex-conductor");
}

function copyRecursive(src, dst) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dst, entry));
    }
    return;
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const targetDir = path.resolve(opts.target || getDefaultPluginTarget());

  if (opts.printMcpConfig) {
    const serverPath = path.join(REPO_ROOT, "src", "server.js").replace(/\\/g, "/");
    const snippet = {
      mcpServers: {
        codex_conductor: {
          command: "node",
          args: [serverPath],
        },
      },
    };
    console.log(JSON.stringify(snippet, null, 2));
    return;
  }

  if (opts.uninstall) {
    if (fs.existsSync(targetDir)) {
      fs.rmSync(targetDir, { recursive: true, force: true });
      console.log(`Uninstalled codex-conductor plugin from: ${targetDir}`);
    } else {
      console.log(`Plugin directory not found (already removed): ${targetDir}`);
    }
    return;
  }

  // Overwrite in place so Windows processes holding targetDir as cwd do not fail with EPERM.
  fs.mkdirSync(targetDir, { recursive: true });

  for (const item of COPY_ITEMS) {
    const src = path.join(REPO_ROOT, item);
    if (fs.existsSync(src)) {
      copyRecursive(src, path.join(targetDir, item));
    }
  }

  console.log(`Installed codex-conductor Antigravity plugin to: ${targetDir}`);
  console.log("");
  console.log("Next steps:");
  console.log("  1. Ensure OpenAI Codex CLI is authenticated (custom model_provider / CC Switch, OPENAI_API_KEY, or `codex login`).");
  console.log("  2. Antigravity auto-discovers plugins under ~/.gemini/config/plugins/ without editing config.json.");
  console.log("  3. Ask Antigravity: \"Run codex_doctor and open the Codex Conductor console.\"");
}

main();
