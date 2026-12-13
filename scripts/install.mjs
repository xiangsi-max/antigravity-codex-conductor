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
  "package.json",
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

function getExpectedPluginName(repoRoot = REPO_ROOT) {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, "plugin.json"), "utf8"));
    if (manifest && typeof manifest.name === "string" && manifest.name.trim()) {
      return manifest.name.trim();
    }
  } catch {
    // Fallback below
  }
  return "codex-conductor";
}

function normalizePathForCompare(p) {
  const resolved = path.resolve(p);
  const parsedRoot = path.parse(resolved).root;
  const trimmed =
    resolved.length > parsedRoot.length ? resolved.replace(/[\\/]+$/, "") : resolved;
  return process.platform === "win32" ? trimmed.toLowerCase() : trimmed;
}

function isSameOrAncestorPath(candidate, protectedPath) {
  const normCand = normalizePathForCompare(candidate);
  const normProt = normalizePathForCompare(protectedPath);
  if (normCand === normProt) return true;
  const rel = path.relative(normCand, normProt);
  return Boolean(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function safeRealpath(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

function isDirectEntrypoint(moduleFile) {
  if (!process.argv[1]) return false;
  return normalizePathForCompare(safeRealpath(process.argv[1])) === normalizePathForCompare(safeRealpath(moduleFile));
}

/**
 * Validate that `--uninstall --target <dir>` points to an installed copy of this plugin
 * and never to a filesystem root, home directory, repository root, any ancestor containing
 * them, or an unrelated folder.
 * @param {string} targetDir
 * @param {{ repoRoot?: string, homeDir?: string, expectedPluginName?: string }} [opts]
 * @returns {{ ok: true, exists: boolean } | { ok: false, reason: string }}
 */
export function validateUninstallTarget(targetDir, opts = {}) {
  const repoRoot = path.resolve(opts.repoRoot || REPO_ROOT);
  const homeDir = path.resolve(opts.homeDir || os.homedir());
  const expectedName = opts.expectedPluginName || getExpectedPluginName(repoRoot);

  const resolvedTarget = path.resolve(targetDir);
  const candidates = [resolvedTarget];
  const targetExists = fs.existsSync(resolvedTarget);
  if (targetExists) {
    let realTarget;
    try {
      realTarget = fs.realpathSync(resolvedTarget);
    } catch (err) {
      return {
        ok: false,
        reason: `Refusing to uninstall: cannot canonicalize target (${targetDir}): ${err && /** @type {any} */ (err).message ? /** @type {any} */ (err).message : err}`,
      };
    }
    if (realTarget !== resolvedTarget) candidates.push(realTarget);
  }

  const protectedRoots = [
    { label: "the user home directory", paths: [homeDir, safeRealpath(homeDir)] },
    { label: "the repository root directory", paths: [repoRoot, safeRealpath(repoRoot)] },
  ];

  for (const cand of candidates) {
    const normCand = normalizePathForCompare(cand);
    const fsRoot = path.parse(cand).root;
    if (normCand === normalizePathForCompare(fsRoot)) {
      return { ok: false, reason: `Refusing to uninstall: target (${targetDir}) is a filesystem root directory.` };
    }
    for (const guard of protectedRoots) {
      if (guard.paths.some((p) => isSameOrAncestorPath(cand, p))) {
        return {
          ok: false,
          reason: `Refusing to uninstall: target (${targetDir}) is or contains ${guard.label}.`,
        };
      }
    }
  }

  if (!targetExists) {
    return { ok: true, exists: false };
  }

  const manifestPath = path.join(resolvedTarget, "plugin.json");
  if (!fs.existsSync(manifestPath)) {
    return {
      ok: false,
      reason: `Refusing to uninstall: '${manifestPath}' not found. Target does not appear to be an installed ${expectedName} plugin directory.`,
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (err) {
    return {
      ok: false,
      reason: `Refusing to uninstall: failed to parse '${manifestPath}' (${err && /** @type {any} */ (err).message ? /** @type {any} */ (err).message : err}).`,
    };
  }

  if (!parsed || parsed.name !== expectedName) {
    return {
      ok: false,
      reason: `Refusing to uninstall: '${manifestPath}' has name "${String(parsed && parsed.name)}", expected "${expectedName}".`,
    };
  }

  return { ok: true, exists: true };
}

export function parseArgs(argv) {
  const out = { target: "", printMcpConfig: false, uninstall: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--print-mcp-config") out.printMcpConfig = true;
    else if (arg === "--uninstall") out.uninstall = true;
    else if (arg === "--target") {
      const next = argv[i + 1];
      if (!next || !next.trim() || next.startsWith("-")) {
        throw new Error("Missing or invalid value for --target <path>.");
      }
      out.target = next;
      i += 1;
    } else if (arg.startsWith("--target=")) {
      const val = arg.slice("--target=".length);
      if (!val.trim()) {
        throw new Error("Missing or empty value for --target=<path>.");
      }
      out.target = val;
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
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err && /** @type {any} */ (err).message ? /** @type {any} */ (err).message : String(err));
    process.exit(1);
  }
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
    const check = validateUninstallTarget(targetDir);
    if (!check.ok) {
      console.error(check.reason);
      process.exit(1);
    }
    if (check.exists) {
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

if (isDirectEntrypoint(__filename)) {
  main();
}
