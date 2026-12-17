// @ts-check
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { atomicWriteFileSync, withFileLockSync, withFileLockAsync } = require("./file-lock");

const MANAGED_BLOCK_START = "# >>> codex-conductor-managed-dsh-mcp (managed by Codex Conductor; do not edit) >>>";
const MANAGED_BLOCK_END = "# <<< codex-conductor-managed-dsh-mcp <<<";
const DSH_MCP_CLIENT_PKG = "@deepseek-ai/dsh-mcp-client";
const DSH_MCP_ENTRY_ID = "mcp-codex-conductor";
const DSH_MCP_SERVER_NAME = "codex_conductor";

const SAFE_PROFILE_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const SAFE_ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const SAFE_VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z._+-]{0,63}$/;
const CMD_QUOTED_UNSAFE_RE = /[%"!\r\n]/;
const CMD_ARG_UNSAFE_RE = /[&|<>^%!;\r\n"]/;
const ANSI_ESCAPE_RE = /\x1b\[[0-9;]*[A-Za-z]/g;

const PREFERRED_PROFILE_ORDER = ["desktop", "tui", "web", "acp"];
const MAX_PROFILES_PER_CALL = 16;
const MAX_ENV_KEYS = 10;
const DEFAULT_INSTALL_TOTAL_TIMEOUT_MS = 540000;
const DEFAULT_UNINSTALL_TOTAL_TIMEOUT_MS = 60000;

/**
 * Safe `lstatSync` returning `null` only on `ENOENT` (detects dangling symlinks unlike `existsSync`).
 * @param {string} targetPath
 * @returns {fs.Stats | null}
 */
function lstatOrNull(targetPath) {
  try {
    return fs.lstatSync(targetPath);
  } catch (err) {
    if (err && /** @type {any} */ (err).code === "ENOENT") return null;
    throw err;
  }
}

/**
 * Strip ANSI color/control sequences from CLI output.
 * @param {string} text
 * @returns {string}
 */
function stripAnsi(text) {
  return String(text || "").replace(ANSI_ESCAPE_RE, "");
}

/**
 * Check whether a profile name refers to the Electron-managed desktop profile.
 * Case-insensitive on Windows/macOS filesystems.
 * @param {string} name
 * @param {NodeJS.Platform} [platform]
 * @returns {boolean}
 */
function isDesktopProfileName(name, platform = process.platform) {
  const s = String(name || "").trim();
  if (platform === "win32" || platform === "darwin") {
    return s.toLowerCase() === "desktop";
  }
  return s === "desktop";
}

/**
 * Validate a DSH profile name (no path traversal, slashes, or leading dash).
 * @param {any} name
 * @returns {boolean}
 */
function isValidProfileName(name) {
  if (typeof name !== "string") return false;
  const trimmed = name.trim();
  if (!trimmed || trimmed === "." || trimmed === "..") return false;
  if (trimmed.includes("..")) return false;
  return SAFE_PROFILE_RE.test(trimmed);
}

/**
 * Validate and deduplicate an array of environment variable names to forward into DSH.
 * @param {any} envKeys
 * @returns {string[]}
 */
function normalizeEnvKeys(envKeys) {
  if (envKeys === undefined || envKeys === null) return [];
  if (!Array.isArray(envKeys)) {
    throw new Error("Invalid 'envKeys': expected an array of environment variable names.");
  }
  /** @type {string[]} */
  const out = [];
  const seen = new Set();
  for (const raw of envKeys) {
    if (typeof raw !== "string") {
      throw new Error("Invalid 'envKeys': every entry must be a string.");
    }
    const key = raw.trim();
    if (!key) continue;
    if (!SAFE_ENV_KEY_RE.test(key)) {
      throw new Error(
        `Invalid environment variable name "${key}": only letters, digits, and underscores are allowed (must not start with a digit).`
      );
    }
    if (!seen.has(key)) {
      seen.add(key);
      out.push(key);
      if (out.length > MAX_ENV_KEYS) {
        throw new Error(`Too many forwarded environment variables (maximum ${MAX_ENV_KEYS}).`);
      }
    }
  }
  return out;
}

/**
 * Validate and deduplicate requested profile names (case-insensitively on win32/darwin).
 * @param {any} profiles
 * @param {NodeJS.Platform} [platform]
 * @returns {string[]}
 */
function normalizeProfileList(profiles, platform = process.platform) {
  if (!Array.isArray(profiles) || profiles.length === 0) {
    throw new Error("At least one DSH profile name must be specified in 'profiles'.");
  }
  const caseInsensitive = platform === "win32" || platform === "darwin";
  /** @type {string[]} */
  const out = [];
  const seen = new Set();
  for (const raw of profiles) {
    if (typeof raw !== "string" || !isValidProfileName(raw)) {
      throw new Error(
        `Invalid DSH profile name "${String(raw)}": must match ${SAFE_PROFILE_RE.source} without '..'.`
      );
    }
    const name = raw.trim();
    const dedupKey = caseInsensitive ? name.toLowerCase() : name;
    if (!seen.has(dedupKey)) {
      seen.add(dedupKey);
      out.push(name);
      if (out.length > MAX_PROFILES_PER_CALL) {
        throw new Error(`Too many DSH profiles in a single request (maximum ${MAX_PROFILES_PER_CALL}).`);
      }
    }
  }
  return out;
}

/**
 * Detect whether a script path points inside a transient npm/npx cache directory.
 * @param {string} filePath
 * @returns {boolean}
 */
function isTransientNpxPath(filePath) {
  if (!filePath || typeof filePath !== "string") return true;
  const norm = filePath.replace(/\\/g, "/").toLowerCase();
  return norm.includes("/_npx/") || norm.includes("/npm-cache/_npx");
}

/**
 * Normalize a filesystem path for cross-platform equality comparison.
 * @param {string} p
 * @param {NodeJS.Platform} [platform]
 * @returns {string}
 */
function normalizePathForCompare(p, platform = process.platform) {
  if (!p || typeof p !== "string") return "";
  const resolved = path.resolve(p);
  const parsedRoot = path.parse(resolved).root;
  const trimmed =
    resolved.length > parsedRoot.length ? resolved.replace(/[\\/]+$/, "") : resolved;
  return platform === "win32" ? trimmed.toLowerCase() : trimmed;
}

/**
 * Resolve the DSH home directory (`$DSH_HOME` or `~/.dsh`).
 * @param {{ env?: Record<string, string | undefined>, homeDir?: string }} [opts]
 * @returns {string}
 */
function resolveDshHome(opts = {}) {
  const env = opts.env || process.env;
  const homeDir = opts.homeDir || os.homedir();
  const override = typeof env.DSH_HOME === "string" ? env.DSH_HOME.trim() : "";
  return override ? path.resolve(override) : path.join(path.resolve(homeDir), ".dsh");
}

/**
 * Resolve a cross-process transaction lockfile path for a DSH home directory without
 * creating directories inside `$DSH_HOME` prematurely.
 * @param {string} dshHome
 * @param {NodeJS.Platform} [platform]
 * @returns {string}
 */
function resolveDshTransactionLockPath(dshHome, platform = process.platform) {
  const norm = normalizePathForCompare(dshHome, platform);
  const digest = crypto.createHash("sha256").update(norm).digest("hex").slice(0, 24);
  return path.join(os.tmpdir(), "codex-conductor-locks", `dsh-setup-${digest}.lock`);
}

/**
 * Resolve the local `dsh` CLI executable via `DSH_CLI_PATH` or `PATH`.
 * @param {{ env?: Record<string, string | undefined>, platform?: NodeJS.Platform }} [opts]
 * @returns {{ ok: boolean, executable: string | null, source: string, isCmdShim: boolean, reason?: string }}
 */
function resolveDshBinary(opts = {}) {
  const env = opts.env || process.env;
  const platform = opts.platform || process.platform;

  const override = typeof env.DSH_CLI_PATH === "string" ? env.DSH_CLI_PATH.trim() : "";
  if (override) {
    const resolved = path.resolve(override);
    try {
      const st = fs.statSync(resolved);
      if (st.isFile()) {
        return {
          ok: true,
          executable: resolved,
          source: "DSH_CLI_PATH",
          isCmdShim: platform === "win32" && /\.(cmd|bat)$/i.test(resolved),
        };
      }
    } catch {
      // Fall through to error return
    }
    return {
      ok: false,
      executable: null,
      source: "DSH_CLI_PATH",
      isCmdShim: false,
      reason: `DSH_CLI_PATH points to a missing file: ${resolved}`,
    };
  }

  const pathVar = env.PATH || env.Path || env.path || "";
  const dirs = String(pathVar)
    .split(path.delimiter)
    .map((s) => s.trim().replace(/^"(.*)"$/, "$1"))
    .filter(Boolean);
  const candidates = platform === "win32" ? ["dsh.exe", "dsh.cmd", "dsh.bat", "dsh"] : ["dsh"];

  for (const dir of dirs) {
    for (const name of candidates) {
      const candidatePath = path.join(dir, name);
      try {
        const st = fs.statSync(candidatePath);
        if (!st.isFile()) continue;
        if (platform !== "win32") {
          try {
            fs.accessSync(candidatePath, fs.constants.X_OK);
          } catch {
            continue;
          }
        }
        return {
          ok: true,
          executable: candidatePath,
          source: "PATH",
          isCmdShim: platform === "win32" && /\.(cmd|bat)$/i.test(candidatePath),
        };
      } catch {
        // Not found in this PATH entry
      }
    }
  }

  return {
    ok: false,
    executable: null,
    source: "none",
    isCmdShim: false,
    reason: "dsh CLI not found on PATH (set DSH_CLI_PATH or install DeepSeek Harness).",
  };
}

/**
 * Build the safe Windows `cmd.exe /d /s /c` verbatim command string for a `.cmd`/`.bat` shim.
 * Double outer quotes ensure `cmd.exe /s` strips only the outer pair, preserving inner quotes
 * around paths containing spaces (e.g. `""C:\Program Files\dsh\dsh.cmd" --version"`).
 * @param {string} binPath
 * @param {string[]} args
 * @returns {string}
 */
function buildWindowsCmdShimLine(binPath, args) {
  if (CMD_QUOTED_UNSAFE_RE.test(binPath)) {
    throw new Error(`Refusing to run Windows command shim with unsafe characters: ${binPath}`);
  }
  const formattedArgs = [];
  for (const rawArg of args) {
    const arg = String(rawArg);
    if (CMD_ARG_UNSAFE_RE.test(arg)) {
      throw new Error(`Refusing to pass unsafe argument to Windows command shim: ${arg}`);
    }
    formattedArgs.push(/\s/.test(arg) ? `"${arg}"` : arg);
  }
  const tail = formattedArgs.length > 0 ? ` ${formattedArgs.join(" ")}` : "";
  return `""${binPath}"${tail}"`;
}

/**
 * Default async DSH command runner with safe Windows `.cmd` spaced-path invocation.
 * @param {string} binPath
 * @param {string[]} args
 * @param {{ timeoutMs?: number, env?: Record<string, string | undefined>, platform?: NodeJS.Platform }} [opts]
 * @returns {Promise<{ ok: boolean, code: number | null, stdout: string, stderr: string, error?: string, timedOut?: boolean }>}
 */
function defaultRunDshCommand(binPath, args, opts = {}) {
  const platform = opts.platform || process.platform;
  const env = opts.env || process.env;
  const timeoutMs = typeof opts.timeoutMs === "number" && opts.timeoutMs > 0 ? opts.timeoutMs : 15000;
  const isCmdShim = platform === "win32" && /\.(cmd|bat)$/i.test(binPath);

  let spawnBin = binPath;
  let spawnArgs = args;
  /** @type {import("child_process").ExecFileOptions} */
  const execOpts = {
    env,
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
  };

  if (isCmdShim) {
    try {
      const cmdLine = buildWindowsCmdShimLine(binPath, args);
      spawnBin = env.ComSpec || env.COMSPEC || "cmd.exe";
      spawnArgs = ["/d", "/s", "/c", cmdLine];
      execOpts.windowsVerbatimArguments = true;
    } catch (err) {
      return Promise.resolve({
        ok: false,
        code: null,
        stdout: "",
        stderr: "",
        error: err && /** @type {any} */ (err).message ? /** @type {any} */ (err).message : String(err),
      });
    }
  }

  return new Promise((resolve) => {
    execFile(spawnBin, spawnArgs, execOpts, (err, stdout, stderr) => {
      const outStr = String(stdout || "");
      const errStr = String(stderr || "");
      if (!err) {
        resolve({ ok: true, code: 0, stdout: outStr, stderr: errStr });
        return;
      }
      const anyErr = /** @type {any} */ (err);
      const timedOut = Boolean(anyErr.killed && anyErr.signal);
      resolve({
        ok: false,
        code: typeof anyErr.code === "number" ? anyErr.code : null,
        stdout: outStr,
        stderr: errStr,
        timedOut,
        error: timedOut
          ? `Command timed out after ${timeoutMs}ms`
          : stripAnsi(errStr.trim() || anyErr.message || String(err)),
      });
    });
  });
}

/**
 * Resolve the MCP launch command and args for DSH (`local` node + server.js, or `npx`).
 * @param {{
 *   launchMode?: "local" | "npx" | "",
 *   serverScriptPath?: string,
 *   dataDir?: string,
 *   nodeExecPath?: string,
 * }} [opts]
 */
function resolveLaunchSpec(opts = {}) {
  const serverScriptPath = path.resolve(opts.serverScriptPath || path.join(__dirname, "server.js"));
  const dataDir = typeof opts.dataDir === "string" ? opts.dataDir.trim() : "";
  const localAvailable = Boolean(
    serverScriptPath && !isTransientNpxPath(serverScriptPath) && fs.existsSync(serverScriptPath)
  );
  const defaultLaunchMode = localAvailable ? "local" : "npx";

  let effectiveMode = opts.launchMode || defaultLaunchMode;
  if (effectiveMode !== "local" && effectiveMode !== "npx") {
    throw new Error(`Invalid 'launchMode': "${String(effectiveMode)}" (expected "local" or "npx").`);
  }
  if (effectiveMode === "local" && !localAvailable) {
    throw new Error(
      `Local plugin launch mode is unavailable because "${serverScriptPath}" does not exist or resides in a temporary npx cache. Switch to launchMode="npx".`
    );
  }

  const rawNode = typeof opts.nodeExecPath === "string" && opts.nodeExecPath.trim()
    ? opts.nodeExecPath.trim()
    : process.execPath;
  const nodeBase = rawNode ? path.win32.basename(rawNode).toLowerCase() : "";
  const localCommand = /^node(\.exe)?$/.test(nodeBase) ? rawNode : "node";

  if (effectiveMode === "local") {
    const args = [serverScriptPath];
    if (dataDir) args.push(`--data-dir=${dataDir}`);
    return {
      mode: /** @type {"local"} */ ("local"),
      defaultLaunchMode,
      localAvailable,
      localCommand,
      localServerScript: serverScriptPath,
      command: localCommand,
      args,
    };
  }

  const args = ["-y", "antigravity-codex-conductor"];
  if (dataDir) args.push(`--data-dir=${dataDir}`);
  return {
    mode: /** @type {"npx"} */ ("npx"),
    defaultLaunchMode,
    localAvailable,
    localCommand,
    localServerScript: serverScriptPath,
    command: "npx",
    args,
  };
}

/**
 * Format a YAML scalar for `command` or `args` inline array entries.
 * @param {string} val
 * @param {boolean} [isArg]
 * @returns {string}
 */
function formatYamlValue(val, isArg = false) {
  if (!isArg && (val === "npx" || val === "node")) return val;
  if (isArg && (val === "-y" || val === "antigravity-codex-conductor")) return val;
  return JSON.stringify(val);
}

/**
 * Build the managed Cordis patch YAML snippet for Codex Conductor.
 * @param {{
 *   launchMode?: "local" | "npx" | "",
 *   serverScriptPath?: string,
 *   dataDir?: string,
 *   nodeExecPath?: string,
 *   envKeys?: string[],
 *   includeMarkers?: boolean,
 * }} [opts]
 * @returns {string}
 */
function buildDshManagedBlock(opts = {}) {
  const spec = resolveLaunchSpec(opts);
  const envKeys = normalizeEnvKeys(opts.envKeys);
  const includeMarkers = opts.includeMarkers !== false;
  const formattedArgs = spec.args.map((a) => formatYamlValue(a, true)).join(", ");

  const lines = [];
  if (includeMarkers) lines.push(MANAGED_BLOCK_START);
  lines.push(
    "- insert:",
    `    - id: ${DSH_MCP_ENTRY_ID}`,
    `      name: '${DSH_MCP_CLIENT_PKG}'`,
    "      config:",
    `        serverName: ${DSH_MCP_SERVER_NAME}`,
    "        transport: stdio",
    `        command: ${formatYamlValue(spec.command, false)}`,
    `        args: [${formattedArgs}]`,
    "        cwd: .",
    "        toolCallTimeoutMs: 600000",
    "        startupTimeoutMs: 120000"
  );
  if (envKeys.length > 0) {
    lines.push("        env:");
    for (const key of envKeys) {
      lines.push(`          ${JSON.stringify(key)}: !!js process.env.${key}`);
    }
  }
  if (includeMarkers) lines.push(MANAGED_BLOCK_END);
  return lines.join("\n");
}

/**
 * Split a YAML line into its code portion and optional trailing `# comment` outside quotes.
 * @param {string} line
 * @returns {{ code: string, comment: string }}
 */
function splitYamlLineComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inSingle) {
      if (ch === "'") {
        if (line[i + 1] === "'") {
          i += 1;
        } else {
          inSingle = false;
        }
      }
      continue;
    }
    if (inDouble) {
      if (ch === "\\") {
        i += 1;
      } else if (ch === "\"") {
        inDouble = false;
      }
      continue;
    }
    if (ch === "'") {
      inSingle = true;
    } else if (ch === "\"") {
      inDouble = true;
    } else if (ch === "#" && (i === 0 || /\s/.test(line[i - 1]))) {
      return { code: line.slice(0, i), comment: line.slice(i) };
    }
  }
  return { code: line, comment: "" };
}

/**
 * Strip YAML `#` comments outside single/double quotes on a single line.
 * @param {string} line
 * @returns {string}
 */
function stripYamlLineComment(line) {
  return splitYamlLineComment(line).code;
}

/**
 * Scan YAML lines tracking block-scalar regions (`|`, `>`, `|2-`, `- |`, etc.).
 * @param {string[]} lines
 * @returns {Array<{ line: string, stripped: string, code: string, comment: string, indent: number, inBlockScalar: boolean }>}
 */
function scanYamlLines(lines) {
  const blockScalarStartRe = /(?:^\s*-\s+|:\s+)(?:&[A-Za-z0-9_-]+\s+)?(?:![^\s]+\s+)?[|>](?:[+-]\d?|\d[+-]?)?\s*$/;
  /** @type {Array<{ line: string, stripped: string, code: string, comment: string, indent: number, inBlockScalar: boolean }>} */
  const out = [];
  let blockScalarBaseIndent = -1;

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const line = i === 0 && rawLine.startsWith("\ufeff") ? rawLine.slice(1) : rawLine;
    const trimmed = line.trim();
    const indent = line.length - line.trimStart().length;

    if (blockScalarBaseIndent >= 0) {
      if (!trimmed || indent > blockScalarBaseIndent) {
        out.push({ line, stripped: trimmed, code: "", comment: "", indent, inBlockScalar: true });
        continue;
      }
      blockScalarBaseIndent = -1;
    }

    const { code, comment } = splitYamlLineComment(line);
    const codeTrimmedEnd = code.trimEnd();
    if (codeTrimmedEnd.trim() && blockScalarStartRe.test(codeTrimmedEnd)) {
      blockScalarBaseIndent = indent;
    }
    out.push({ line, stripped: trimmed, code: codeTrimmedEnd, comment, indent, inBlockScalar: false });
  }
  return out;
}

/**
 * Check whether a YAML line (outside block scalars) contains a mapping entry `id: mcp-codex-conductor`
 * in either block style (`- id: mcp-codex-conductor`) or flow style (`{ id: mcp-codex-conductor }`),
 * without false-positiving on prose or quoted scalar values (`note: "use id: mcp-codex-conductor"`).
 * @param {string} codeLine
 * @returns {boolean}
 */
function hasManualConductorEntryInCode(codeLine) {
  const trimmed = codeLine.trim();
  if (!trimmed) return false;
  const blockEntryRe =
    /^(?:-\s+)*(?:&[A-Za-z0-9_-]+\s+)?(?:"id"|'id'|id)\s*:\s*(?:&[A-Za-z0-9_-]+\s+)?(?:"mcp-codex-conductor"|'mcp-codex-conductor'|mcp-codex-conductor)\s*$/;
  if (blockEntryRe.test(trimmed)) return true;

  // Scan top-level or nested flow mappings `{ ... }` respecting single/double quotes.
  const flowSegments = [];
  let inSingle = false;
  let inDouble = false;
  let braceDepth = 0;
  let segStart = -1;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (inSingle) {
      if (ch === "'") {
        if (trimmed[i + 1] === "'") i += 1;
        else inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === "\\") i += 1;
      else if (ch === "\"") inDouble = false;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
    } else if (ch === "\"") {
      inDouble = true;
    } else if (ch === "{") {
      if (braceDepth === 0) segStart = i;
      braceDepth += 1;
    } else if (ch === "}" && braceDepth > 0) {
      braceDepth -= 1;
      if (braceDepth === 0 && segStart >= 0) {
        flowSegments.push(trimmed.slice(segStart, i + 1));
        segStart = -1;
      }
    }
  }
  if (braceDepth > 0 && segStart >= 0) {
    flowSegments.push(trimmed.slice(segStart));
  }

  const flowEntryRe =
    /(?:[{,]\s*)(?:&[A-Za-z0-9_-]+\s+)?(?:"id"|'id'|id)\s*:\s*(?:&[A-Za-z0-9_-]+\s+)?(?:"mcp-codex-conductor"|'mcp-codex-conductor'|mcp-codex-conductor)(?=\s*(?:[,}]|$))/;
  return flowSegments.some((seg) => flowEntryRe.test(seg));
}

/**
 * Unfold YAML double-quoted escaped line continuations (`\<newline><indent>`) inside quoted strings.
 * @param {string} text
 * @returns {string}
 */
function unfoldYamlDoubleQuoted(text) {
  let out = "";
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inSingle) {
      out += ch;
      if (ch === "'") {
        if (text[i + 1] === "'") {
          out += text[i + 1];
          i += 1;
        } else {
          inSingle = false;
        }
      }
      continue;
    }
    if (inDouble) {
      if (ch === "\\") {
        const next = text[i + 1];
        if (next === "\n" || (next === "\r" && text[i + 2] === "\n")) {
          // YAML escaped line break: consume `\` + line break + leading spaces/tabs on next line.
          i += next === "\r" ? 2 : 1;
          while (i + 1 < text.length && (text[i + 1] === " " || text[i + 1] === "\t")) {
            i += 1;
          }
          continue;
        }
        out += ch;
        if (next !== undefined) {
          out += next;
          i += 1;
        }
        continue;
      }
      out += ch;
      if (ch === "\"") inDouble = false;
      continue;
    }
    out += ch;
    if (ch === "'") inSingle = true;
    else if (ch === "\"") inDouble = true;
  }
  return out;
}

/**
 * Partition the lines inside a managed marker block into Conductor's own `- insert:` item
 * versus any foreign top-level YAML sequence items (e.g. entries appended by DSH Desktop's YAML AST
 * before the document-trailing end marker).
 * @param {string[]} lines
 * @param {ReturnType<typeof scanYamlLines>} scanned
 * @param {number} startIdx
 * @param {number} endIdx
 */
function partitionManagedBlock(lines, scanned, startIdx, endIdx) {
  /** @type {Array<{ start: number, end: number }>} */
  const topItems = [];
  let curStart = -1;
  for (let i = startIdx + 1; i < endIdx; i += 1) {
    const s = scanned[i];
    if (s.inBlockScalar) continue;
    const code = s.code.trim();
    if (!code) continue;
    if (s.indent === 0 && /^-(?:\s|$)/.test(code)) {
      if (curStart >= 0) topItems.push({ start: curStart, end: i - 1 });
      curStart = i;
    } else if (curStart < 0) {
      curStart = i;
    }
  }
  if (curStart >= 0) {
    let lastEnd = endIdx - 1;
    while (lastEnd > curStart && !lines[lastEnd].trim()) lastEnd -= 1;
    topItems.push({ start: curStart, end: lastEnd });
  }

  /** @type {Array<{ start: number, end: number }>} */
  const conductorItems = [];
  /** @type {string[]} */
  const foreignLines = [];
  const otherIdRe = /^\s*(?:-\s+)?(?:"id"|'id'|id)\s*:\s*(.+?)\s*$/;

  for (const item of topItems) {
    let itemEnd = item.end;
    while (itemEnd > item.start && !lines[itemEnd].trim()) itemEnd -= 1;
    const firstCode = scanned[item.start].code.trim();
    const isInsert = /^-\s+insert\s*:/.test(firstCode);
    let hasConductorId = false;
    let hasOtherInsertId = false;
    if (isInsert) {
      for (let i = item.start + 1; i <= itemEnd; i += 1) {
        if (scanned[i].inBlockScalar) continue;
        const m = scanned[i].code.match(otherIdRe);
        if (m) {
          const val = m[1].trim().replace(/^['"]|['"]$/g, "");
          if (val === DSH_MCP_ENTRY_ID) hasConductorId = true;
          else hasOtherInsertId = true;
        }
      }
    }
    if (isInsert && hasConductorId && !hasOtherInsertId) {
      conductorItems.push({ start: item.start, end: itemEnd });
    } else {
      if (foreignLines.length > 0 && foreignLines[foreignLines.length - 1] !== "") {
        foreignLines.push("");
      }
      foreignLines.push(...lines.slice(item.start, itemEnd + 1));
    }
  }

  return { conductorItems, foreignLines };
}

/**
 * Parse a `cordis.patch.yml` file to inspect Codex Conductor's managed block or manual entries.
 * YAML-structure aware: ignores markers/text inside block scalars, supports DSH Desktop's multi-line
 * wrapped flow/block `args:` & escaped line-folding, and rescues foreign entries appended before `<<<`.
 * @param {string | null | undefined} content
 */
function parseDshPatchState(content) {
  const raw = typeof content === "string" ? content : "";
  const lines = raw.length > 0 ? raw.split(/\r?\n/) : [];
  const scanned = scanYamlLines(lines);

  /** @type {number[]} */
  const startIndices = [];
  /** @type {number[]} */
  const endIndices = [];

  for (let i = 0; i < scanned.length; i += 1) {
    if (scanned[i].inBlockScalar) continue;
    if (scanned[i].stripped === MANAGED_BLOCK_START) startIndices.push(i);
    else if (scanned[i].stripped === MANAGED_BLOCK_END) endIndices.push(i);
  }

  const hasAnyMarker = startIndices.length > 0 || endIndices.length > 0;
  const validManaged =
    startIndices.length === 1 &&
    endIndices.length === 1 &&
    startIndices[0] < endIndices[0];
  const malformedMarkers = hasAnyMarker && !validManaged;

  const startIdx = validManaged ? startIndices[0] : -1;
  const endIdx = validManaged ? endIndices[0] : -1;

  let hasManualEntry = false;
  for (let i = 0; i < scanned.length; i += 1) {
    if (validManaged && i >= startIdx && i <= endIdx) continue;
    if (scanned[i].inBlockScalar) continue;
    if (hasManualConductorEntryInCode(scanned[i].code)) {
      hasManualEntry = true;
      break;
    }
  }

  /** @type {"local" | "npx" | "custom" | null} */
  let configuredMode = null;
  /** @type {string | null} */
  let configuredDataDir = null;
  /** @type {string[]} */
  const configuredEnvKeys = [];
  let hasForeignEntriesInBlock = false;

  if (validManaged) {
    const { conductorItems, foreignLines } = partitionManagedBlock(lines, scanned, startIdx, endIdx);
    hasForeignEntriesInBlock = foreignLines.length > 0;

    // Inspect only Conductor's own `- insert:` item(s), never foreign entries appended by DSH Desktop.
    const inspectRanges =
      conductorItems.length > 0
        ? conductorItems
        : [{ start: startIdx + 1, end: endIdx - 1 }];

    let commandVal = "";
    for (const range of inspectRanges) {
      let envBaseIndent = -1;
      for (let i = range.start; i <= range.end; i += 1) {
        const entry = scanned[i];
        if (entry.inBlockScalar || !entry.code.trim()) continue;

        if (envBaseIndent >= 0 && entry.indent <= envBaseIndent) {
          envBaseIndent = -1;
        }

        if (envBaseIndent >= 0) {
          const envMatch = entry.code.match(
            /^\s*(?:"([A-Za-z_][A-Za-z0-9_]*)"|'([A-Za-z_][A-Za-z0-9_]*)'|([A-Za-z_][A-Za-z0-9_]*))\s*:\s*!!js\s+process\.env\.([A-Za-z_][A-Za-z0-9_]*)\s*$/
          );
          const keyName = envMatch ? (envMatch[1] || envMatch[2] || envMatch[3]) : "";
          if (envMatch && keyName === envMatch[4] && !configuredEnvKeys.includes(keyName)) {
            configuredEnvKeys.push(keyName);
          }
          continue;
        }

        if (/^\s*env\s*:\s*$/.test(entry.code)) {
          envBaseIndent = entry.indent;
          continue;
        }

        const cmdMatch = entry.code.match(/^\s*command\s*:\s*(.*)$/);
        if (cmdMatch) {
          let rawCmd = cmdMatch[1].trim();
          if (!rawCmd) {
            // Multi-line command value on following indented line(s).
            const cmdParts = [];
            let j = i + 1;
            while (j <= range.end && (!scanned[j].code.trim() || scanned[j].indent > entry.indent)) {
              if (scanned[j].code.trim()) cmdParts.push(scanned[j].code);
              j += 1;
            }
            rawCmd = unfoldYamlDoubleQuoted(cmdParts.join("\n")).trim();
          } else {
            rawCmd = unfoldYamlDoubleQuoted(rawCmd).trim();
          }
          let val = rawCmd;
          if (val.startsWith("\"") && val.endsWith("\"")) {
            try {
              val = JSON.parse(val);
            } catch {
              // Keep raw value
            }
          } else if (val.startsWith("'") && val.endsWith("'")) {
            val = val.slice(1, -1);
          }
          commandVal = val;
          continue;
        }

        const argsHeaderMatch = entry.code.match(/^\s*args\s*:\s*(.*)$/);
        if (argsHeaderMatch) {
          const argsIndent = entry.indent;
          const argLines = [];
          if (argsHeaderMatch[1].trim()) {
            argLines.push(argsHeaderMatch[1]);
          }
          let j = i + 1;
          while (j <= range.end) {
            const next = scanned[j];
            if (!next.code.trim()) {
              j += 1;
              continue;
            }
            if (next.indent <= argsIndent) break;
            argLines.push(next.code);
            j += 1;
          }
          i = j - 1;

          const unfoldedArgs = unfoldYamlDoubleQuoted(argLines.join("\n"));
          const quotedTokens = unfoldedArgs.match(/"(?:[^"\\]|\\.)*"/g) || [];
          for (const tok of quotedTokens) {
            try {
              const parsedTok = JSON.parse(tok);
              if (typeof parsedTok === "string" && parsedTok.startsWith("--data-dir=")) {
                configuredDataDir = parsedTok.slice("--data-dir=".length);
              }
            } catch {
              // Ignore malformed string
            }
          }
          if (!configuredDataDir) {
            const singleQuoted = unfoldedArgs.match(/'--data-dir=([^']*)'/);
            if (singleQuoted) configuredDataDir = singleQuoted[1];
          }
          if (!configuredDataDir) {
            const bareArg = unfoldedArgs.match(/(?:^|[\s,[-])--data-dir=([^\s,\]]+)/);
            if (bareArg) configuredDataDir = bareArg[1];
          }
        }
      }
    }

    if (commandVal) {
      const base = path.win32.basename(commandVal).toLowerCase();
      if (base === "npx" || base === "npx.cmd") configuredMode = "npx";
      else if (base === "node" || base === "node.exe") configuredMode = "local";
      else configuredMode = "custom";
    }
  }

  return {
    hasManagedBlock: validManaged,
    malformedMarkers,
    hasManualEntry,
    hasForeignEntriesInBlock,
    startIdx,
    endIdx,
    configuredMode,
    configuredDataDir,
    configuredEnvKeys,
  };
}

/**
 * Determine whether a line array contains any non-comment, non-blank, non-document-marker YAML content.
 * @param {string[]} lines
 * @returns {boolean}
 */
function hasYamlContent(lines) {
  const scanned = scanYamlLines(lines);
  return scanned.some((s) => {
    if (s.inBlockScalar) return true;
    const code = s.code.trim();
    return Boolean(code) && code !== "---" && code !== "...";
  });
}

/**
 * Upsert the Codex Conductor managed YAML block into `cordis.patch.yml` content.
 * Preserves existing comments, document markers (`---`/`...`), UTF-8 BOM, `!!js` expressions,
 * other entries, and EOL style. Rejects unsupported root layouts (multi-doc, non-empty flow arrays, root mappings).
 * @param {string | null | undefined} existingContent
 * @param {string} blockText
 * @returns {{ changed: boolean, action: "created" | "updated" | "unchanged", content: string }}
 */
function upsertManagedBlock(existingContent, blockText) {
  const hasExisting = typeof existingContent === "string" && existingContent.length > 0;
  const raw = hasExisting ? existingContent : "";
  const hasBom = raw.startsWith("\ufeff");
  const bodyRaw = hasBom ? raw.slice(1) : raw;
  const bomPrefix = hasBom ? "\ufeff" : "";
  const eol = bodyRaw.includes("\r\n") ? "\r\n" : "\n";
  const blockLines = String(blockText || "").replace(/\r\n/g, "\n").split("\n");

  if (!hasExisting || !bodyRaw.length) {
    return {
      changed: true,
      action: hasExisting ? "updated" : "created",
      content: bomPrefix + blockLines.join(eol) + eol,
    };
  }

  const parsed = parseDshPatchState(bodyRaw);
  if (parsed.malformedMarkers) {
    const err = new Error(
      "Found malformed Codex Conductor markers in cordis.patch.yml. Fix or remove the partial marker lines before retrying."
    );
    /** @type {any} */ (err).code = "EMALFORMEDMARKERS";
    throw err;
  }
  if (parsed.hasManualEntry) {
    const err = new Error(
      `Found an existing manual "${DSH_MCP_ENTRY_ID}" entry in cordis.patch.yml. Remove or migrate it before auto-configuring to avoid duplicates.`
    );
    /** @type {any} */ (err).code = "EMANUALCONFLICT";
    throw err;
  }

  const lines = bodyRaw.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  if (parsed.hasManagedBlock) {
    const scannedBlock = scanYamlLines(lines);
    const { foreignLines } = partitionManagedBlock(lines, scannedBlock, parsed.startIdx, parsed.endIdx);
    const before = lines.slice(0, parsed.startIdx);
    const after = lines.slice(parsed.endIdx + 1);
    let nextLines;
    if (foreignLines.length > 0) {
      // Rescue foreign entries appended by DSH Desktop before `# <<<`, placing them outside our markers.
      const beforeTrimmed = before.slice();
      while (beforeTrimmed.length > 0 && beforeTrimmed[beforeTrimmed.length - 1].trim() === "") {
        beforeTrimmed.pop();
      }
      const afterTrimmed = after.slice();
      while (afterTrimmed.length > 0 && afterTrimmed[0].trim() === "") {
        afterTrimmed.shift();
      }
      nextLines = beforeTrimmed.length > 0
        ? [...beforeTrimmed, "", ...foreignLines, "", ...blockLines]
        : [...foreignLines, "", ...blockLines];
      if (afterTrimmed.length > 0) {
        const afterFirstCode = stripYamlLineComment(afterTrimmed[0]).trim();
        if (afterFirstCode === "...") nextLines.push(...afterTrimmed);
        else nextLines.push("", ...afterTrimmed);
      }
    } else {
      nextLines = [
        ...before,
        ...blockLines,
        ...after,
      ];
    }
    const nextContent = bomPrefix + nextLines.join(eol) + eol;
    if (nextContent === raw) {
      return { changed: false, action: "unchanged", content: raw };
    }
    return { changed: true, action: "updated", content: nextContent };
  }

  const scanned = scanYamlLines(lines);
  const docStartIndices = [];
  const docEndIndices = [];
  const contentEntries = [];

  for (let i = 0; i < scanned.length; i += 1) {
    const s = scanned[i];
    if (s.inBlockScalar) continue;
    const code = s.code.trim();
    if (!code) continue;
    if (code === "---") {
      docStartIndices.push(i);
      continue;
    }
    if (/^---\s+\[\s*\]$/.test(code)) {
      docStartIndices.push(i);
      contentEntries.push({ index: i, code: "[]", inlineDocStart: true, comment: s.comment });
      continue;
    }
    if (code === "...") {
      docEndIndices.push(i);
      continue;
    }
    contentEntries.push({ index: i, code, inlineDocStart: false, comment: s.comment });
  }

  if (docStartIndices.length > 1 || docEndIndices.length > 1) {
    const err = new Error(
      "Unsupported multi-document cordis.patch.yml layout. Edit cordis.patch.yml manually or simplify it to a single YAML array."
    );
    /** @type {any} */ (err).code = "EUNSUPPORTEDYAML";
    throw err;
  }

  const docEndIdx = docEndIndices.length === 1 ? docEndIndices[0] : -1;
  if (docEndIdx >= 0 && contentEntries.some((c) => c.index > docEndIdx)) {
    const err = new Error(
      "Unsupported multi-document cordis.patch.yml (content found after '...'). Edit cordis.patch.yml manually."
    );
    /** @type {any} */ (err).code = "EUNSUPPORTEDYAML";
    throw err;
  }

  // Split off trailing `...` (preserving its comment and any comments/blanks after it).
  const trailingAfterDocEnd = docEndIdx >= 0 ? lines.slice(docEndIdx) : [];
  const baseLines = docEndIdx >= 0 ? lines.slice(0, docEndIdx) : lines.slice();

  // Handle single empty-array root (`[]`, `[ ]`, `[] # empty`, `--- []`, `--- [ ] # empty`).
  if (
    contentEntries.length === 1 &&
    /^\[\s*\]$/.test(contentEntries[0].code)
  ) {
    const target = contentEntries[0];
    const commentSuffix = target.comment ? ` ${target.comment.trim()}` : "";
    if (target.inlineDocStart) {
      baseLines[target.index] = `---${commentSuffix}`;
    } else if (target.comment) {
      baseLines[target.index] = target.comment.trim();
    } else {
      baseLines.splice(target.index, 1);
    }
  } else if (contentEntries.length > 0) {
    // Verify the existing root document is a top-level block sequence (`- ...`), not a flow array (`[{...}]`) or mapping (`key: val`).
    const firstRoot = contentEntries[0];
    const firstIndent = scanned[firstRoot.index].indent;
    if (firstIndent !== 0 || !/^-(?:\s|$)/.test(firstRoot.code)) {
      const err = new Error(
        "Unsupported root YAML structure in cordis.patch.yml (expected a top-level YAML block sequence starting with '- '). Edit cordis.patch.yml manually."
      );
      /** @type {any} */ (err).code = "EUNSUPPORTEDYAML";
      throw err;
    }
  }

  while (baseLines.length > 0 && baseLines[baseLines.length - 1].trim() === "") {
    baseLines.pop();
  }

  const nextLines =
    baseLines.length === 0
      ? blockLines.slice()
      : [...baseLines, "", ...blockLines];
  if (trailingAfterDocEnd.length > 0) {
    nextLines.push(...trailingAfterDocEnd);
  }

  const nextContent = bomPrefix + nextLines.join(eol) + eol;
  return {
    changed: nextContent !== raw,
    action: nextContent === raw ? "unchanged" : "updated",
    content: nextContent,
  };
}

/**
 * Remove only the Codex Conductor managed YAML block from `cordis.patch.yml`.
 * @param {string | null | undefined} existingContent
 * @returns {{ changed: boolean, action: "removed" | "none", content: string }}
 */
function removeManagedBlock(existingContent) {
  const raw = typeof existingContent === "string" ? existingContent : "";
  if (!raw) {
    return { changed: false, action: "none", content: "" };
  }
  const hasBom = raw.startsWith("\ufeff");
  const bodyRaw = hasBom ? raw.slice(1) : raw;
  const bomPrefix = hasBom ? "\ufeff" : "";

  const parsed = parseDshPatchState(bodyRaw);
  if (parsed.malformedMarkers) {
    const err = new Error(
      "Found malformed Codex Conductor markers in cordis.patch.yml. Clean up the partial marker lines manually."
    );
    /** @type {any} */ (err).code = "EMALFORMEDMARKERS";
    throw err;
  }
  if (!parsed.hasManagedBlock) {
    return { changed: false, action: "none", content: raw };
  }

  const eol = bodyRaw.includes("\r\n") ? "\r\n" : "\n";
  const lines = bodyRaw.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  const scannedRemove = scanYamlLines(lines);
  const { foreignLines } = partitionManagedBlock(lines, scannedRemove, parsed.startIdx, parsed.endIdx);
  const before = lines.slice(0, parsed.startIdx);
  const after = lines.slice(parsed.endIdx + 1);

  while (before.length > 0 && before[before.length - 1].trim() === "") {
    before.pop();
  }
  while (after.length > 0 && after[0].trim() === "") {
    after.shift();
  }

  let nextLines = [];
  if (before.length > 0) nextLines.push(...before);
  if (foreignLines.length > 0) {
    if (nextLines.length > 0) nextLines.push("");
    nextLines.push(...foreignLines);
  }
  if (after.length > 0) {
    const afterFirstCode = stripYamlLineComment(after[0]).trim();
    if (nextLines.length > 0 && afterFirstCode !== "...") nextLines.push("");
    nextLines.push(...after);
  }

  // Ensure DSH still sees a valid empty YAML array if no entries remain (respecting `...` if present).
  if (!hasYamlContent(nextLines)) {
    const docEndIdx = nextLines.findIndex((l) => stripYamlLineComment(l).trim() === "...");
    if (docEndIdx >= 0) {
      nextLines = [...nextLines.slice(0, docEndIdx), "[]", ...nextLines.slice(docEndIdx)];
    } else {
      nextLines = nextLines.length > 0 ? [...nextLines, "[]"] : ["[]"];
    }
  }

  const nextContent = bomPrefix + nextLines.join(eol) + eol;
  return {
    changed: true,
    action: "removed",
    content: nextContent,
  };
}

/**
 * Extract the semver/version token from `dsh --version` output.
 * @param {string} stdout
 * @param {string} [stderr]
 * @returns {string | null}
 */
function parseDshVersion(stdout, stderr = "") {
  const combined = stripAnsi(`${stdout || ""}\n${stderr || ""}`);
  for (const rawLine of combined.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const token = line.replace(/^v(?=\d)/i, "").split(/\s+/)[0];
    if (token && /^\d+\.\d+/.test(token) && SAFE_VERSION_RE.test(token)) {
      return token;
    }
  }
  return null;
}

/**
 * Read `@deepseek-ai/dsh-mcp-client` version spec from a profile's `package.json`.
 * Explicitly reports symlinked or non-regular `package.json` via `symlinkBlocked`.
 * @param {string} packageJsonPath
 * @returns {{ installed: boolean, version: string | null, symlinkBlocked: boolean }}
 */
function readProfileMcpClient(packageJsonPath) {
  try {
    const st = lstatOrNull(packageJsonPath);
    if (!st) return { installed: false, version: null, symlinkBlocked: false };
    if (st.isSymbolicLink() || !st.isFile()) {
      return { installed: false, version: null, symlinkBlocked: true };
    }
    const pkg = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));
    const sections = [pkg && pkg.dependencies, pkg && pkg.optionalDependencies, pkg && pkg.devDependencies];
    for (const sec of sections) {
      if (sec && typeof sec === "object" && typeof sec[DSH_MCP_CLIENT_PKG] === "string" && sec[DSH_MCP_CLIENT_PKG].trim()) {
        return { installed: true, version: sec[DSH_MCP_CLIENT_PKG].trim(), symlinkBlocked: false };
      }
    }
    return { installed: false, version: null, symlinkBlocked: false };
  } catch {
    return { installed: false, version: null, symlinkBlocked: false };
  }
}

/**
 * Compare an installed package.json version spec with the running `dsh --version`.
 * @param {string | null} installedSpec
 * @param {string | null} dshVersion
 * @returns {boolean}
 */
function isMatchingDshClientVersion(installedSpec, dshVersion) {
  if (!installedSpec || !dshVersion) return false;
  const cleaned = installedSpec.trim().replace(/^[\^~=]+/, "");
  return cleaned === dshVersion.trim();
}

/**
 * Safely verify a target path (including dangling symlinks) is not a symlink
 * and lives strictly inside `rootDir`.
 * @param {string} rootDir
 * @param {string} targetPath
 * @param {NodeJS.Platform} [platform]
 */
function assertWithinRootNoSymlink(rootDir, targetPath, platform = process.platform) {
  const rootLstat = lstatOrNull(rootDir);
  if (rootLstat) {
    if (rootLstat.isSymbolicLink() || !rootLstat.isDirectory()) {
      throw new Error(`Refusing unsafe DSH directory (symlink or non-directory): ${rootDir}`);
    }
  }
  const targetLstat = lstatOrNull(targetPath);
  if (targetLstat) {
    if (targetLstat.isSymbolicLink()) {
      throw new Error(`Refusing to follow symlink inside DSH profile: ${targetPath}`);
    }
  }
  const realRoot = rootLstat ? fs.realpathSync(rootDir) : path.resolve(rootDir);
  const resolvedTarget = targetLstat ? fs.realpathSync(targetPath) : path.resolve(targetPath);
  const normRoot = normalizePathForCompare(realRoot, platform);
  const normTarget = normalizePathForCompare(resolvedTarget, platform);
  const rel = path.relative(normRoot, normTarget);
  if (!rel || rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error(`Refusing path outside DSH root: ${targetPath}`);
  }
}

/**
 * Assert a file path is either missing (`ENOENT`) or a regular non-symlink file.
 * Unlike `existsSync`, `lstatOrNull` catches dangling symlinks too.
 * @param {string} filePath
 * @param {string} label
 * @returns {fs.Stats | null}
 */
function assertRegularFileOrMissing(filePath, label) {
  const st = lstatOrNull(filePath);
  if (!st) return null;
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error(`Refusing symlink or non-file ${label}: ${filePath}`);
  }
  return st;
}

/**
 * Sort DSH profile names with primary profiles first.
 * @param {string[]} names
 * @returns {string[]}
 */
function sortProfileNames(names) {
  return [...names].sort((a, b) => {
    const ia = PREFERRED_PROFILE_ORDER.indexOf(a.toLowerCase());
    const ib = PREFERRED_PROFILE_ORDER.indexOf(b.toLowerCase());
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b);
  });
}

/**
 * Create a testable DSH auto-configuration manager.
 * @param {{
 *   dataDir?: string,
 *   serverScriptPath?: string,
 *   nodeExecPath?: string,
 *   env?: Record<string, string | undefined>,
 *   homeDir?: string,
 *   platform?: NodeJS.Platform,
 *   runDshCommand?: typeof defaultRunDshCommand,
 *   getHealth?: (force?: boolean) => Promise<any>,
 *   store?: any,
 *   installTotalTimeoutMs?: number,
 *   uninstallTotalTimeoutMs?: number,
 *   transactionLockPath?: string,
 * }} [opts]
 */
function createDshSetupManager(opts = {}) {
  const env = opts.env || process.env;
  const homeDir = opts.homeDir || os.homedir();
  const platform = opts.platform || process.platform;
  const dataDir = typeof opts.dataDir === "string" ? opts.dataDir.trim() : "";
  const serverScriptPath = path.resolve(opts.serverScriptPath || path.join(__dirname, "server.js"));
  const nodeExecPath = opts.nodeExecPath || process.execPath;
  const runCmd = opts.runDshCommand || defaultRunDshCommand;
  // The Windows desktop installer bundles the CLI, but need not add it to PATH.
  // Query only its registered install location. Never execute an uninstall string.
  async function findDesktopCli(deadlineMs) {
    const windowsDir = env.SystemRoot || env.SYSTEMROOT;
    if (platform !== "win32" || !windowsDir || !path.isAbsolute(windowsDir)) return null;
    const reg = path.join(windowsDir, "System32", "reg.exe");
    const key = "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\1bf39983-50d0-5fe0-9ef4-cece76f67c5e";
    for (const hive of ["HKCU", "HKLM"]) {
      const timeoutMs = Math.min(2000, (deadlineMs ?? Infinity) - Date.now());
      if (timeoutMs <= 100) break;
      const result = await runCmd(reg, ["query", hive + "\\" + key, "/v", "InstallLocation"], { timeoutMs, env, platform });
      const location = result.ok && result.stdout.match(/^\s*InstallLocation\s+REG_SZ\s+(.+)$/im)?.[1].trim();
      if (!location || !path.isAbsolute(location) || location.startsWith("\\\\") || CMD_QUOTED_UNSAFE_RE.test(location)) continue;
      const executable = path.join(location, "resources", "runtime", "cli", "bin", "dsh.cmd");
      try {
        if (!fs.lstatSync(path.join(location, "DeepSeek Harness.exe")).isFile() ||
            !fs.lstatSync(executable).isFile()) continue;
        return { ok: true, executable, isCmdShim: true, source: "desktop" };
      } catch {
        // A registry entry can outlive the application.
      }
    }
    return null;
  }

  const getHealth = opts.getHealth || null;
  const store = opts.store || null;
  const installTotalTimeoutMs =
    typeof opts.installTotalTimeoutMs === "number" && opts.installTotalTimeoutMs > 0
      ? opts.installTotalTimeoutMs
      : DEFAULT_INSTALL_TOTAL_TIMEOUT_MS;
  const uninstallTotalTimeoutMs =
    typeof opts.uninstallTotalTimeoutMs === "number" && opts.uninstallTotalTimeoutMs > 0
      ? opts.uninstallTotalTimeoutMs
      : DEFAULT_UNINSTALL_TOTAL_TIMEOUT_MS;

  /** @type {Promise<any>} */
  let mutationQueue = Promise.resolve();

  /**
   * Serialize mutating operations both in-process and cross-process via an async lockfile,
   * strictly respecting the overall end-to-end operation deadline.
   * @template T
   * @param {string} dshHome
   * @param {string} purpose
   * @param {number} totalDeadline
   * @param {() => Promise<T>} fn
   * @returns {Promise<T>}
   */
  function serializeMutation(dshHome, purpose, totalDeadline, fn) {
    const lockPath = opts.transactionLockPath || resolveDshTransactionLockPath(dshHome, platform);
    const execute = async () => {
      const remaining = totalDeadline - Date.now();
      if (remaining <= 0) {
        throw new Error(`Exceeded overall DSH ${purpose} deadline while waiting in queue.`);
      }
      const lockTimeout = Math.max(10, Math.min(30000, remaining));
      return withFileLockAsync(lockPath, fn, { timeoutMs: lockTimeout, purpose });
    };
    const run = mutationQueue.then(execute, execute);
    mutationQueue = run.catch(() => {});
    return run;
  }

  /**
   * Validate DSH home and profiles root consistently across inspect, install, and uninstall.
   * @param {string} dshHome
   * @param {string} profilesRoot
   * @param {string} [profileDir]
   */
  function assertSafeDshContainers(dshHome, profilesRoot, profileDir) {
    const homeStat = lstatOrNull(dshHome);
    if (homeStat && (homeStat.isSymbolicLink() || !homeStat.isDirectory())) {
      throw new Error(`Refusing unsafe DSH home directory (symlink or non-directory): ${dshHome}`);
    }
    const profilesRootStat = lstatOrNull(profilesRoot);
    if (profilesRootStat && (profilesRootStat.isSymbolicLink() || !profilesRootStat.isDirectory())) {
      throw new Error(`Refusing unsafe DSH profiles root: ${profilesRoot}`);
    }
    if (profileDir) {
      const profileDirStat = lstatOrNull(profileDir);
      if (profileDirStat) {
        if (profileDirStat.isSymbolicLink() || !profileDirStat.isDirectory()) {
          throw new Error(`Refusing symlink or non-directory DSH profile: ${profileDir}`);
        }
        assertWithinRootNoSymlink(profilesRoot, profileDir, platform);
      }
    }
  }

  /**
   * Detect recommended env_key names to forward from the active/effective Codex provider configuration,
   * bounded by `deadlineMs` so a slow health probe never overruns install/uninstall budgets.
   * @param {number} [deadlineMs]
   * @returns {Promise<string[]>}
   */
  async function detectRecommendedEnvKeys(deadlineMs) {
    if (typeof getHealth !== "function") return [];
    const maxWait =
      typeof deadlineMs === "number"
        ? Math.min(5000, deadlineMs - Date.now())
        : 5000;
    if (maxWait <= 100) return [];
    /** @type {NodeJS.Timeout | null} */
    let timer = null;
    try {
      const health = await Promise.race([
        getHealth(false),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(null), maxWait);
          if (timer && typeof timer.unref === "function") timer.unref();
        }),
      ]);
      if (!health || typeof health !== "object") return [];
      const cp = health.auth && health.auth.customProvider;
      const hasEffectiveField = Boolean(cp && Object.prototype.hasOwnProperty.call(cp, "effectiveEnvKeyName"));
      const envKeyName = hasEffectiveField
        ? cp.effectiveEnvKeyName
        : (cp && (cp.envKeyName || cp.envKey));
      if (typeof envKeyName === "string" && SAFE_ENV_KEY_RE.test(envKeyName.trim())) {
        return [envKeyName.trim()];
      }
      const method = String((health.auth && health.auth.method) || "");
      const missingEnvMatch = method.match(/^missing-env:([A-Za-z_][A-Za-z0-9_]{0,127})$/);
      if (missingEnvMatch) {
        return [missingEnvMatch[1]];
      }
      if (method === "env:OPENAI_API_KEY") {
        return ["OPENAI_API_KEY"];
      }
    } catch {
      // Non-fatal
    } finally {
      if (timer) clearTimeout(timer);
    }
    return [];
  }

  /**
   * Inspect one DSH profile directory.
   * @param {string} profilesRoot
   * @param {string} name
   * @param {string | null} dshVersion
   */
  function inspectSingleProfile(profilesRoot, name, dshVersion) {
    const dir = path.join(profilesRoot, name);
    const patchPath = path.join(dir, "cordis.patch.yml");
    const packageJsonPath = path.join(dir, "package.json");
    const isDesktopProfile = isDesktopProfileName(name, platform);

    let symlinkBlocked = false;
    let patchStat = null;
    try {
      assertWithinRootNoSymlink(profilesRoot, dir, platform);
      patchStat = assertRegularFileOrMissing(patchPath, "cordis.patch.yml");
      assertRegularFileOrMissing(packageJsonPath, "package.json");
    } catch {
      symlinkBlocked = true;
    }

    const pkgInfo = symlinkBlocked
      ? { installed: false, version: null, symlinkBlocked: true }
      : readProfileMcpClient(packageJsonPath);
    if (pkgInfo.symlinkBlocked) symlinkBlocked = true;

    const mcpClientVersionMatches = dshVersion
      ? isMatchingDshClientVersion(pkgInfo.version, dshVersion)
      : pkgInfo.installed;

    let patchRaw = "";
    let patchExists = false;
    if (!symlinkBlocked && patchStat) {
      try {
        patchRaw = fs.readFileSync(patchPath, "utf8");
        patchExists = true;
      } catch {
        // Unreadable treated as absent
      }
    }
    const patchState = parseDshPatchState(patchRaw);
    const dataDirMatches =
      !dataDir ||
      Boolean(
        patchState.configuredDataDir &&
        normalizePathForCompare(patchState.configuredDataDir, platform) ===
          normalizePathForCompare(dataDir, platform)
      );

    /** @type {"configured" | "needs_update" | "manual" | "malformed" | "blocked" | "unconfigured"} */
    let status = "unconfigured";
    if (symlinkBlocked) status = "blocked";
    else if (patchState.malformedMarkers) status = "malformed";
    else if (patchState.hasManualEntry) status = "manual";
    else if (patchState.hasManagedBlock) {
      status = pkgInfo.installed && mcpClientVersionMatches && dataDirMatches ? "configured" : "needs_update";
    }

    return {
      name,
      dir,
      patchPath,
      patchExists,
      packageJsonPath,
      isDesktopProfile,
      symlinkBlocked,
      mcpClientInstalled: pkgInfo.installed,
      mcpClientVersion: pkgInfo.version,
      mcpClientVersionMatches,
      hasManagedBlock: patchState.hasManagedBlock,
      hasManualEntry: patchState.hasManualEntry,
      malformedMarkers: patchState.malformedMarkers,
      configuredMode: patchState.configuredMode,
      configuredDataDir: patchState.configuredDataDir,
      configuredEnvKeys: patchState.configuredEnvKeys,
      dataDirMatches,
      status,
    };
  }

  /**
   * Inspect local DSH CLI, profiles, MCP client status, and generate preview YAML.
   * @param {{
   *   launchMode?: "local" | "npx" | "",
   *   envKeys?: string[],
   *   deadlineMs?: number,
   *   cachedCli?: { dshInstalled: boolean, dshBinary: string | null, dshBinarySource: string, dshVersion: string | null, dshVersionError: string | null },
   *   cachedRecommendedEnvKeys?: string[],
   * }} [params]
   */
  async function inspect(params = {}) {
    const dshHome = resolveDshHome({ env, homeDir });
    const dshHomeStat = lstatOrNull(dshHome);
    const dshHomeSymlinkBlocked = Boolean(dshHomeStat && (dshHomeStat.isSymbolicLink() || !dshHomeStat.isDirectory()));
    const dshHomeExists = Boolean(dshHomeStat && dshHomeStat.isDirectory() && !dshHomeStat.isSymbolicLink());
    const profilesRoot = path.join(dshHome, "profiles");

    let dshInstalled = false;
    let dshBinary = null;
    let dshBinarySource = "none";
    let dshVersion = null;
    let dshVersionError = null;

    if (params.cachedCli) {
      dshInstalled = params.cachedCli.dshInstalled;
      dshBinary = params.cachedCli.dshBinary;
      dshBinarySource = params.cachedCli.dshBinarySource;
      dshVersion = params.cachedCli.dshVersion;
      dshVersionError = params.cachedCli.dshVersionError;
    } else {
      let bin = resolveDshBinary({ env, platform });
      if (!bin.ok && bin.source === "none") bin = await findDesktopCli(params.deadlineMs) || bin;
      dshInstalled = Boolean(bin.ok && bin.executable);
      dshBinary = bin.executable;
      dshBinarySource = bin.source;
      if (bin.ok && bin.executable) {
        const verTimeout =
          typeof params.deadlineMs === "number"
            ? Math.max(100, Math.min(15000, params.deadlineMs - Date.now()))
            : 15000;
        if (typeof params.deadlineMs === "number" && params.deadlineMs - Date.now() <= 100) {
          dshVersionError = "Skipped dsh --version check due to exhausted deadline.";
        } else {
          const verRes = await runCmd(bin.executable, ["--version"], { timeoutMs: verTimeout, env, platform });
          if (verRes.ok) {
            dshVersion = parseDshVersion(verRes.stdout, verRes.stderr);
            if (!dshVersion) {
              dshVersionError = `Unable to parse version from "dsh --version" output: ${stripAnsi(verRes.stdout || verRes.stderr).trim()}`;
            }
          } else {
            dshVersionError = verRes.error || "Failed to execute dsh --version";
          }
        }
      } else {
        dshVersionError = bin.reason || null;
      }
    }

    /** @type {string[]} */
    let profileNames = [];
    if (!dshHomeSymlinkBlocked) {
      const profilesRootStat = lstatOrNull(profilesRoot);
      if (profilesRootStat && !profilesRootStat.isSymbolicLink() && profilesRootStat.isDirectory()) {
        try {
          const entries = fs.readdirSync(profilesRoot, { withFileTypes: true });
          profileNames = sortProfileNames(
            entries
              .filter((e) => e.isDirectory() && !e.isSymbolicLink() && isValidProfileName(e.name))
              .map((e) => e.name)
          );
        } catch {
          profileNames = [];
        }
      }
    }

    const profiles = profileNames.map((name) => inspectSingleProfile(profilesRoot, name, dshVersion));
    const recommendedEnvKeys = Array.isArray(params.cachedRecommendedEnvKeys)
      ? params.cachedRecommendedEnvKeys.slice()
      : await detectRecommendedEnvKeys(params.deadlineMs);

    const requestedEnvKeys = normalizeEnvKeys(params.envKeys);
    let previewSpec;
    try {
      previewSpec = resolveLaunchSpec({
        launchMode: params.launchMode,
        serverScriptPath,
        dataDir,
        nodeExecPath,
      });
    } catch {
      previewSpec = resolveLaunchSpec({
        launchMode: "npx",
        serverScriptPath,
        dataDir,
        nodeExecPath,
      });
    }
    const previewYaml = buildDshManagedBlock({
      launchMode: previewSpec.mode,
      serverScriptPath,
      dataDir,
      nodeExecPath,
      envKeys: requestedEnvKeys,
      includeMarkers: false,
    });

    const collabEnabled = Boolean(store && store.getSettings && store.getSettings().collaborationEnabled);

    return {
      dshInstalled,
      dshBinary,
      dshBinarySource,
      dshVersion,
      dshVersionError,
      dshHome,
      dshHomeExists,
      dshHomeSymlinkBlocked,
      dataDir,
      defaultLaunchMode: previewSpec.defaultLaunchMode,
      activeLaunchMode: previewSpec.mode,
      localLaunchAvailable: previewSpec.localAvailable,
      localCommand: previewSpec.localCommand,
      localServerScript: previewSpec.localServerScript,
      recommendedEnvKeys,
      collabEnabled,
      profiles,
      suggestedProfiles: profileNames.length > 0 ? profileNames : ["tui"],
      previewYaml,
    };
  }

  /**
   * Automatically install `@deepseek-ai/dsh-mcp-client` and patch `cordis.patch.yml` for selected profiles.
   * @param {{
   *   profiles: string[],
   *   launchMode?: "local" | "npx" | "",
   *   envKeys?: string[],
   *   enableCollabMode?: boolean,
   *   skipPluginInstall?: boolean,
   * }} params
   */
  async function install(params) {
    const targetProfiles = normalizeProfileList(params && params.profiles, platform);
    const envKeys = normalizeEnvKeys(params && params.envKeys);
    const launchSpec = resolveLaunchSpec({
      launchMode: params && params.launchMode,
      serverScriptPath,
      dataDir,
      nodeExecPath,
    });
    const managedBlock = buildDshManagedBlock({
      launchMode: launchSpec.mode,
      serverScriptPath,
      dataDir,
      nodeExecPath,
      envKeys,
      includeMarkers: true,
    });
    const skipPluginInstall = Boolean(params && params.skipPluginInstall);
    const enableCollabMode = Boolean(params && params.enableCollabMode);
    const dshHome = resolveDshHome({ env, homeDir });
    const totalDeadline = Date.now() + installTotalTimeoutMs;

    return serializeMutation(dshHome, "dsh-install", totalDeadline, async () => {
      const before = await inspect({ launchMode: launchSpec.mode, envKeys, deadlineMs: totalDeadline });
      const profilesRoot = path.join(before.dshHome, "profiles");
      const results = [];

      for (const profile of targetProfiles) {
        const profileDir = path.join(profilesRoot, profile);
        const patchPath = path.join(profileDir, "cordis.patch.yml");
        const packageJsonPath = path.join(profileDir, "package.json");
        const backupPath = `${patchPath}.bak-codex-conductor`;
        const lockPath = `${patchPath}.lock`;
        const isDesktopProfile = isDesktopProfileName(profile, platform);

        /** @type {any} */
        const item = {
          profile,
          ok: false,
          isDesktopProfile,
          patchPath,
          backupPath: null,
          pluginAction: "none",
          patchAction: "none",
          verified: "none",
          verifyDetail: "",
          warnings: [],
          error: null,
        };

        try {
          const remainingMs = totalDeadline - Date.now();
          if (remainingMs <= 100) {
            throw new Error(`Exceeded overall DSH auto-setup time budget (${Math.round(installTotalTimeoutMs / 1000)}s).`);
          }

          // Guard against symlinks (including dangling links) consistently on home, profiles root, profile dir, package.json, patch, and backup.
          assertSafeDshContainers(before.dshHome, profilesRoot, profileDir);
          assertRegularFileOrMissing(packageJsonPath, "package.json");
          assertRegularFileOrMissing(backupPath, "backup file");
          const prePatchStat = assertRegularFileOrMissing(patchPath, "cordis.patch.yml");

          // Check manual conflict / malformed markers / unsupported YAML root BEFORE running pnpm add.
          if (prePatchStat) {
            const existingPreview = fs.readFileSync(patchPath, "utf8");
            upsertManagedBlock(existingPreview, managedBlock);
          }

          // Step A: Ensure @deepseek-ai/dsh-mcp-client@<dsh-version> is installed.
          if (skipPluginInstall) {
            item.pluginAction = "skipped";
          } else {
            if (!before.dshInstalled || !before.dshBinary) {
              item.pluginAction = "failed";
              throw new Error(before.dshVersionError || "dsh CLI is not installed or not on PATH.");
            }
            if (!before.dshVersion) {
              item.pluginAction = "failed";
              throw new Error(before.dshVersionError || "Could not determine dsh --version.");
            }
            const existingPkg = readProfileMcpClient(packageJsonPath);
            if (existingPkg.symlinkBlocked) {
              item.pluginAction = "failed";
              throw new Error(`Refusing symlinked profile metadata: ${packageJsonPath}`);
            }
            if (existingPkg.installed && isMatchingDshClientVersion(existingPkg.version, before.dshVersion)) {
              item.pluginAction = "already_installed";
            } else {
              const pkgSpec = `${DSH_MCP_CLIENT_PKG}@${before.dshVersion}`;
              const budgetLeft = totalDeadline - Date.now();
              if (budgetLeft <= 100) {
                item.pluginAction = "failed";
                throw new Error(`Exceeded overall DSH auto-setup time budget before installing ${pkgSpec}.`);
              }
              const pluginTimeout = Math.min(120000, budgetLeft);
              const addRes = await runCmd(
                before.dshBinary,
                ["plugin", "--profile", profile, "add", pkgSpec],
                { timeoutMs: pluginTimeout, env, platform }
              );
              if (!addRes.ok) {
                item.pluginAction = "failed";
                const detail = stripAnsi((addRes.stderr || addRes.stdout || addRes.error || "").trim());
                throw new Error(`Failed to install ${pkgSpec} for profile "${profile}": ${detail || "exit " + addRes.code}`);
              }
              item.pluginAction = "installed";
            }
          }

          // Step B: Safely patch cordis.patch.yml under an exclusive file lock while preserving POSIX permissions.
          assertSafeDshContainers(before.dshHome, profilesRoot, profileDir);
          if (!lstatOrNull(profilesRoot)) {
            fs.mkdirSync(profilesRoot, { recursive: true });
          }
          if (!lstatOrNull(profileDir)) {
            fs.mkdirSync(profileDir, { recursive: true });
          }
          assertWithinRootNoSymlink(profilesRoot, profileDir, platform);

          const patchLockBudget = totalDeadline - Date.now();
          if (patchLockBudget <= 50) {
            throw new Error("Exceeded overall DSH auto-setup time budget before patching cordis.patch.yml.");
          }
          withFileLockSync(
            lockPath,
            () => {
              const patchStat = assertRegularFileOrMissing(patchPath, "cordis.patch.yml");
              let existingContent = null;
              let existingMode;
              if (patchStat) {
                existingContent = fs.readFileSync(patchPath, "utf8");
                existingMode = patchStat.mode & 0o777;
              }

              const upserted = upsertManagedBlock(existingContent, managedBlock);

              if (upserted.changed) {
                if (existingContent && existingContent.length > 0) {
                  assertRegularFileOrMissing(backupPath, "backup file");
                  const backupMode = existingMode !== undefined ? existingMode & 0o600 : 0o600;
                  atomicWriteFileSync(backupPath, existingContent, {
                    mode: backupMode || 0o600,
                    allowCopyFallback: false,
                  });
                  item.backupPath = backupPath;
                }
                atomicWriteFileSync(patchPath, upserted.content, {
                  ...(existingMode !== undefined ? { mode: existingMode } : {}),
                  allowCopyFallback: false,
                });
              }
              item.patchAction = upserted.action;
            },
            { timeoutMs: Math.min(10000, patchLockBudget), purpose: `dsh-patch:${profile}` }
          );

          // Step C: Verify composed config where supported by DSH CLI.
          if (isDesktopProfile) {
            item.verified = "skipped_desktop";
            item.verifyDetail =
              'Profile "desktop" is managed by the DSH Electron app; restart DSH Desktop to load the updated MCP configuration.';
            item.ok = true;
          } else if (before.dshInstalled && before.dshBinary) {
            const verifyBudget = totalDeadline - Date.now();
            if (verifyBudget <= 100) {
              item.verified = "failed";
              item.verifyDetail = "Skipped verification: overall DSH auto-setup time budget exhausted.";
              item.warnings.push(`Verification failed: ${item.verifyDetail}`);
              item.error = `Verification failed: ${item.verifyDetail}`;
              item.ok = false;
            } else {
              const verifyTimeout = Math.min(15000, verifyBudget);
              const verifyRes = await runCmd(
                before.dshBinary,
                ["--profile", profile, "--dump-config"],
                { timeoutMs: verifyTimeout, env, platform }
              );
              if (verifyRes.ok && String(verifyRes.stdout || "").includes(DSH_MCP_ENTRY_ID)) {
                item.verified = "passed";
                item.verifyDetail = `Verified "${DSH_MCP_ENTRY_ID}" in composed DSH config.`;
                item.ok = true;
              } else {
                item.verified = "failed";
                const detail = stripAnsi((verifyRes.stderr || verifyRes.error || "").trim());
                item.verifyDetail = detail || `dsh --profile ${profile} --dump-config did not include "${DSH_MCP_ENTRY_ID}".`;
                item.warnings.push(`Verification failed: ${item.verifyDetail}`);
                item.error = `Verification failed: ${item.verifyDetail}`;
                item.ok = false;
              }
            }
          } else {
            item.ok = true;
          }
        } catch (err) {
          item.ok = false;
          if (err && /** @type {any} */ (err).code === "EMANUALCONFLICT") {
            item.patchAction = "manual_conflict";
          } else if (item.pluginAction !== "failed") {
            item.patchAction = "failed";
          }
          item.error = err && /** @type {any} */ (err).message ? /** @type {any} */ (err).message : String(err);
        }

        results.push(item);
      }

      const succeededCount = results.filter((r) => r.ok).length;
      let collabUpdated = false;
      let collabError = null;
      if (enableCollabMode && succeededCount > 0 && store && typeof store.getSettings === "function" && typeof store.setCollaborationEnabled === "function") {
        try {
          if (!store.getSettings().collaborationEnabled) {
            store.setCollaborationEnabled(true);
            collabUpdated = true;
          }
        } catch (err) {
          collabError = err && /** @type {any} */ (err).message ? /** @type {any} */ (err).message : String(err);
        }
      }

      const status = await inspect({
        launchMode: launchSpec.mode,
        envKeys,
        deadlineMs: totalDeadline,
        cachedRecommendedEnvKeys: before.recommendedEnvKeys,
        cachedCli: {
          dshInstalled: before.dshInstalled,
          dshBinary: before.dshBinary,
          dshBinarySource: before.dshBinarySource,
          dshVersion: before.dshVersion,
          dshVersionError: before.dshVersionError,
        },
      });
      const allProfilesOk = succeededCount === results.length;
      return {
        ok: allProfilesOk && !collabError,
        partial: (succeededCount > 0 && !allProfilesOk) || (succeededCount > 0 && Boolean(collabError)),
        launchMode: launchSpec.mode,
        envKeys,
        collabEnabled: status.collabEnabled,
        collabUpdated,
        collabError,
        results,
        status,
      };
    });
  }

  /**
   * Remove only Codex Conductor's managed block from `cordis.patch.yml` for selected profiles.
   * Leaves `@deepseek-ai/dsh-mcp-client` and all other DSH configuration untouched.
   * @param {{ profiles: string[] }} params
   */
  async function uninstall(params) {
    const targetProfiles = normalizeProfileList(params && params.profiles, platform);
    const dshHome = resolveDshHome({ env, homeDir });
    const totalDeadline = Date.now() + uninstallTotalTimeoutMs;

    return serializeMutation(dshHome, "dsh-uninstall", totalDeadline, async () => {
      const profilesRoot = path.join(dshHome, "profiles");
      const results = [];

      for (const profile of targetProfiles) {
        const profileDir = path.join(profilesRoot, profile);
        const patchPath = path.join(profileDir, "cordis.patch.yml");
        const backupPath = `${patchPath}.bak-codex-conductor`;
        const lockPath = `${patchPath}.lock`;

        /** @type {any} */
        const item = {
          profile,
          ok: false,
          patchPath,
          backupPath: null,
          patchAction: "none",
          error: null,
        };

        try {
          const remainingMs = totalDeadline - Date.now();
          if (remainingMs <= 50) {
            throw new Error(`Exceeded overall DSH uninstall time budget (${Math.round(uninstallTotalTimeoutMs / 1000)}s).`);
          }
          // Always validate DSH home, profiles root, and profile dir before any short-circuit.
          assertSafeDshContainers(dshHome, profilesRoot, profileDir);
          const patchPreStat = assertRegularFileOrMissing(patchPath, "cordis.patch.yml");
          if (!patchPreStat) {
            item.ok = true;
            item.patchAction = "none";
          } else {
            withFileLockSync(
              lockPath,
              () => {
                const patchStat = assertRegularFileOrMissing(patchPath, "cordis.patch.yml");
                if (!patchStat) {
                  item.patchAction = "none";
                  return;
                }
                const existingMode = patchStat.mode & 0o777;
                const existingContent = fs.readFileSync(patchPath, "utf8");
                const removed = removeManagedBlock(existingContent);
                if (removed.changed) {
                  assertRegularFileOrMissing(backupPath, "backup file");
                  const backupMode = existingMode & 0o600;
                  atomicWriteFileSync(backupPath, existingContent, {
                    mode: backupMode || 0o600,
                    allowCopyFallback: false,
                  });
                  item.backupPath = backupPath;
                  atomicWriteFileSync(patchPath, removed.content, {
                    mode: existingMode,
                    allowCopyFallback: false,
                  });
                }
                item.patchAction = removed.action;
              },
              { timeoutMs: Math.min(10000, remainingMs), purpose: `dsh-uninstall:${profile}` }
            );
            item.ok = true;
          }
        } catch (err) {
          item.ok = false;
          item.patchAction = "failed";
          item.error = err && /** @type {any} */ (err).message ? /** @type {any} */ (err).message : String(err);
        }

        results.push(item);
      }

      const succeededCount = results.filter((r) => r.ok).length;
      const status = await inspect({ deadlineMs: totalDeadline });
      return {
        ok: succeededCount === results.length,
        partial: succeededCount > 0 && succeededCount < results.length,
        results,
        status,
      };
    });
  }

  return {
    inspect,
    install,
    uninstall,
  };
}

module.exports = {
  MANAGED_BLOCK_START,
  MANAGED_BLOCK_END,
  DSH_MCP_CLIENT_PKG,
  DSH_MCP_ENTRY_ID,
  DSH_MCP_SERVER_NAME,
  SAFE_PROFILE_RE,
  SAFE_ENV_KEY_RE,
  SAFE_VERSION_RE,
  stripAnsi,
  isDesktopProfileName,
  isValidProfileName,
  normalizeEnvKeys,
  normalizeProfileList,
  isTransientNpxPath,
  resolveDshHome,
  resolveDshTransactionLockPath,
  resolveDshBinary,
  buildWindowsCmdShimLine,
  defaultRunDshCommand,
  resolveLaunchSpec,
  buildDshManagedBlock,
  parseDshPatchState,
  upsertManagedBlock,
  removeManagedBlock,
  parseDshVersion,
  isMatchingDshClientVersion,
  createDshSetupManager,
};
