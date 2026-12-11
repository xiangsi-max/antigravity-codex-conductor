"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  resolveCodexBinary,
  parseWindowsCmdShim,
  parseConfigTomlCodexPath,
  parseConfigTomlAuthSummary,
  inspectAuthJsonSummary,
  inspectCodexHealth,
} = require("../src/codex-resolver");

test("parseConfigTomlCodexPath extracts CODEX_CLI_PATH only", () => {
  const sample = [
    "# comment",
    "model = 'o3'",
    "CODEX_CLI_PATH = 'C:\\\\Program Files\\\\Codex\\\\codex.exe'",
    "OPENAI_API_KEY = 'sk-secret-do-not-read'",
  ].join("\n");
  assert.equal(parseConfigTomlCodexPath(sample), "C:\\\\Program Files\\\\Codex\\\\codex.exe");
  assert.equal(parseConfigTomlCodexPath("model = 'o3'"), "");
});

test("parseWindowsCmdShim extracts exe paths and expands %USERPROFILE%", () => {
  const cmd = [
    "@echo off",
    'if exist "%USERPROFILE%\\.codex\\bin\\codex.exe" (',
    '  set "CODEX_EXE=%USERPROFILE%\\.codex\\bin\\codex.exe"',
    ")",
    'if exist "C:\\Tools\\Codex\\codex.exe" (',
    '  set "CODEX_EXE=C:\\Tools\\Codex\\codex.exe"',
    ")",
  ].join("\r\n");

  const paths = parseWindowsCmdShim(cmd, { USERPROFILE: "C:\\Users\\tester" });
  assert.deepEqual(paths, [
    "C:\\Users\\tester\\.codex\\bin\\codex.exe",
    "C:\\Tools\\Codex\\codex.exe",
  ]);
});

test("resolveCodexBinary honors CODEX_PATH override and handles missing binary gracefully", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-res-"));
  try {
    const fakeBin = path.join(tmpDir, process.platform === "win32" ? "codex.exe" : "codex");
    fs.writeFileSync(fakeBin, "mock", "utf8");

    const ok = resolveCodexBinary({ env: { CODEX_PATH: fakeBin } });
    assert.equal(ok.ok, true);
    assert.equal(ok.executable, fakeBin);
    assert.equal(ok.needsShellFallback, false);

    const missing = resolveCodexBinary({ env: { CODEX_PATH: path.join(tmpDir, "missing.exe") } });
    assert.equal(missing.ok, false);
    assert.match(missing.error, /does not exist/i);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("resolveCodexBinary resolves .exe inside Windows .cmd shim without shell fallback", () => {
  const fakeExe = "C:\\MockCodex\\codex.exe";
  const fakeCmd = "C:\\MockBin\\codex.cmd";
  const files = new Set([fakeExe, fakeCmd]);

  const res = resolveCodexBinary({
    platform: "win32",
    homeDir: "C:\\Users\\nobody",
    env: { PATH: "C:\\MockBin", ComSpec: "C:\\Windows\\System32\\cmd.exe" },
    isFile: (p) => files.has(p),
    readFileSync: (p) => {
      if (p === fakeCmd) return `@echo off\r\n"${fakeExe}" %*\r\n`;
      return "";
    },
    readdirSync: () => [],
  });

  assert.equal(res.ok, true);
  assert.equal(res.executable, fakeExe);
  assert.equal(res.spawnCommand, fakeExe);
  assert.equal(res.needsShellFallback, false);
  assert.equal(res.source, "cmd-shim:codex.cmd");
});

test("resolveCodexBinary falls back to cmd.exe when only .cmd exists on Windows", () => {
  const fakeCmd = "C:\\MockBin\\codex.cmd";
  const files = new Set([fakeCmd]);

  const res = resolveCodexBinary({
    platform: "win32",
    homeDir: "C:\\Users\\nobody",
    env: { PATH: "C:\\MockBin", ComSpec: "C:\\Windows\\System32\\cmd.exe" },
    isFile: (p) => files.has(p),
    readFileSync: () => "@echo off\r\necho mock\r\n",
    readdirSync: () => [],
  });

  assert.equal(res.ok, true);
  assert.equal(res.executable, fakeCmd);
  assert.equal(res.needsShellFallback, true);
  assert.deepEqual(res.spawnPrefixArgs, ["/d", "/s", "/c", fakeCmd]);
});

test("parseConfigTomlAuthSummary detects CC Switch provider without leaking secrets", () => {
  const secretToken = "relay-bearer-secret-token-value";
  const toml = [
    'model_provider = "custom"',
    'openai_base_url = "https://relay.example.com/v1"',
    "",
    "[model_providers.custom]",
    'name = "My Relay"',
    'base_url = "https://relay.example.com/v1"',
    `experimental_bearer_token = "${secretToken}"`,
    "",
    "[model_providers.custom.http_headers]",
    'x-relay-auth = "header-secret-value"',
  ].join("\n");

  const summary = parseConfigTomlAuthSummary(toml);
  assert.equal(summary.activeProvider, "custom");
  assert.equal(summary.hasCustomBaseUrl, true);
  assert.equal(summary.providers.custom.hasBaseUrl, true);
  assert.equal(summary.providers.custom.hasBearerToken, true);
  assert.equal(summary.providers.custom.hasAuthHeaders, true);
  assert.ok(!JSON.stringify(summary).includes(secretToken));
  assert.ok(!JSON.stringify(summary).includes("header-secret-value"));
});

test("inspectAuthJsonSummary detects credentials without exposing secret values", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-authjson-"));
  try {
    const authPath = path.join(tmpDir, "auth.json");
    assert.deepEqual(inspectAuthJsonSummary(authPath), { exists: false, configured: false });

    const dummySecret = "dummy-auth-json-key-123456";
    fs.writeFileSync(authPath, JSON.stringify({ OPENAI_API_KEY: dummySecret }), "utf8");
    const res = inspectAuthJsonSummary(authPath);
    assert.deepEqual(res, { exists: true, configured: true });
    assert.ok(!JSON.stringify(res).includes(dummySecret));

    fs.writeFileSync(authPath, JSON.stringify({ OPENAI_API_KEY: "" }), "utf8");
    assert.deepEqual(inspectAuthJsonSummary(authPath), { exists: true, configured: false });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("inspectCodexHealth recognizes custom model_provider even when codex login status is Not logged in", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-health-relay-"));
  try {
    const fakeExe = path.join(tmpDir, "codex.exe");
    fs.writeFileSync(fakeExe, "mock", "utf8");
    const codexHome = path.join(tmpDir, ".codex");
    fs.mkdirSync(codexHome, { recursive: true });
    fs.writeFileSync(
      path.join(codexHome, "config.toml"),
      [
        'model_provider = "custom"',
        "[model_providers.custom]",
        'base_url = "https://relay.example.com/v1"',
        'experimental_bearer_token = "dummy-relay-token"',
      ].join("\n"),
      "utf8"
    );

    const mockExecFile = (cmd, args, _opts, cb) => {
      if (cmd === "git") return cb(null, "git version 2.40.0", "");
      if (args.includes("--version")) return cb(null, "codex-cli 0.174.0-mock", "");
      if (args.includes("login") && args.includes("status")) {
        const err = Object.assign(new Error("Not logged in"), { code: 1 });
        return cb(err, "", "Not logged in");
      }
      return cb(null, "Commands: exec review resume fork --worktree --output-schema --json", "");
    };

    const health = await inspectCodexHealth({
      codexHome,
      env: {},
      execFileFn: mockExecFile,
      resolver: () => ({
        ok: true,
        executable: fakeExe,
        spawnCommand: fakeExe,
        spawnPrefixArgs: [],
        needsShellFallback: false,
        source: "test",
      }),
    });

    assert.equal(health.ok, true);
    assert.equal(health.auth.cliLoggedIn, false);
    assert.equal(health.auth.configured, true);
    assert.equal(health.auth.method, "custom-provider:custom");
    assert.equal(health.auth.customProvider.configured, true);
    assert.equal(health.auth.customProvider.activeProvider, "custom");
    assert.equal(health.warnings.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("parseConfigTomlAuthSummary distinguishes local-loopback vs remote endpoints", () => {
  const toml = [
    'model_provider = "magpie"',
    "[model_providers.magpie]",
    'base_url = "http://127.0.0.1:3425/v1"',
    'experimental_bearer_token = "tok1"',
    "[model_providers.custom]",
    'base_url = "https://relay.example.com/v1"',
    'experimental_bearer_token = "tok2"',
  ].join("\n");
  const summary = parseConfigTomlAuthSummary(toml);
  assert.equal(summary.providers.magpie.endpointType, "local-loopback");
  assert.equal(summary.providers.magpie.localPort, 3425);
  assert.equal(summary.providers.custom.endpointType, "remote");
  assert.equal(summary.providers.custom.localPort, null);
});

test("inspectCodexHealth probes local loopback readiness and warns only when offline", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-local-probe-"));
  try {
    const fakeExe = path.join(tmpDir, "codex.exe");
    fs.writeFileSync(fakeExe, "mock", "utf8");
    const codexHome = path.join(tmpDir, ".codex");
    fs.mkdirSync(codexHome, { recursive: true });
    fs.writeFileSync(
      path.join(codexHome, "config.toml"),
      [
        'model_provider = "magpie"',
        "[model_providers.magpie]",
        'base_url = "http://127.0.0.1:3425/v1"',
        'experimental_bearer_token = "tok1"',
      ].join("\n"),
      "utf8"
    );

    const mockExecFile = (cmd, args, _opts, cb) => {
      if (cmd === "git") return cb(null, "git version 2.40.0", "");
      if (args.includes("--version")) return cb(null, "codex-cli 0.174.0-mock", "");
      if (args.includes("login") && args.includes("status")) {
        return cb(Object.assign(new Error("Not logged in"), { code: 1 }), "", "Not logged in");
      }
      return cb(null, "Commands: exec review resume fork --worktree --output-schema --json", "");
    };
    const resolver = () => ({
      ok: true,
      executable: fakeExe,
      spawnCommand: fakeExe,
      spawnPrefixArgs: [],
      needsShellFallback: false,
      source: "test",
    });

    const offline = await inspectCodexHealth({
      codexHome,
      env: {},
      execFileFn: mockExecFile,
      resolver,
      tcpProbeFn: async () => false,
    });
    assert.equal(offline.auth.customProvider.providers[0].localListening, false);
    assert.ok(offline.warnings.some((w) => w.includes("not listening")));

    const online = await inspectCodexHealth({
      codexHome,
      env: {},
      execFileFn: mockExecFile,
      resolver,
      tcpProbeFn: async () => true,
    });
    assert.equal(online.auth.customProvider.providers[0].localListening, true);
    assert.equal(online.warnings.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("inspectCodexHealth probes local machine codex if installed without throwing", async () => {
  const realBin = resolveCodexBinary();
  if (!realBin.ok) return;
  const health = await inspectCodexHealth();
  assert.equal(health.ok, true);
  assert.match(health.version, /codex/i);
  assert.equal(health.binary.needsShellFallback, false);
});
