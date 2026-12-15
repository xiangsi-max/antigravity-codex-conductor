// @ts-check
"use strict";

const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/**
 * Non-invasively probe whether a local TCP port is listening.
 * Never sends HTTP traffic or touches credentials.
 * @param {string} host
 * @param {number} port
 * @param {number} [timeoutMs]
 * @returns {Promise<boolean>}
 */
function probeLocalTcpPort(host, port, timeoutMs = 250) {
  return new Promise((resolve) => {
    if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) {
      resolve(false);
      return;
    }
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    const socket = net.createConnection({ host, port });
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => {
      socket.destroy();
      finish(true);
    });
    socket.once("timeout", () => {
      socket.destroy();
      finish(false);
    });
    socket.once("error", () => {
      socket.destroy();
      finish(false);
    });
  });
}

/**
 * Extract `CODEX_CLI_PATH = '...'` (or double-quoted) from `~/.codex/config.toml`
 * without inspecting or returning any other configuration fields.
 * @param {string} tomlText
 * @returns {string}
 */
function parseConfigTomlCodexPath(tomlText) {
  if (!tomlText || typeof tomlText !== "string") return "";
  const lines = tomlText.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^CODEX_CLI_PATH\s*=\s*(['"])(.*?)\1/);
    if (m && m[2]) {
      return m[2].trim();
    }
  }
  return "";
}

/**
 * Strip inline TOML comments outside quotes and unquote a scalar value.
 * @param {string} rawVal
 * @returns {string}
 */
function stripTomlCommentOutsideQuotes(rawLine) {
  let quote = "";
  let escaped = false;
  for (let i = 0; i < rawLine.length; i += 1) {
    const ch = rawLine[i];
    if (quote) {
      if (quote === '"' && escaped) {
        escaped = false;
      } else if (quote === '"' && ch === "\\") {
        escaped = true;
      } else if (ch === quote) {
        quote = "";
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "#") {
      return rawLine.slice(0, i);
    }
  }
  return rawLine;
}

function stripTomlQuotesAndComment(rawVal) {
  const s = stripTomlCommentOutsideQuotes(String(rawVal || "")).trim();
  if (!s) return "";
  const quoted = s.match(/^(['"])(.*)\1$/);
  if (quoted) return quoted[2].trim();
  return s;
}

/**
 * Inspect structural auth/provider metadata in `~/.codex/config.toml`
 * (e.g. CC Switch custom `model_provider` entries) without ever returning secrets.
 * @param {string} tomlText
 * @returns {{
 *   activeProvider: string,
 *   hasCustomBaseUrl: boolean,
 *   providers: Record<string, {
 *     hasBaseUrl: boolean,
 *     hasBearerToken: boolean,
 *     envKeyName: string,
 *     hasAuthHeaders: boolean,
 *     requiresOpenAiAuth: boolean,
 *     requiresOpenAiAuthExplicit: boolean | null,
 *   }>
 * }}
 */
function parseConfigTomlAuthSummary(tomlText) {
  /** @type {Record<string, { hasBaseUrl: boolean, hasBearerToken: boolean, envKeyName: string, hasAuthHeaders: boolean, requiresOpenAiAuth: boolean, requiresOpenAiAuthExplicit: boolean | null, endpointType: "unknown" | "local-loopback" | "remote", localHost: string | null, localPort: number | null }>} */
  const providers = Object.create(null);
  let activeProvider = "";
  let hasCustomBaseUrl = false;

  if (!tomlText || typeof tomlText !== "string") {
    return { activeProvider, hasCustomBaseUrl, providers: {} };
  }

  let section = "";
  const ensureProvider = (name) => {
    if (!Object.prototype.hasOwnProperty.call(providers, name)) {
      providers[name] = {
        hasBaseUrl: false,
        hasBearerToken: false,
        envKeyName: "",
        hasAuthHeaders: false,
        envHttpHeaderKeys: [],
        requiresOpenAiAuth: false,
        requiresOpenAiAuthExplicit: null,
        endpointType: "unknown",
        localHost: null,
        localPort: null,
      };
    }
    return providers[name];
  };

  for (const rawLine of tomlText.split(/\r?\n/)) {
    const line = stripTomlCommentOutsideQuotes(rawLine).trim();
    if (!line) continue;

    const secMatch = line.match(/^\[(.+)\]$/);
    if (secMatch) {
      section = secMatch[1].trim();
      continue;
    }

    const kvMatch = line.match(/^(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_.-]+))\s*=\s*(.+)$/);
    if (!kvMatch) continue;
    const key = (kvMatch[1] || kvMatch[2] || kvMatch[3] || "").trim();
    const rawRhs = kvMatch[4].trim();
    const val = stripTomlQuotesAndComment(rawRhs);

    if (!section) {
      if (key === "model_provider" && val) {
        activeProvider = val;
      } else if (key === "openai_base_url" && val) {
        hasCustomBaseUrl = true;
      }
      continue;
    }

    const providerMatch = section.match(
      /^model_providers\.(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_-]+))(?:\.(http_headers|env_http_headers))?$/
    );
    if (!providerMatch) continue;
    const providerName = providerMatch[1] || providerMatch[2] || providerMatch[3];
    const subTable = providerMatch[4] || "";
    const entry = ensureProvider(providerName);

    if (subTable === "http_headers") {
      if (val) entry.hasAuthHeaders = true;
      continue;
    }
    if (subTable === "env_http_headers") {
      if (val) entry.envHttpHeaderKeys.push(val);
      continue;
    }

    if (key === "http_headers" && /^\{[^}]*=[^}]*\}$/.test(rawRhs)) {
      entry.hasAuthHeaders = true;
      continue;
    }
    if (key === "env_http_headers" && /^\{[^}]*=[^}]*\}$/.test(rawRhs)) {
      for (const m of rawRhs.matchAll(/=\s*(?:"([^"]+)"|'([^']+)')/g)) {
        const envName = (m[1] || m[2] || "").trim();
        if (envName) entry.envHttpHeaderKeys.push(envName);
      }
      continue;
    }

    if (key === "base_url" && val) {
      entry.hasBaseUrl = true;
      try {
        const u = new URL(val);
        const host = u.hostname.toLowerCase();
        if (LOOPBACK_HOSTS.has(host)) {
          entry.endpointType = "local-loopback";
          entry.localHost = host === "[::1]" ? "::1" : host;
          entry.localPort = u.port ? Number(u.port) : (u.protocol === "https:" ? 443 : 80);
        } else {
          entry.endpointType = "remote";
          entry.localHost = null;
          entry.localPort = null;
        }
      } catch {
        entry.endpointType = "unknown";
      }
    } else if (key === "experimental_bearer_token" && val) {
      entry.hasBearerToken = true;
    } else if (key === "env_key" && val) {
      entry.envKeyName = val;
    } else if (key === "requires_openai_auth") {
      entry.requiresOpenAiAuthExplicit = /^true$/i.test(val);
      entry.requiresOpenAiAuth = entry.requiresOpenAiAuthExplicit;
    }
  }

  return { activeProvider, hasCustomBaseUrl, providers: Object.fromEntries(Object.entries(providers)) };
}

/**
 * Inspect `~/.codex/auth.json` presence and readiness without ever exposing token or key values.
 * @param {string} authJsonPath
 * @param {{ existsSync?: (p: string) => boolean, readFileSync?: (p: string, enc: BufferEncoding) => string }} [opts]
 * @returns {{ exists: boolean, configured: boolean, hasApiKey: boolean, hasTokens: boolean }}
 */
function inspectAuthJsonSummary(authJsonPath, opts = {}) {
  const existsSync = opts.existsSync || fs.existsSync;
  const readFileSync = opts.readFileSync || ((p, enc) => fs.readFileSync(p, enc));
  if (!authJsonPath || !existsSync(authJsonPath)) {
    return { exists: false, configured: false, hasApiKey: false, hasTokens: false };
  }
  try {
    const parsed = JSON.parse(readFileSync(authJsonPath, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { exists: true, configured: false, hasApiKey: false, hasTokens: false };
    }
    const hasOpenAiKey =
      typeof parsed.OPENAI_API_KEY === "string" && parsed.OPENAI_API_KEY.trim().length > 0;
    const hasApiKey = typeof parsed.api_key === "string" && parsed.api_key.trim().length > 0;
    const hasTokens =
      Boolean(parsed.tokens) &&
      typeof parsed.tokens === "object" &&
      Object.keys(parsed.tokens).length > 0;
    const hasStaticApiKey = Boolean(hasOpenAiKey || hasApiKey);
    return {
      exists: true,
      configured: Boolean(hasStaticApiKey || hasTokens),
      hasApiKey: hasStaticApiKey,
      hasTokens,
    };
  } catch {
    return { exists: true, configured: false, hasApiKey: false, hasTokens: false };
  }
}

/**
 * Parse candidate `.exe` paths referenced inside a Windows `.cmd` / `.bat` shim.
 * @param {string} cmdText
 * @param {Record<string, string | undefined>} [env]
 * @returns {string[]}
 */
function parseWindowsCmdShim(cmdText, env = process.env) {
  if (!cmdText || typeof cmdText !== "string") return [];
  const results = [];
  const seen = new Set();

  const expandVars = (raw) =>
    String(raw || "").replace(/%([A-Za-z0-9_]+)%/g, (_, name) => {
      if (Object.prototype.hasOwnProperty.call(env, name) && env[name] !== undefined) {
        return String(env[name]);
      }
      const upper = name.toUpperCase();
      for (const [k, v] of Object.entries(env)) {
        if (k.toUpperCase() === upper && v !== undefined) return String(v);
      }
      return `%${name}%`;
    });

  const quotedMatches = cmdText.matchAll(/"([^"\r\n]*?codex\.exe)"/gi);
  for (const m of quotedMatches) {
    let raw = m[1];
    // Handle `set "CODEX_EXE=C:\...\codex.exe"` by stripping leading `VAR=`
    const eqIdx = raw.indexOf("=");
    if (eqIdx > 0 && /^[A-Za-z0-9_]+$/.test(raw.slice(0, eqIdx).trim())) {
      raw = raw.slice(eqIdx + 1);
    }
    const candidate = expandVars(raw).trim();
    if (candidate && !candidate.includes("%") && !seen.has(candidate)) {
      seen.add(candidate);
      results.push(candidate);
    }
  }

  const unquotedMatches = cmdText.matchAll(/([A-Za-z]:\\[^\s"'\r\n]*?codex\.exe)/gi);
  for (const m of unquotedMatches) {
    const candidate = expandVars(m[1]).trim();
    if (candidate && !candidate.includes("%") && !seen.has(candidate)) {
      seen.add(candidate);
      results.push(candidate);
    }
  }

  return results;
}

/**
 * Resolve WindowsApp store package installations of `OpenAI.Codex_*`.
 * @param {{ programFilesDir?: string, existsSync?: (p: string) => boolean, readdirSync?: (p: string) => string[] }} [opts]
 * @returns {string[]}
 */
function findWindowsAppsCodex(opts = {}) {
  const programFiles = opts.programFilesDir || process.env.ProgramFiles || "C:\\Program Files";
  const windowsApps = path.join(programFiles, "WindowsApps");
  const existsSync = opts.existsSync || fs.existsSync;
  const readdirSync = opts.readdirSync || fs.readdirSync;
  const found = [];
  try {
    const entries = readdirSync(windowsApps);
    const matches = entries
      .filter((name) => /^OpenAI\.Codex_/i.test(name))
      .sort()
      .reverse();
    for (const dirName of matches) {
      const candidate = path.join(windowsApps, dirName, "app", "resources", "codex.exe");
      try {
        if (existsSync(candidate)) found.push(candidate);
      } catch {
        // Ignore restricted permissions
      }
    }
  } catch {
    // WindowsApps may not exist or may restrict directory listing
  }
  return found;
}

/**
 * Scan PATH entries synchronously without spawning a shell.
 * @param {string} pathEnv
 * @param {string[]} names
 * @param {(p: string) => boolean} existsSync
 * @param {typeof path} pathMod
 * @returns {string[]}
 */
function scanPathEntries(pathEnv, names, existsSync, pathMod) {
  if (!pathEnv) return [];
  const sep = pathMod === path.win32 ? ";" : ":";
  const dirs = pathEnv.split(sep).map((s) => s.trim()).filter(Boolean);
  const found = [];
  for (const dir of dirs) {
    for (const name of names) {
      const full = pathMod.join(dir, name);
      try {
        if (existsSync(full)) {
          const stat = fs.statSync ? null : null;
          void stat;
          found.push(full);
        }
      } catch {
        // Ignore unreadable entries
      }
    }
  }
  return found;
}

/**
 * Build spawn specification from a resolved file path.
 * @param {string} targetPath
 * @param {string} source
 * @param {string} platform
 * @param {Record<string, string | undefined>} env
 */
function buildSpawnSpec(targetPath, source, platform, env) {
  const lower = targetPath.toLowerCase();
  if (platform === "win32" && (lower.endsWith(".cmd") || lower.endsWith(".bat"))) {
    return {
      ok: true,
      executable: targetPath,
      spawnCommand: env.ComSpec || env.COMSPEC || "cmd.exe",
      spawnPrefixArgs: ["/d", "/s", "/c", targetPath],
      needsShellFallback: true,
      source,
    };
  }
  return {
    ok: true,
    executable: targetPath,
    spawnCommand: targetPath,
    spawnPrefixArgs: [],
    needsShellFallback: false,
    source,
  };
}

/**
 * Resolve the local Codex CLI binary cleanly across Windows (including `.cmd` shims
 * and WindowsApps `.exe`) and POSIX systems.
 * @param {{
 *   codexPath?: string,
 *   platform?: string,
 *   env?: Record<string, string | undefined>,
 *   homeDir?: string,
 *   existsSync?: (p: string) => boolean,
 *   readFileSync?: (p: string, enc: BufferEncoding) => string,
 *   readdirSync?: (p: string) => string[],
 *   isFile?: (p: string) => boolean,
 * }} [opts]
 */
function resolveCodexBinary(opts = {}) {
  const platform = opts.platform || process.platform;
  const env = opts.env || process.env;
  const homeDir = opts.homeDir || os.homedir();
  const existsSync = opts.existsSync || fs.existsSync;
  const readFileSync = opts.readFileSync || ((p, enc) => fs.readFileSync(p, enc));
  const isFile = opts.isFile || ((p) => {
    try {
      return existsSync(p) && fs.statSync(p).isFile();
    } catch {
      return false;
    }
  });
  const pathMod = platform === "win32" ? path.win32 : path.posix;

  // 1. Explicit override (opts.codexPath or CODEX_PATH)
  const overridePath = (opts.codexPath || env.CODEX_PATH || "").trim();
  if (overridePath) {
    if (isFile(overridePath)) {
      return buildSpawnSpec(
        overridePath,
        opts.codexPath ? "option:codexPath" : "env:CODEX_PATH",
        platform,
        env
      );
    }
    return {
      ok: false,
      executable: "",
      spawnCommand: "",
      spawnPrefixArgs: [],
      needsShellFallback: false,
      source: opts.codexPath ? "option:codexPath" : "env:CODEX_PATH",
      error: `Configured Codex binary does not exist: ${overridePath}`,
    };
  }

  if (platform === "win32") {
    // 2a. Check ~/.codex/config.toml for CODEX_CLI_PATH (read only that key)
    const configTomlPath = pathMod.join(homeDir, ".codex", "config.toml");
    try {
      if (isFile(configTomlPath)) {
        const cliPath = parseConfigTomlCodexPath(readFileSync(configTomlPath, "utf8"));
        if (cliPath && isFile(cliPath)) {
          return buildSpawnSpec(cliPath, "config.toml:CODEX_CLI_PATH", platform, env);
        }
      }
    } catch {
      // Ignore unreadable config.toml
    }

    // 2b. Scan PATH for codex.exe first, then codex.cmd / codex.bat / codex
    const pathEnv = env.PATH || env.Path || "";
    const pathMatches = scanPathEntries(
      pathEnv,
      ["codex.exe", "codex.cmd", "codex.bat", "codex"],
      isFile,
      pathMod
    );

    const directExe = pathMatches.find((p) => p.toLowerCase().endsWith(".exe"));
    if (directExe) {
      return buildSpawnSpec(directExe, "PATH:exe", platform, env);
    }

    // If a .cmd shim is found on PATH, try resolving its underlying codex.exe first
    let fallbackCmd = "";
    for (const candidate of pathMatches) {
      const lower = candidate.toLowerCase();
      if (lower.endsWith(".cmd") || lower.endsWith(".bat")) {
        if (!fallbackCmd) fallbackCmd = candidate;
        try {
          const text = readFileSync(candidate, "utf8");
          const exeCandidates = parseWindowsCmdShim(text, env);
          for (const exe of exeCandidates) {
            if (isFile(exe)) {
              return buildSpawnSpec(exe, `cmd-shim:${pathMod.basename(candidate)}`, platform, env);
            }
          }
        } catch {
          // Ignore shim read errors
        }
      }
    }

    // 2c. Check WindowsApps and ~/.codex/.sandbox-bin/codex.exe
    const windowsAppMatches = findWindowsAppsCodex({
      programFilesDir: env.ProgramFiles,
      existsSync: isFile,
      readdirSync: opts.readdirSync,
    });
    if (windowsAppMatches.length > 0) {
      return buildSpawnSpec(windowsAppMatches[0], "WindowsApps", platform, env);
    }

    const sandboxExe = pathMod.join(homeDir, ".codex", ".sandbox-bin", "codex.exe");
    if (isFile(sandboxExe)) {
      return buildSpawnSpec(sandboxExe, "sandbox-bin", platform, env);
    }

    // 2d. Last resort on Windows: use .cmd via cmd.exe /d /s /c
    if (fallbackCmd) {
      return buildSpawnSpec(fallbackCmd, "PATH:cmd-fallback", platform, env);
    }

    return {
      ok: false,
      executable: "",
      spawnCommand: "",
      spawnPrefixArgs: [],
      needsShellFallback: false,
      source: "none",
      error: "Codex CLI not found. Install Codex CLI or set CODEX_PATH.",
    };
  }

  // 3. POSIX resolution (macOS / Linux)
  const pathEnv = env.PATH || "";
  const posixMatches = scanPathEntries(pathEnv, ["codex"], isFile, pathMod);
  if (posixMatches.length > 0) {
    return buildSpawnSpec(posixMatches[0], "PATH", platform, env);
  }
  const commonPosixPaths = [
    "/opt/homebrew/bin/codex",
    "/usr/local/bin/codex",
    pathMod.join(homeDir, ".local", "bin", "codex"),
    pathMod.join(homeDir, ".npm-global", "bin", "codex"),
  ];
  for (const p of commonPosixPaths) {
    if (isFile(p)) {
      return buildSpawnSpec(p, "well-known-path", platform, env);
    }
  }

  return {
    ok: false,
    executable: "",
    spawnCommand: "",
    spawnPrefixArgs: [],
    needsShellFallback: false,
    source: "none",
    error: "Codex CLI not found on PATH. Install Codex CLI or set CODEX_PATH.",
  };
}

/**
 * Run a short command and capture stdout/stderr without throwing.
 * @param {string} command
 * @param {string[]} args
 * @param {{ timeoutMs?: number, execFileFn?: typeof execFile, cwd?: string }} [opts]
 * @returns {Promise<{ exitCode: number, stdout: string, stderr: string, error?: string }>}
 */
function runShortCommand(command, args, opts = {}) {
  const execFn = opts.execFileFn || execFile;
  const timeoutMs = opts.timeoutMs || 6000;
  return new Promise((resolve) => {
    execFn(
      command,
      args,
      {
        cwd: opts.cwd,
        timeout: timeoutMs,
        maxBuffer: 512 * 1024,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        const out = String(stdout || "").trim();
        const errOut = String(stderr || "").trim();
        if (err) {
          const code = typeof err.code === "number" ? err.code : 1;
          resolve({
            exitCode: code,
            stdout: out,
            stderr: errOut,
            error: err.message || String(err),
          });
          return;
        }
        resolve({ exitCode: 0, stdout: out, stderr: errOut });
      }
    );
  });
}

/**
 * Inspect local Codex binary, capabilities, auth status, and git availability.
 * Never exposes secret values.
 * @param {{
 *   codexPath?: string,
 *   platform?: string,
 *   env?: Record<string, string | undefined>,
 *   execFileFn?: typeof execFile,
 *   resolver?: (opts?: any) => any,
 *   preferredProvider?: string,
 * }} [opts]
 */
async function inspectCodexHealth(opts = {}) {
  const env = opts.env || process.env;
  const platform = opts.platform || process.platform;
  const homeDir = opts.homeDir || os.homedir();
  const existsSync = opts.existsSync || fs.existsSync;
  const readFileSync = opts.readFileSync || ((p, enc) => fs.readFileSync(p, enc));
  const binary = opts.resolver ? opts.resolver(opts) : resolveCodexBinary(opts);
  const execFn = opts.execFileFn || execFile;
  const hasEnvironmentValue = (name) => {
    if (!name) return false;
    if (Object.prototype.hasOwnProperty.call(env, name)) return Boolean(String(env[name] ?? "").trim());
    if (platform === "win32") {
      const wanted = String(name).toLowerCase();
      const matched = Object.keys(env).find((key) => key.toLowerCase() === wanted);
      return Boolean(matched && String(env[matched] ?? "").trim());
    }
    return false;
  };
  const hasOpenAiApiKey = hasEnvironmentValue("OPENAI_API_KEY");

  const codexHome = opts.codexHome || env.CODEX_HOME || path.join(homeDir, ".codex");
  const configTomlPath = path.join(codexHome, "config.toml");
  const authJsonPath = path.join(codexHome, "auth.json");

  let configAuth = { activeProvider: "", hasCustomBaseUrl: false, providers: /** @type {Record<string, any>} */ ({}) };
  try {
    if (existsSync(configTomlPath)) {
      configAuth = parseConfigTomlAuthSummary(readFileSync(configTomlPath, "utf8"));
    }
  } catch {
    // Ignore unreadable config.toml
  }
  const authJson = inspectAuthJsonSummary(authJsonPath, { existsSync, readFileSync });
  const getConfigProvider = (name) =>
    name && Object.prototype.hasOwnProperty.call(configAuth.providers, name)
      ? configAuth.providers[name]
      : null;

  const activeName = configAuth.activeProvider;
  const activeSection = getConfigProvider(activeName);
  const envKeyPresent = Boolean(activeSection?.envKeyName && hasEnvironmentValue(activeSection.envKeyName));
  const officialAuthWithoutCli = Boolean(authJson.configured || hasOpenAiApiKey);
  const BUILT_IN_LOCAL_PROVIDERS = new Set(["ollama", "lmstudio"]);
  const hasEnvHeaderAuth = (section) =>
    Boolean(
      section &&
        Array.isArray(section.envHttpHeaderKeys) &&
        section.envHttpHeaderKeys.some((envName) => hasEnvironmentValue(envName))
    );
  const isCustomProviderConfigured = (section, allowCliLogin = false, cliLoggedIn = false, providerName = "") => {
    if (!section) return false;
    if (section.envKeyName) return hasEnvironmentValue(section.envKeyName);
    if (section.hasBearerToken || section.hasAuthHeaders || hasEnvHeaderAuth(section)) return true;
    const effectiveRequiresOpenAiAuth = section.requiresOpenAiAuthExplicit !== null
      ? section.requiresOpenAiAuthExplicit
      : providerName === "openai";
    if (effectiveRequiresOpenAiAuth) {
      return Boolean(authJson.configured || hasOpenAiApiKey || (allowCliLogin && cliLoggedIn));
    }
    if (BUILT_IN_LOCAL_PROVIDERS.has(providerName)) return true;
    if (section.hasBaseUrl) return Boolean(authJson.hasApiKey || hasOpenAiApiKey);
    return false;
  };
  const customProviderConfigured = isCustomProviderConfigured(activeSection, false, false, activeName);

  const tcpProbeFn = opts.tcpProbeFn || probeLocalTcpPort;
  const providerProfiles = await Promise.all(
    Object.entries(configAuth.providers).map(async ([name, sec]) => {
      const secConfigured = isCustomProviderConfigured(sec, false, false, name);
      const localListening =
        sec.endpointType === "local-loopback" && sec.localHost && sec.localPort
          ? await tcpProbeFn(sec.localHost, sec.localPort, 250)
          : null;
      return {
        name,
        isActiveInConfig: name === activeName,
        configured: secConfigured,
        endpointType: sec.endpointType || "unknown",
        localPort: sec.localPort || null,
        localListening,
        requiresOpenAiAuth: sec.requiresOpenAiAuthExplicit !== null ? sec.requiresOpenAiAuthExplicit : name === "openai",
        envKeyName: sec.envKeyName || null,
        envKeyPresent: Boolean(sec.envKeyName && hasEnvironmentValue(sec.envKeyName)),
        hasBearerToken: Boolean(sec.hasBearerToken),
      };
    })
  );
  const requestedProvider = typeof opts.preferredProvider === "string" ? opts.preferredProvider.trim() : "";
  const hasExplicitProvider = Boolean(requestedProvider && requestedProvider.toLowerCase() !== "auto");
  const effectiveName = hasExplicitProvider ? requestedProvider : activeName;
  const effectiveSection = getConfigProvider(effectiveName);
  const effectiveProfile = providerProfiles.find((p) => p.name === effectiveName) || null;
  const missingEffectiveProvider = Boolean(effectiveName && effectiveName !== "openai" && !BUILT_IN_LOCAL_PROVIDERS.has(effectiveName) && !effectiveSection);
  const effectiveMissingEnvKey = Boolean(effectiveSection?.envKeyName && !hasEnvironmentValue(effectiveSection.envKeyName));

  const customProvider = {
    activeProvider: activeName || null,
    effectiveProvider: effectiveName || null,
    configured: customProviderConfigured,
    availableProviders: Object.keys(configAuth.providers),
    providers: providerProfiles,
    hasBaseUrl: Boolean(activeSection?.hasBaseUrl || configAuth.hasCustomBaseUrl),
    hasBearerToken: Boolean(activeSection?.hasBearerToken),
    hasAuthHeaders: Boolean(activeSection?.hasAuthHeaders || hasEnvHeaderAuth(activeSection)),
    envKeyName: activeSection?.envKeyName || null,
    effectiveEnvKeyName: effectiveSection?.envKeyName || null,
    envKeyPresent,
  };

  const gitRes = await runShortCommand("git", ["--version"], { execFileFn: execFn, timeoutMs: 10000 });
  const git = {
    available: gitRes.exitCode === 0,
    version: gitRes.exitCode === 0 ? gitRes.stdout : "",
  };

  const resolveEffectiveAuth = (cliLoggedIn = false) => {
    if (missingEffectiveProvider) return { configured: false, method: "missing-provider" };
    if (effectiveMissingEnvKey) return { configured: false, method: `missing-env:${effectiveSection.envKeyName}` };
    if (BUILT_IN_LOCAL_PROVIDERS.has(effectiveName) && !effectiveSection) {
      return { configured: true, method: `builtin-local:${effectiveName}` };
    }
    const configured = effectiveSection
      ? isCustomProviderConfigured(effectiveSection, true, cliLoggedIn, effectiveName)
      : Boolean(cliLoggedIn || officialAuthWithoutCli);
    if (!configured) return { configured: false, method: "none" };
    if (effectiveSection && (effectiveName !== "openai" || effectiveSection.envKeyName || effectiveSection.hasBearerToken || effectiveSection.hasAuthHeaders || hasEnvHeaderAuth(effectiveSection))) {
      return { configured: true, method: `custom-provider:${effectiveName}` };
    }
    const method = cliLoggedIn ? "codex-login"
      : authJson.configured ? "auth-json"
        : hasOpenAiApiKey ? "env:OPENAI_API_KEY"
          : `custom-provider:${effectiveName}`;
    return { configured, method };
  };

  if (!binary.ok) {
    const { configured, method } = resolveEffectiveAuth();
    return {
      ok: false,
      platform,
      binary,
      version: "",
      auth: {
        configured,
        method,
        cliLoggedIn: false,
        statusText: "codex binary missing",
        hasOpenAiApiKey,
        authJsonConfigured: authJson.configured,
        customProvider,
      },
      git,
      capabilities: {
        exec: false,
        execReview: false,
        execResume: false,
        execFork: false,
        worktree: false,
        outputSchema: false,
        jsonEvents: false,
        appServer: false,
        queue: false,
      },
      warnings: [binary.error || "Codex CLI not found"],
    };
  }

  const runCodex = (args) =>
    runShortCommand(binary.spawnCommand, [...binary.spawnPrefixArgs, ...args], {
      execFileFn: execFn,
      timeoutMs: 6000,
    });

  const [verRes, rootHelpRes, execHelpRes, loginRes] = await Promise.all([
    runCodex(["--version"]),
    runCodex(["--help"]),
    runCodex(["exec", "--help"]),
    runCodex(["login", "status"]),
  ]);

  const version = verRes.stdout || verRes.stderr || "";
  const rootHelp = `${rootHelpRes.stdout}\n${rootHelpRes.stderr}`;
  const execHelp = `${execHelpRes.stdout}\n${execHelpRes.stderr}`;
  const loginCombined = `${loginRes.stdout} ${loginRes.stderr}`.trim();
  const cliLoggedIn = loginRes.exitCode === 0 && !/not logged in/i.test(loginCombined);

  customProvider.configured = isCustomProviderConfigured(activeSection, true, cliLoggedIn, activeName);
  for (const profile of providerProfiles) {
    profile.configured = isCustomProviderConfigured(getConfigProvider(profile.name), true, cliLoggedIn, profile.name);
  }

  const { configured, method } = resolveEffectiveAuth(cliLoggedIn);

  const capabilities = {
    exec: /\bexec\b/.test(rootHelp) || execHelpRes.exitCode === 0,
    execReview: /\breview\b/.test(execHelp) || /\breview\b/.test(rootHelp),
    execResume: /\bresume\b/.test(execHelp),
    execFork: /\bfork\b/.test(execHelp),
    worktree: /--worktree/.test(execHelp) || /--worktree/.test(rootHelp),
    outputSchema: /--output-schema/.test(execHelp),
    jsonEvents: /--json/.test(execHelp),
    appServer: /\bapp-server\b/.test(rootHelp),
    queue: /\bqueue\b/.test(rootHelp),
  };

  const warnings = [];
  if (binary.needsShellFallback) {
    warnings.push("Resolved Codex via .cmd shim fallback; set CODEX_PATH to codex.exe for fastest startup.");
  }
  if (missingEffectiveProvider) {
    warnings.push(
      `${hasExplicitProvider ? "Preferred provider" : "Configured model_provider"} "${effectiveName}" is not defined in ~/.codex/config.toml. Choose Auto or OpenAI, or add that model_provider profile.`
    );
  } else if (effectiveMissingEnvKey) {
    warnings.push(
      `Provider "${effectiveName}" requires environment variable "${effectiveSection.envKeyName}", but it is not set. Set it before launching Codex or the MCP host.`
    );
  } else if (!configured) {
    warnings.push(
      "No Codex authentication detected. Configure a custom model_provider in ~/.codex/config.toml, set OPENAI_API_KEY / ~/.codex/auth.json, or run codex login."
    );
  }
  if (
    effectiveProfile &&
    effectiveProfile.endpointType === "local-loopback" &&
    effectiveProfile.localListening === false
  ) {
    warnings.push(
      `Local provider "${effectiveName}" (127.0.0.1:${effectiveProfile.localPort}) is not listening right now. Start that local service (e.g. Magpie) or switch provider via codex_set_provider / Codex Conductor console.`
    );
  }
  if (!git.available) {
    warnings.push("Git CLI not detected on PATH; --worktree and diff tools require Git.");
  }

  return {
    ok: verRes.exitCode === 0,
    platform,
    binary,
    version,
    auth: {
      configured,
      method,
      cliLoggedIn,
      statusText: loginCombined || (cliLoggedIn ? "Logged in" : "Unknown"),
      hasOpenAiApiKey,
      authJsonConfigured: authJson.configured,
      customProvider,
    },
    git,
    capabilities,
    warnings,
  };
}

module.exports = {
  resolveCodexBinary,
  inspectCodexHealth,
  parseWindowsCmdShim,
  parseConfigTomlCodexPath,
  parseConfigTomlAuthSummary,
  inspectAuthJsonSummary,
  probeLocalTcpPort,
  findWindowsAppsCodex,
  buildSpawnSpec,
};
