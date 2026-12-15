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
    assert.deepEqual(inspectAuthJsonSummary(authPath), { exists: false, configured: false, hasApiKey: false, hasTokens: false });

    const dummySecret = "dummy-auth-json-key-123456";
    fs.writeFileSync(authPath, JSON.stringify({ OPENAI_API_KEY: dummySecret }), "utf8");
    const res = inspectAuthJsonSummary(authPath);
    assert.deepEqual(res, { exists: true, configured: true, hasApiKey: true, hasTokens: false });
    assert.ok(!JSON.stringify(res).includes(dummySecret));

    fs.writeFileSync(authPath, JSON.stringify({ OPENAI_API_KEY: "" }), "utf8");
    assert.deepEqual(inspectAuthJsonSummary(authPath), { exists: true, configured: false, hasApiKey: false, hasTokens: false });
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

test("inspectCodexHealth evaluates warnings and auth for the selected provider", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-health-selected-"));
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
        'experimental_bearer_token = "local-token"',
        "[model_providers.remote]",
        'base_url = "https://relay.example.com/v1"',
        'experimental_bearer_token = "remote-token"',
      ].join("\n"),
      "utf8"
    );
    let loggedIn = false;
    const mockExecFile = (cmd, args, _opts, cb) => {
      if (cmd === "git") return cb(null, "git version 2.40.0", "");
      if (args.includes("--version")) return cb(null, "codex-cli 0.174.0-mock", "");
      if (args.includes("login") && args.includes("status")) {
        if (loggedIn) return cb(null, "Logged in", "");
        return cb(Object.assign(new Error("Not logged in"), { code: 1 }), "", "Not logged in");
      }
      return cb(null, "Commands: exec review resume fork --worktree --output-schema --json", "");
    };
    const common = {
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
      tcpProbeFn: async () => false,
    };

    const openAiWithoutLogin = await inspectCodexHealth({ ...common, preferredProvider: "openai" });
    assert.equal(openAiWithoutLogin.auth.configured, false, "a custom relay token must not authenticate the built-in OpenAI provider");
    assert.ok(openAiWithoutLogin.warnings.some((w) => /No Codex authentication/.test(w)));
    assert.ok(!openAiWithoutLogin.warnings.some((w) => /not listening|magpie/i.test(w)));

    const remote = await inspectCodexHealth({ ...common, preferredProvider: "remote" });
    assert.equal(remote.auth.configured, true);
    assert.equal(remote.auth.method, "custom-provider:remote");
    assert.ok(!remote.warnings.some((w) => /not listening|magpie/i.test(w)));

    const missing = await inspectCodexHealth({ ...common, preferredProvider: "removed" });
    assert.ok(missing.warnings.some((w) => /Preferred provider "removed" is not defined/.test(w)));
    assert.ok(!missing.auth.configured);

    loggedIn = true;
    const openAiLoggedIn = await inspectCodexHealth({ ...common, preferredProvider: "openai" });
    assert.equal(openAiLoggedIn.auth.configured, true);
    assert.equal(openAiLoggedIn.auth.method, "codex-login");
    assert.equal(openAiLoggedIn.warnings.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("inspectCodexHealth requires a custom env_key even when CLI login or auth.json exists", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-health-env-key-"));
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
        'env_key = "CUSTOM_API_KEY"',
        "[model_providers.logged-in]",
        'base_url = "https://logged-in.example.com/v1"',
        "requires_openai_auth = true",
        "[model_providers.no-openai-auth]",
        'base_url = "https://no-openai-auth.example.com/v1"',
      ].join("\n"),
      "utf8"
    );
    fs.writeFileSync(
      path.join(codexHome, "auth.json"),
      JSON.stringify({ tokens: { access_token: "dummy" } }),
      "utf8"
    );
    const mockExecFile = (cmd, args, _opts, cb) => {
      if (cmd === "git") return cb(null, "git version 2.40.0", "");
      if (args.includes("--version")) return cb(null, "codex-cli 0.174.0-mock", "");
      if (args.includes("login") && args.includes("status")) return cb(null, "Logged in", "");
      return cb(null, "Commands: exec review resume fork --worktree --output-schema --json", "");
    };
    const common = {
      codexHome,
      execFileFn: mockExecFile,
      resolver: () => ({
        ok: true,
        executable: fakeExe,
        spawnCommand: fakeExe,
        spawnPrefixArgs: [],
        needsShellFallback: false,
        source: "test",
      }),
      tcpProbeFn: async () => false,
    };

    const missingEnv = await inspectCodexHealth({ ...common, env: {}, preferredProvider: "custom" });
    assert.equal(missingEnv.auth.configured, false);
    assert.equal(missingEnv.auth.method, "missing-env:CUSTOM_API_KEY");
    assert.equal(missingEnv.auth.customProvider.configured, false);
    assert.equal(missingEnv.auth.customProvider.providers.find((p) => p.name === "custom").configured, false);
    assert.ok(missingEnv.warnings.some((w) => /requires environment variable "CUSTOM_API_KEY"/.test(w)));
    assert.ok(!missingEnv.warnings.some((w) => /No Codex authentication/.test(w)));

    const presentEnv = await inspectCodexHealth({
      ...common,
      env: { CUSTOM_API_KEY: "custom-secret" },
      preferredProvider: "custom",
    });
    assert.equal(presentEnv.auth.configured, true);
    assert.equal(presentEnv.auth.method, "custom-provider:custom");
    assert.equal(presentEnv.auth.customProvider.configured, true);
    assert.equal(presentEnv.warnings.length, 0);

    const openai = await inspectCodexHealth({ ...common, env: {}, preferredProvider: "openai" });
    assert.equal(openai.auth.configured, true);
    assert.equal(openai.auth.method, "codex-login");
    assert.ok(!openai.warnings.some((w) => /CUSTOM_API_KEY/.test(w)));

    fs.unlinkSync(path.join(codexHome, "auth.json"));
    const loggedInCustom = await inspectCodexHealth({
      ...common,
      env: {},
      preferredProvider: "logged-in",
    });
    assert.equal(loggedInCustom.auth.configured, true);
    assert.equal(loggedInCustom.auth.method, "custom-provider:logged-in");
    assert.equal(loggedInCustom.auth.customProvider.providers.find((p) => p.name === "logged-in").configured, true);

    const loggedInWithoutFlag = await inspectCodexHealth({
      ...common,
      env: {},
      preferredProvider: "no-openai-auth",
    });
    assert.equal(loggedInWithoutFlag.auth.configured, false);
    assert.equal(loggedInWithoutFlag.auth.method, "none");
    assert.equal(
      loggedInWithoutFlag.auth.customProvider.providers.find((p) => p.name === "no-openai-auth").configured,
      false,
      "providerProfiles.configured must agree that CLI login does not satisfy a custom provider without requires_openai_auth"
    );

    const removed = await inspectCodexHealth({ ...common, env: {}, preferredProvider: "removed" });
    assert.equal(removed.auth.configured, false);
    assert.equal(removed.auth.method, "missing-provider");
    assert.ok(removed.warnings.some((w) => /Preferred provider "removed" is not defined/.test(w)));

    const wrongCase = await inspectCodexHealth({ ...common, env: {}, preferredProvider: "OpenAI" });
    assert.equal(wrongCase.auth.configured, false);
    assert.equal(wrongCase.auth.method, "missing-provider");
    assert.ok(wrongCase.warnings.some((w) => /Preferred provider "OpenAI" is not defined/.test(w)));

    fs.writeFileSync(
      path.join(codexHome, "config.toml"),
      ['model_provider = "removed"', "[model_providers.unused]", 'base_url = "https://unused.example.com/v1"'].join("\n"),
      "utf8"
    );
    const autoMissing = await inspectCodexHealth({ ...common, env: {}, preferredProvider: "auto" });
    assert.equal(autoMissing.auth.configured, false);
    assert.equal(autoMissing.auth.method, "missing-provider");
    assert.ok(autoMissing.warnings.some((w) => /Configured model_provider "removed" is not defined/.test(w)));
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

test("parseConfigTomlAuthSummary safely handles provider names that overlap Object prototype keys", () => {
  const before = Object.prototype.hasBaseUrl;
  const summary = parseConfigTomlAuthSummary(
    [
      'model_provider = "__proto__"',
      "[model_providers.__proto__]",
      'base_url = "http://127.0.0.1:4100/v1"',
      "[model_providers.constructor]",
      'experimental_bearer_token = "token"',
    ].join("\n")
  );
  assert.equal(Object.prototype.hasBaseUrl, before);
  assert.equal(Object.prototype.hasBearerToken, undefined);
  assert.equal(summary.providers.__proto__.localPort, 4100);
  assert.equal(summary.providers.constructor.hasBearerToken, true);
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

async function withProviderHealthFixture(run) {
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), "cc-health-builtins-"));
  try {
    const options = {
      codexHome, env: {},
      resolver: () => ({ ok: true, spawnCommand: "mock-codex", spawnPrefixArgs: [] }),
      execFileFn: (cmd, args, _opts, cb) => {
        if (cmd === "git") return cb(null, "git version mock", "");
        if (args.includes("status")) return cb(null, "Logged in", "");
        if (args.includes("--version")) return cb(null, "codex-cli mock", "");
        return cb(null, "exec app-server", "");
      },
      tcpProbeFn: async () => true,
    };
    await run(options, (toml) => fs.writeFileSync(path.join(codexHome, "config.toml"), toml, "utf8"));
  } finally {
    fs.rmSync(codexHome, { recursive: true, force: true });
  }
}

test("inspectCodexHealth applies built-in OpenAI login semantics to catalog-only tables", async () => {
  await withProviderHealthFixture(async (options, setConfig) => {
    const toml = 'model_provider = "openai"\n[model_providers.openai]\nmodel_catalog_url = "https://example.com/models"';
    setConfig(toml);
    assert.equal(parseConfigTomlAuthSummary(toml).providers.openai.requiresOpenAiAuthExplicit, null);
    for (const preferredProvider of ["auto", "openai"]) {
      const health = await inspectCodexHealth({ ...options, preferredProvider });
      assert.equal(health.auth.configured, true);
      assert.equal(health.auth.method, "codex-login");
      assert.equal(health.auth.customProvider.providers[0].configured, true);
      assert.equal(health.auth.customProvider.providers[0].requiresOpenAiAuth, true);
      assert.deepEqual(health.warnings, []);
    }
    setConfig(toml + '\nrequires_openai_auth = false');
    assert.equal(parseConfigTomlAuthSummary(toml + '\nrequires_openai_auth = false').providers.openai.requiresOpenAiAuthExplicit, false);
    assert.equal((await inspectCodexHealth(options)).auth.configured, false);
    setConfig(toml + '\nenv_key = "OPENAI_CUSTOM_KEY"');
    assert.equal((await inspectCodexHealth(options)).auth.method, "missing-env:OPENAI_CUSTOM_KEY");
  });
});

test("inspectCodexHealth recognizes built-in local providers and respects explicit auth requirements", async () => {
  await withProviderHealthFixture(async (options, setConfig) => {
    const loggedInExec = options.execFileFn;
    options.execFileFn = (cmd, args, opts, cb) => args.includes("status")
      ? cb(new Error("Not logged in"), "", "Not logged in")
      : loggedInExec(cmd, args, opts, cb);
    setConfig('model_provider = "ollama"');
    for (const [preferredProvider, provider] of [["auto", "ollama"], ["lmstudio", "lmstudio"]]) {
      const health = await inspectCodexHealth({ ...options, preferredProvider });
      assert.equal(health.auth.configured, true);
      assert.equal(health.auth.method, "builtin-local:" + provider);
      assert.deepEqual(health.warnings, []);
      const noBinary = await inspectCodexHealth({ ...options, preferredProvider, resolver: () => ({ ok: false }) });
      assert.equal(noBinary.auth.configured, true);
      assert.equal(noBinary.auth.method, "builtin-local:" + provider);
    }
    for (const provider of ["ollama", "lmstudio"]) {
      setConfig(`model_provider = "${provider}"\n[model_providers.${provider}]\nmodel_catalog_url = "http://localhost/models"`);
      assert.equal((await inspectCodexHealth(options)).auth.configured, true);
      setConfig(`model_provider = "${provider}"\n[model_providers.${provider}]\nrequires_openai_auth = true`);
      assert.equal((await inspectCodexHealth(options)).auth.configured, false);
      setConfig(`model_provider = "${provider}"\n[model_providers.${provider}]\nenv_key = "LOCAL_KEY"`);
      assert.equal((await inspectCodexHealth(options)).auth.method, "missing-env:LOCAL_KEY");
    }
  });
});

test("inspectCodexHealth separates static API keys from OAuth tokens for custom base URLs", async () => {
  await withProviderHealthFixture(async (options, setConfig) => {
    setConfig('model_provider = "relay"\n[model_providers.relay]\nbase_url = "https://example.com/v1"');
    const authPath = path.join(options.codexHome, "auth.json");
    fs.writeFileSync(authPath, JSON.stringify({ tokens: { access_token: "oauth-only" } }));
    assert.deepEqual(inspectAuthJsonSummary(authPath), { exists: true, configured: true, hasApiKey: false, hasTokens: true });
    const oauthHealth = await inspectCodexHealth(options);
    assert.equal(oauthHealth.auth.configured, false);
    assert.equal(oauthHealth.auth.customProvider.providers[0].configured, false);
    for (const key of ["OPENAI_API_KEY", "api_key"]) {
      fs.writeFileSync(authPath, JSON.stringify({ [key]: "static-key" }));
      assert.equal((await inspectCodexHealth(options)).auth.configured, true);
    }
  });
});

test("inspectCodexHealth resolves Windows env_key names case-insensitively and reports profile metadata", async () => {
  await withProviderHealthFixture(async (options, setConfig) => {
    setConfig('model_provider = "custom"\n[model_providers.custom]\nenv_key = "CUSTOM_API_KEY"\nexperimental_bearer_token = "bearer"');
    const health = await inspectCodexHealth({ ...options, platform: "win32", env: { custom_api_key: "x" } });
    assert.equal(health.auth.configured, true);
    assert.deepEqual(health.warnings, []);
    const profile = health.auth.customProvider.providers[0];
    assert.equal(profile.envKeyName, "CUSTOM_API_KEY");
    assert.equal(profile.envKeyPresent, true);
    assert.equal(profile.hasBearerToken, true);
    assert.equal((await inspectCodexHealth({ ...options, platform: "linux", env: { custom_api_key: "x" } })).auth.configured, false);
    assert.equal((await inspectCodexHealth({ ...options, platform: "win32", env: { custom_api_key: "x", CUSTOM_API_KEY: "" } })).auth.configured, false);
  });
});

test("parseConfigTomlAuthSummary and inspectCodexHealth support trailing table comments, inline http_headers, and env_http_headers verification", async () => {
  await withProviderHealthFixture(async (options, setConfig) => {
    setConfig([
      'model_provider = "inline-hdr"',
      "[model_providers.inline-hdr] # trailing comment",
      'base_url = "https://relay.example.com/v1"',
      'http_headers = { "X-Api-Key" = "secret-value" }',
      "[model_providers.env-hdr] # env header provider",
      'base_url = "https://env.example.com/v1"',
      'env_http_headers = { "X-Auth" = "RELAY_HDR_TOKEN" }',
    ].join("\n"));

    const inlineHealth = await inspectCodexHealth({ ...options, preferredProvider: "inline-hdr" });
    assert.equal(inlineHealth.auth.configured, true);
    assert.equal(inlineHealth.auth.method, "custom-provider:inline-hdr");

    const envMissing = await inspectCodexHealth({ ...options, env: {}, preferredProvider: "env-hdr" });
    assert.equal(envMissing.auth.configured, false, "unset env_http_headers variable must not count as configured");

    const envPresent = await inspectCodexHealth({ ...options, env: { RELAY_HDR_TOKEN: "tok" }, preferredProvider: "env-hdr" });
    assert.equal(envPresent.auth.configured, true);
    assert.equal(envPresent.auth.method, "custom-provider:env-hdr");

    // Quoted table keys, quoted provider names containing ']', and trailing comments must parse without false positives
    setConfig([
      'model_provider = "comment-fake"',
      "[model_providers.comment-fake]",
      'http_headers = {} # { "X-Auth" = "TOKEN" }',
      'env_http_headers = { "X-Auth" = "MISSING_VAR" } # "X-Other" = "PATH"',
      '[model_providers."foo]bar"] # bracket in quoted provider name',
      'base_url = "https://bracket.example.com/v1"',
      '[model_providers."foo]bar".env_http_headers]',
      '"X-Custom-Auth" = "BRACKET_TOKEN"',
    ].join("\n"));

    const commentFake = await inspectCodexHealth({ ...options, env: { PATH: "/usr/bin" }, preferredProvider: "comment-fake" });
    assert.equal(commentFake.auth.configured, false, "comments after empty inline headers must not authenticate provider");

    const bracketMissing = await inspectCodexHealth({ ...options, env: {}, preferredProvider: "foo]bar" });
    assert.equal(bracketMissing.auth.configured, false);
    assert.notEqual(bracketMissing.auth.method, "missing-provider");

    const bracketPresent = await inspectCodexHealth({ ...options, env: { BRACKET_TOKEN: "secret" }, preferredProvider: "foo]bar" });
    assert.equal(bracketPresent.auth.configured, true);
    assert.equal(bracketPresent.auth.method, "custom-provider:foo]bar");
  });
});
