"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  MANAGED_BLOCK_START,
  MANAGED_BLOCK_END,
  DSH_MCP_CLIENT_PKG,
  DSH_MCP_ENTRY_ID,
  isDesktopProfileName,
  isValidProfileName,
  normalizeEnvKeys,
  normalizeProfileList,
  isTransientNpxPath,
  resolveDshHome,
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
} = require("../src/dsh-setup");
const { withFileLockSync, withFileLockAsync, readLockMetadata } = require("../src/file-lock");

test("Windows DSH inspection finds the bundled CLI only when PATH and explicit overrides are absent", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-desktop-dsh-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const install = path.join(dir, "Desktop App");
  const cli = path.join(install, "resources", "runtime", "cli", "bin", "dsh.cmd");
  fs.mkdirSync(path.dirname(cli), { recursive: true });
  fs.writeFileSync(cli, "");
  const app = path.join(install, "DeepSeek Harness.exe");
  fs.writeFileSync(app, "");
  const env = { SystemRoot: dir, DSH_HOME: path.join(dir, "profiles-home"), PATH: "" };
  const calls = [];
  const manager = createDshSetupManager({
    env, platform: "win32", homeDir: dir,
    runDshCommand: async (bin, args) => {
      calls.push([bin, ...args]);
      if (bin === cli) return { ok: true, stdout: "0.3.0-rc.3" };
      assert.equal(bin, path.join(dir, "System32", "reg.exe"));
      assert.equal(args[0], "query");
      assert.equal(args.at(-1), "InstallLocation");
      return { ok: true, stdout: "    InstallLocation    REG_SZ    " + install + "\r\n" };
    },
  });
  const result = await manager.inspect();
  assert.equal(result.dshBinary, cli);
  assert.equal(result.dshBinarySource, "desktop");
  assert.equal(result.dshVersion, "0.3.0-rc.3");
  assert.deepEqual(calls.at(-1), [cli, "--version"]);
  env.PATH = path.dirname(cli);
  assert.equal((await manager.inspect()).dshBinarySource, "PATH");
  env.PATH = "";
  env.DSH_CLI_PATH = path.join(dir, "missing.cmd");
  calls.length = 0;
  assert.equal((await manager.inspect()).dshInstalled, false);
  assert.equal(calls.length, 0);
  delete env.DSH_CLI_PATH;
  fs.unlinkSync(app);
  assert.equal((await manager.inspect()).dshInstalled, false);
  assert.ok(calls.every(([bin]) => bin !== cli));
});

test("profile name, env key, version, and transient npx validators reject unsafe inputs", () => {
  assert.equal(isValidProfileName("tui"), true);
  assert.equal(isValidProfileName("desktop"), true);
  assert.equal(isValidProfileName("my-profile_1.2"), true);
  assert.equal(isValidProfileName(""), false);
  assert.equal(isValidProfileName(".."), false);
  assert.equal(isValidProfileName("a..b"), false);
  assert.equal(isValidProfileName("../etc"), false);
  assert.equal(isValidProfileName("tui/sub"), false);
  assert.equal(isValidProfileName("-flag"), false);

  assert.deepEqual(normalizeEnvKeys(["OPENAI_API_KEY", " CUSTOM_KEY ", "OPENAI_API_KEY"]), [
    "OPENAI_API_KEY",
    "CUSTOM_KEY",
  ]);
  assert.throws(() => normalizeEnvKeys(["1BAD_KEY"]), /Invalid environment variable name/);
  assert.throws(() => normalizeEnvKeys(["FOO;rm -rf /"]), /Invalid environment variable name/);
  assert.throws(() => normalizeEnvKeys(["A\nB"]), /Invalid environment variable name/);
  assert.throws(() => normalizeEnvKeys(Array.from({ length: 11 }, (_, i) => `K_${i}`)), /maximum 10/);

  assert.throws(() => normalizeProfileList([]), /At least one/);
  assert.throws(() => normalizeProfileList(["../evil"]), /Invalid DSH profile name/);
  assert.deepEqual(normalizeProfileList(["tui", "desktop", "tui"]), ["tui", "desktop"]);

  assert.equal(isTransientNpxPath("C:\\Users\\a\\AppData\\Local\\npm-cache\\_npx\\123\\src\\server.js"), true);
  assert.equal(isTransientNpxPath("/Users/a/.npm/_npx/abc/src/server.js"), true);
  assert.equal(isTransientNpxPath("C:\\Users\\a\\.gemini\\config\\plugins\\codex-conductor\\src\\server.js"), false);

  assert.equal(parseDshVersion("0.3.0-rc.2\n"), "0.3.0-rc.2");
  assert.equal(parseDshVersion("\x1b[32mv0.2.2-rc.5\x1b[0m\r\n"), "0.2.2-rc.5");
  assert.equal(parseDshVersion("not a version"), null);

  assert.equal(isMatchingDshClientVersion("0.3.0-rc.2", "0.3.0-rc.2"), true);
  assert.equal(isMatchingDshClientVersion("^0.3.0-rc.2", "0.3.0-rc.2"), true);
  assert.equal(isMatchingDshClientVersion("0.2.2-rc.5", "0.3.0-rc.2"), false);
});

test("buildDshManagedBlock and parseDshPatchState round-trip local Windows paths, npx mode, and env keys", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-dsh-block-"));
  const fakeServer = path.join(tmpDir, "src", "server.js");
  fs.mkdirSync(path.dirname(fakeServer), { recursive: true });
  fs.writeFileSync(fakeServer, "// fake\n", "utf8");
  const dataDir = "C:\\Users\\Ada\\App Data\\codex-conductor";

  try {
    const localBlock = buildDshManagedBlock({
      launchMode: "local",
      serverScriptPath: fakeServer,
      nodeExecPath: "C:\\Program Files\\nodejs\\node.exe",
      dataDir,
      envKeys: ["OPENAI_API_KEY", "MAGPIE_KEY"],
    });
    assert.ok(localBlock.includes(MANAGED_BLOCK_START));
    assert.ok(localBlock.includes(MANAGED_BLOCK_END));
    assert.ok(localBlock.includes(`command: ${JSON.stringify("C:\\Program Files\\nodejs\\node.exe")}`));
    assert.ok(localBlock.includes(`args: [${JSON.stringify(fakeServer)}, ${JSON.stringify("--data-dir=" + dataDir)}]`));
    assert.ok(localBlock.includes('"OPENAI_API_KEY": !!js process.env.OPENAI_API_KEY'));
    assert.ok(localBlock.includes('"MAGPIE_KEY": !!js process.env.MAGPIE_KEY'));

    const parsedLocal = parseDshPatchState(localBlock);
    assert.equal(parsedLocal.hasManagedBlock, true);
    assert.equal(parsedLocal.malformedMarkers, false);
    assert.equal(parsedLocal.hasManualEntry, false);
    assert.equal(parsedLocal.configuredMode, "local");
    assert.equal(parsedLocal.configuredDataDir, dataDir);
    assert.deepEqual(parsedLocal.configuredEnvKeys, ["OPENAI_API_KEY", "MAGPIE_KEY"]);

    const npxBlock = buildDshManagedBlock({
      launchMode: "npx",
      serverScriptPath: fakeServer,
      dataDir,
      includeMarkers: false,
    });
    assert.ok(!npxBlock.includes(MANAGED_BLOCK_START));
    assert.ok(npxBlock.includes("command: npx"));
    assert.ok(npxBlock.includes(`args: [-y, antigravity-codex-conductor, ${JSON.stringify("--data-dir=" + dataDir)}]`));

    const npxManaged = buildDshManagedBlock({ launchMode: "npx", serverScriptPath: fakeServer, dataDir });
    const parsedNpx = parseDshPatchState(npxManaged);
    assert.equal(parsedNpx.configuredMode, "npx");
    assert.equal(parsedNpx.configuredDataDir, dataDir);

    // Transient _npx server path defaults to npx and rejects explicit local mode
    const npxCacheServer = path.join(tmpDir, "_npx", "abc", "server.js");
    fs.mkdirSync(path.dirname(npxCacheServer), { recursive: true });
    fs.writeFileSync(npxCacheServer, "// cache\n", "utf8");
    const autoSpec = resolveLaunchSpec({ serverScriptPath: npxCacheServer, dataDir });
    assert.equal(autoSpec.mode, "npx");
    assert.equal(autoSpec.localAvailable, false);
    assert.throws(() => resolveLaunchSpec({ launchMode: "local", serverScriptPath: npxCacheServer }), /unavailable/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("upsertManagedBlock and removeManagedBlock preserve existing Magpie YAML, !!js tags, EOLs, and [] templates", () => {
  const block1 = `${MANAGED_BLOCK_START}\n- insert:\n    - id: ${DSH_MCP_ENTRY_ID}\n      name: '${DSH_MCP_CLIENT_PKG}'\n      config:\n        command: npx\n        args: [-y, antigravity-codex-conductor]\n${MANAGED_BLOCK_END}`;
  const block2 = `${MANAGED_BLOCK_START}\n- insert:\n    - id: ${DSH_MCP_ENTRY_ID}\n      name: '${DSH_MCP_CLIENT_PKG}'\n      config:\n        command: node\n        args: ["server.js"]\n${MANAGED_BLOCK_END}`;

  // 1. Fresh empty / missing file
  const created = upsertManagedBlock(null, block1);
  assert.equal(created.changed, true);
  assert.equal(created.action, "created");
  assert.equal(parseDshPatchState(created.content).hasManagedBlock, true);

  // 2. DSH empty-array template with comments
  const template = "# dsh patch header\n[]\n";
  const fromTemplate = upsertManagedBlock(template, block1);
  assert.equal(fromTemplate.changed, true);
  assert.ok(fromTemplate.content.startsWith("# dsh patch header\n"));
  assert.ok(!fromTemplate.content.includes("\n[]\n"), "bare [] must be replaced so YAML stays a valid sequence");
  const removedToEmpty = removeManagedBlock(fromTemplate.content);
  assert.equal(removedToEmpty.changed, true);
  assert.equal(removedToEmpty.action, "removed");
  assert.equal(removedToEmpty.content, "# dsh patch header\n[]\n");

  // 3. Existing Magpie YAML with CRLF & !!js tags preserved verbatim
  const magpieYaml = [
    "# User patch",
    "- id: llm-pi-ai # magpie",
    "  config:",
    "    token: !!js process.env.MAGPIE_GATEWAY_KEY",
    "",
  ].join("\r\n");
  const appended = upsertManagedBlock(magpieYaml, block1);
  assert.equal(appended.changed, true);
  assert.equal(appended.action, "updated");
  assert.ok(appended.content.includes("\r\n"), "CRLF line endings should be preserved");
  assert.ok(appended.content.includes("token: !!js process.env.MAGPIE_GATEWAY_KEY"));

  // Idempotent re-upsert with same block
  const unchanged = upsertManagedBlock(appended.content, block1);
  assert.equal(unchanged.changed, false);
  assert.equal(unchanged.action, "unchanged");

  // In-place update with new block
  const updated = upsertManagedBlock(appended.content, block2);
  assert.equal(updated.changed, true);
  assert.equal(updated.action, "updated");
  assert.ok(updated.content.includes("command: node"));
  assert.ok(!updated.content.includes("command: npx"));
  assert.ok(updated.content.includes("token: !!js process.env.MAGPIE_GATEWAY_KEY"));

  // Remove managed block leaves Magpie intact
  const cleaned = removeManagedBlock(updated.content);
  assert.equal(cleaned.changed, true);
  assert.equal(cleaned.content, magpieYaml);

  // 4. Reject manual mcp-codex-conductor entry
  const manualYaml = "- insert:\n    - id: mcp-codex-conductor\n      name: '@deepseek-ai/dsh-mcp-client'\n";
  assert.throws(
    () => upsertManagedBlock(manualYaml, block1),
    (err) => err && err.code === "EMANUALCONFLICT"
  );

  // 5. Reject malformed partial markers
  const brokenMarkers = `${MANAGED_BLOCK_START}\n- insert:\n    - id: mcp-codex-conductor\n`;
  assert.throws(
    () => upsertManagedBlock(brokenMarkers, block1),
    (err) => err && err.code === "EMALFORMEDMARKERS"
  );
  assert.throws(
    () => removeManagedBlock(brokenMarkers),
    (err) => err && err.code === "EMALFORMEDMARKERS"
  );
});

test("createDshSetupManager inspects, auto-installs multi-profile (desktop + tui), backs up, enables collab, and uninstalls", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-dsh-mgr-"));
  const dshHome = path.join(tmpDir, ".dsh");
  const binDir = path.join(tmpDir, "bin");
  const fakeBin = path.join(binDir, process.platform === "win32" ? "dsh.cmd" : "dsh");
  const fakeServer = path.join(tmpDir, "plugin", "src", "server.js");
  const dataDir = path.join(tmpDir, "conductor-data");

  fs.mkdirSync(binDir, { recursive: true });
  fs.writeFileSync(fakeBin, "echo mock\n", { mode: 0o755 });
  fs.mkdirSync(path.dirname(fakeServer), { recursive: true });
  fs.writeFileSync(fakeServer, "// server\n", "utf8");

  // Seed 3 profiles: desktop (empty package.json), tui (already has matching mcp-client + magpie yaml), web (manual entry conflict)
  for (const name of ["desktop", "tui", "web"]) {
    fs.mkdirSync(path.join(dshHome, "profiles", name), { recursive: true });
  }
  fs.writeFileSync(
    path.join(dshHome, "profiles", "desktop", "package.json"),
    JSON.stringify({ name: "dsh-profile-desktop", dependencies: {} }, null, 2),
    "utf8"
  );
  fs.writeFileSync(
    path.join(dshHome, "profiles", "desktop", "cordis.patch.yml"),
    "- id: llm-pi-ai\n  config:\n    baseURL: http://127.0.0.1:3425/v1\n",
    "utf8"
  );
  fs.writeFileSync(
    path.join(dshHome, "profiles", "tui", "package.json"),
    JSON.stringify({ name: "dsh-profile-tui", dependencies: { [DSH_MCP_CLIENT_PKG]: "0.3.0-rc.2" } }, null, 2),
    "utf8"
  );
  fs.writeFileSync(
    path.join(dshHome, "profiles", "tui", "cordis.patch.yml"),
    "# tui patch\n[]\n",
    "utf8"
  );
  fs.writeFileSync(
    path.join(dshHome, "profiles", "web", "cordis.patch.yml"),
    "- insert:\n    - id: mcp-codex-conductor\n      name: '@deepseek-ai/dsh-mcp-client'\n",
    "utf8"
  );

  let collabEnabled = false;
  const mockStore = {
    getSettings: () => ({ collaborationEnabled: collabEnabled }),
    setCollaborationEnabled: (v) => { collabEnabled = Boolean(v); },
  };
  const cmdLog = [];
  const mockRunDsh = async (_bin, args) => {
    cmdLog.push(args.slice());
    if (args[0] === "--version") {
      return { ok: true, code: 0, stdout: "0.3.0-rc.2\n", stderr: "" };
    }
    if (args[0] === "plugin" && args[1] === "--profile" && args[3] === "add") {
      const prof = args[2];
      const pkgPath = path.join(dshHome, "profiles", prof, "package.json");
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      pkg.dependencies = pkg.dependencies || {};
      pkg.dependencies[DSH_MCP_CLIENT_PKG] = "0.3.0-rc.2";
      fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2), "utf8");
      return { ok: true, code: 0, stdout: "added", stderr: "" };
    }
    if (args[0] === "--profile" && args[2] === "--dump-config") {
      const prof = args[1];
      if (prof === "desktop") {
        return { ok: false, code: 1, stdout: "", stderr: 'error: profile "desktop" is managed exclusively by the Electron application' };
      }
      const patch = fs.readFileSync(path.join(dshHome, "profiles", prof, "cordis.patch.yml"), "utf8");
      return { ok: true, code: 0, stdout: `# composed\n${patch}`, stderr: "" };
    }
    return { ok: false, code: 1, stdout: "", stderr: "unexpected command" };
  };

  try {
    assert.equal(resolveDshHome({ env: { DSH_HOME: dshHome }, homeDir: tmpDir }), dshHome);

    const mgr = createDshSetupManager({
      dataDir,
      serverScriptPath: fakeServer,
      nodeExecPath: process.execPath,
      env: { DSH_HOME: dshHome, DSH_CLI_PATH: fakeBin },
      homeDir: tmpDir,
      runDshCommand: mockRunDsh,
      getHealth: async () => ({ auth: { customProvider: { envKeyName: "CUSTOM_CODEX_KEY" } } }),
      store: mockStore,
    });

    const initial = await mgr.inspect();
    assert.equal(initial.dshInstalled, true);
    assert.equal(initial.dshVersion, "0.3.0-rc.2");
    assert.equal(initial.defaultLaunchMode, "local");
    assert.deepEqual(initial.recommendedEnvKeys, ["CUSTOM_CODEX_KEY"]);
    assert.deepEqual(initial.profiles.map((p) => p.name), ["desktop", "tui", "web"]);
    assert.equal(initial.profiles.find((p) => p.name === "web").status, "manual");
    assert.equal(initial.profiles.find((p) => p.name === "tui").mcpClientVersionMatches, true);

    // Install into desktop + tui + web (web should gracefully report manual_conflict without blocking desktop & tui)
    const installed = await mgr.install({
      profiles: ["desktop", "tui", "web"],
      launchMode: "local",
      envKeys: ["CUSTOM_CODEX_KEY"],
      enableCollabMode: true,
    });
    assert.equal(installed.ok, false);
    assert.equal(installed.partial, true);
    assert.equal(installed.collabUpdated, true);
    assert.equal(collabEnabled, true);

    const desktopRes = installed.results.find((r) => r.profile === "desktop");
    assert.equal(desktopRes.ok, true);
    assert.equal(desktopRes.pluginAction, "installed");
    assert.equal(desktopRes.patchAction, "updated");
    assert.equal(desktopRes.verified, "skipped_desktop");
    assert.ok(desktopRes.backupPath && fs.existsSync(desktopRes.backupPath));
    // Verify desktop never ran --dump-config
    assert.equal(cmdLog.some((a) => a[0] === "--profile" && a[1] === "desktop" && a[2] === "--dump-config"), false);

    const tuiRes = installed.results.find((r) => r.profile === "tui");
    assert.equal(tuiRes.ok, true);
    assert.equal(tuiRes.pluginAction, "already_installed");
    assert.equal(tuiRes.patchAction, "updated");
    assert.equal(tuiRes.verified, "passed");

    const webRes = installed.results.find((r) => r.profile === "web");
    assert.equal(webRes.ok, false);
    assert.equal(webRes.patchAction, "manual_conflict");
    // Manual conflict must be detected BEFORE running pnpm add
    assert.equal(cmdLog.some((a) => a[0] === "plugin" && a[2] === "web"), false);

    // Inspect confirms desktop & tui are now configured
    assert.equal(installed.status.profiles.find((p) => p.name === "desktop").status, "configured");
    assert.equal(installed.status.profiles.find((p) => p.name === "tui").status, "configured");
    const desktopPatchText = fs.readFileSync(path.join(dshHome, "profiles", "desktop", "cordis.patch.yml"), "utf8");
    assert.ok(desktopPatchText.includes("baseURL: http://127.0.0.1:3425/v1"), "existing desktop entries preserved");
    assert.ok(desktopPatchText.includes('"CUSTOM_CODEX_KEY": !!js process.env.CUSTOM_CODEX_KEY'));

    // Uninstall desktop & tui cleanly
    const uninstalled = await mgr.uninstall({ profiles: ["desktop", "tui"] });
    assert.equal(uninstalled.ok, true);
    assert.equal(uninstalled.results.every((r) => r.patchAction === "removed"), true);
    const desktopAfter = fs.readFileSync(path.join(dshHome, "profiles", "desktop", "cordis.patch.yml"), "utf8");
    assert.ok(desktopAfter.includes("baseURL: http://127.0.0.1:3425/v1"));
    assert.ok(!desktopAfter.includes(DSH_MCP_ENTRY_ID));
    const tuiAfter = fs.readFileSync(path.join(dshHome, "profiles", "tui", "cordis.patch.yml"), "utf8");
    assert.equal(tuiAfter, "# tui patch\n[]\n");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("createDshSetupManager aborts patch if plugin install fails and refuses symlinked cordis.patch.yml", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-dsh-fail-"));
  const dshHome = path.join(tmpDir, ".dsh");
  const binDir = path.join(tmpDir, "bin");
  const fakeBin = path.join(binDir, process.platform === "win32" ? "dsh.cmd" : "dsh");
  const fakeServer = path.join(tmpDir, "server.js");

  fs.mkdirSync(binDir, { recursive: true });
  fs.writeFileSync(fakeBin, "echo mock\n", { mode: 0o755 });
  fs.writeFileSync(fakeServer, "// server\n", "utf8");
  fs.mkdirSync(path.join(dshHome, "profiles", "tui"), { recursive: true });
  const tuiPatch = path.join(dshHome, "profiles", "tui", "cordis.patch.yml");
  fs.writeFileSync(tuiPatch, "# original\n[]\n", "utf8");

  try {
    const mgr = createDshSetupManager({
      dataDir: path.join(tmpDir, "data"),
      serverScriptPath: fakeServer,
      env: { DSH_HOME: dshHome, DSH_CLI_PATH: fakeBin },
      homeDir: tmpDir,
      runDshCommand: async (_bin, args) => {
        if (args[0] === "--version") return { ok: true, code: 0, stdout: "0.3.0-rc.2\n", stderr: "" };
        return { ok: false, code: 1, stdout: "", stderr: "ERR_PNPM_FETCH_404" };
      },
    });

    const res = await mgr.install({ profiles: ["tui"], launchMode: "npx" });
    assert.equal(res.ok, false);
    assert.equal(res.results[0].pluginAction, "failed");
    assert.equal(fs.readFileSync(tuiPatch, "utf8"), "# original\n[]\n", "failed plugin install must not mutate cordis.patch.yml");

    // Symlink check (skip cleanly on Windows environments without symlink privileges)
    const outsideFile = path.join(tmpDir, "outside.yml");
    fs.writeFileSync(outsideFile, "secret: true\n", "utf8");
    const symProfileDir = path.join(dshHome, "profiles", "symtest");
    fs.mkdirSync(symProfileDir, { recursive: true });
    let symlinkCreated = false;
    try {
      fs.symlinkSync(outsideFile, path.join(symProfileDir, "cordis.patch.yml"));
      symlinkCreated = true;
    } catch {
      // Unprivileged Windows environment cannot create file symlinks
    }
    if (symlinkCreated) {
      const symRes = await mgr.install({ profiles: ["symtest"], launchMode: "npx", skipPluginInstall: true });
      assert.equal(symRes.ok, false);
      assert.match(symRes.results[0].error, /symlink/i);
      assert.equal(fs.readFileSync(outsideFile, "utf8"), "secret: true\n");
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Windows .cmd shim execution handles paths with spaces, empty YAML variants, flow manual conflicts, collab error isolation, and symlink locks", async () => {
  // 1. Spaced & ampersand Windows .cmd shim line & real execution on win32
  const cmdLine = buildWindowsCmdShimLine("C:\\Program Files\\R&D App\\dsh.cmd", ["--version"]);
  assert.equal(cmdLine, '""C:\\Program Files\\R&D App\\dsh.cmd" --version"');
  assert.throws(() => buildWindowsCmdShimLine("C:\\bad%dir\\dsh.cmd", ["--version"]), /unsafe characters/);
  assert.throws(() => buildWindowsCmdShimLine('C:\\bad"dir\\dsh.cmd', ["--version"]), /unsafe characters/);
  assert.throws(() => buildWindowsCmdShimLine("C:\\ok\\dsh.cmd", ["--profile", "a&b"]), /unsafe argument/);

  if (process.platform === "win32") {
    const spacedRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cc R&D spaces "));
    try {
      const spacedCmd = path.join(spacedRoot, "mock dsh.cmd");
      fs.writeFileSync(spacedCmd, "@echo off\r\necho 0.3.0-rc.2\r\n", "utf8");
      const run = await defaultRunDshCommand(spacedCmd, ["--version"], { timeoutMs: 8000 });
      assert.equal(run.ok, true, `spaced/R&D .cmd execution failed: ${run.error || run.stderr}`);
      assert.equal(parseDshVersion(run.stdout, run.stderr), "0.3.0-rc.2");
    } finally {
      fs.rmSync(spacedRoot, { recursive: true, force: true });
    }
  }

  // 2. Empty YAML variants (`--- []`, UTF-8 BOM, comments, trailing `... # end` + tail comment)
  const sampleBlock = `${MANAGED_BLOCK_START}\n- insert:\n    - id: ${DSH_MCP_ENTRY_ID}\n      name: '${DSH_MCP_CLIENT_PKG}'\n      config:\n        command: npx\n        args: [-y, antigravity-codex-conductor]\n${MANAGED_BLOCK_END}`;
  for (const variant of [
    "---\r\n[]\r\n",
    "--- []\n",
    "--- [ ] # empty doc\n",
    "\ufeff[]\n",
    "[] # empty\n",
    "[ ]\n",
    "---\n# comment\n[ ] # keep comment\n... # end\n# after end\n",
  ]) {
    const up = upsertManagedBlock(variant, sampleBlock);
    assert.equal(up.changed, true);
    assert.doesNotMatch(up.content, /^\[\s*\]/m, `variant should strip bare empty sequence: ${JSON.stringify(variant)}`);
    assert.doesNotMatch(up.content, /^---\s+\[\s*\]/m, `variant should strip inline empty sequence: ${JSON.stringify(variant)}`);
    if (variant.includes("# keep comment")) {
      assert.ok(up.content.includes("# keep comment"), "inline comment on [] should be preserved");
      assert.ok(up.content.indexOf(MANAGED_BLOCK_END) < up.content.indexOf("... # end"), "block must appear before trailing ...");
      assert.ok(up.content.includes("# after end"), "comments after ... must be preserved");
    }
    const down = removeManagedBlock(up.content);
    assert.equal(down.changed, true);
    assert.match(down.content, /^\ufeff?\[\]$/m, "removing last block should restore []");
    if (variant.startsWith("\ufeff")) {
      assert.equal(down.content.startsWith("\ufeff"), true, "UTF-8 BOM should be preserved");
    }
  }

  // Unsupported root layouts must fail closed with EUNSUPPORTEDYAML instead of producing invalid YAML
  for (const badRoot of ["[{id: other}]\n", "---\n[]\n---\n[]\n", "foo: bar\n", "---\n[]\n...\n- id: second\n"]) {
    assert.throws(
      () => upsertManagedBlock(badRoot, sampleBlock),
      (err) => err && err.code === "EUNSUPPORTEDYAML",
      `expected EUNSUPPORTEDYAML for ${JSON.stringify(badRoot)}`
    );
  }

  // 3. Flow-style & quoted manual entries detected; block scalars, markers inside scalars, and prose values ignored
  assert.equal(parseDshPatchState("- insert: [{id: mcp-codex-conductor}]\n").hasManualEntry, true);
  assert.equal(parseDshPatchState('- {"id": "mcp-codex-conductor", "name": "x"}\n').hasManualEntry, true);
  assert.equal(parseDshPatchState("- &a id: mcp-codex-conductor\n").hasManualEntry, true);
  assert.equal(parseDshPatchState("- id: other\n  notes: |2-\n    id: mcp-codex-conductor\n").hasManualEntry, false);
  assert.equal(parseDshPatchState("- |\n  id: mcp-codex-conductor\n").hasManualEntry, false);
  assert.equal(parseDshPatchState('note: "use id: mcp-codex-conductor here"\n').hasManualEntry, false);
  assert.equal(parseDshPatchState("note: see id: mcp-codex-conductor in docs\n").hasManualEntry, false);
  const markerInsideScalar = `- id: other\n  notes: |\n    ${MANAGED_BLOCK_START}\n    fake\n    ${MANAGED_BLOCK_END}\n`;
  assert.equal(parseDshPatchState(markerInsideScalar).hasManagedBlock, false);

  // Env key literally named `command` or YAML boolean `true`/`ON` must be quoted and never overwrite configuredMode
  const kwBlock = buildDshManagedBlock({
    launchMode: "npx",
    envKeys: ["true", "ON", "command"],
  });
  assert.ok(kwBlock.includes('"true": !!js process.env.true'));
  assert.ok(kwBlock.includes('"ON": !!js process.env.ON'));
  assert.ok(kwBlock.includes('"command": !!js process.env.command'));
  const parsedKw = parseDshPatchState(kwBlock);
  assert.equal(parsedKw.configuredMode, "npx");
  assert.deepEqual(parsedKw.configuredEnvKeys, ["true", "ON", "command"]);

  // Malformed empty JSON `{}` lock metadata must be treated as invalid/corrupt (`parsed: null`)
  const lockCheckDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-lock-meta-"));
  try {
    const badLock = path.join(lockCheckDir, "bad.lock");
    fs.writeFileSync(badLock, "{}", "utf8");
    const meta = readLockMetadata(badLock);
    assert.equal(meta.exists, true);
    assert.equal(meta.isRegularFile, true);
    assert.equal(meta.parsed, null);
  } finally {
    fs.rmSync(lockCheckDir, { recursive: true, force: true });
  }

  // 4. Case-insensitive desktop profile detection & dedup on win32
  assert.equal(isDesktopProfileName("Desktop", "win32"), true);
  assert.deepEqual(normalizeProfileList(["Desktop", "desktop", "TUI"], "win32"), ["Desktop", "TUI"]);

  // 5. Verification failure affects item.ok, and collab persistence error preserves completed results
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-dsh-edge-"));
  const dshHome = path.join(tmpDir, ".dsh");
  const fakeBin = path.join(tmpDir, process.platform === "win32" ? "dsh.cmd" : "dsh");
  const fakeServer = path.join(tmpDir, "server.js");
  fs.writeFileSync(fakeBin, "echo ok\n", { mode: 0o755 });
  fs.writeFileSync(fakeServer, "// server\n", "utf8");
  fs.mkdirSync(path.join(dshHome, "profiles", "Desktop"), { recursive: true });
  fs.mkdirSync(path.join(dshHome, "profiles", "tui"), { recursive: true });
  fs.writeFileSync(path.join(dshHome, "profiles", "Desktop", "package.json"), JSON.stringify({ dependencies: { [DSH_MCP_CLIENT_PKG]: "0.3.0-rc.2" } }), "utf8");
  fs.writeFileSync(path.join(dshHome, "profiles", "tui", "package.json"), JSON.stringify({ dependencies: { [DSH_MCP_CLIENT_PKG]: "0.3.0-rc.2" } }), "utf8");

  try {
    const mgr = createDshSetupManager({
      dataDir: path.join(tmpDir, "data"),
      serverScriptPath: fakeServer,
      env: { DSH_HOME: dshHome, DSH_CLI_PATH: fakeBin },
      homeDir: tmpDir,
      platform: "win32",
      store: {
        getSettings: () => ({ collaborationEnabled: false }),
        setCollaborationEnabled: () => { throw new Error("disk read-only"); },
      },
      runDshCommand: async (_bin, args) => {
        if (args[0] === "--version") return { ok: true, code: 0, stdout: "0.3.0-rc.2\n", stderr: "" };
        if (args[2] === "--dump-config") return { ok: false, code: 1, stdout: "", stderr: "yaml syntax error" };
        return { ok: true, code: 0, stdout: "", stderr: "" };
      },
    });

    const res = await mgr.install({
      profiles: ["Desktop", "tui"],
      launchMode: "local",
      enableCollabMode: true,
    });
    assert.equal(res.ok, false);
    assert.equal(res.partial, true);
    assert.equal(res.collabError, "disk read-only");
    assert.equal(res.results.find((r) => r.profile === "Desktop").ok, true);
    assert.equal(res.results.find((r) => r.profile === "Desktop").verified, "skipped_desktop");
    assert.equal(res.results.find((r) => r.profile === "tui").ok, false);
    assert.equal(res.results.find((r) => r.profile === "tui").verified, "failed");

    // 6. Dangling symlink lockfile is immediately refused by withFileLockSync & withFileLockAsync (no infinite loop)
    const danglingLock = path.join(tmpDir, "dangling.lock");
    let createdDangling = false;
    try {
      fs.symlinkSync(path.join(tmpDir, "does-not-exist"), danglingLock);
      createdDangling = true;
    } catch {
      // Unprivileged Windows environment cannot create file symlinks
    }
    if (createdDangling) {
      assert.throws(() => withFileLockSync(danglingLock, () => "x", { timeoutMs: 200 }), /Refusing symlink lock file/);
      await assert.rejects(() => withFileLockAsync(danglingLock, async () => "x", { timeoutMs: 200 }), /Refusing symlink lock file/);
      assert.equal(fs.existsSync(path.join(tmpDir, "does-not-exist")), false);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("parseDshPatchState, upsertManagedBlock, and removeManagedBlock handle DSH Desktop YAML re-serialization (wrapped args + appended foreign items inside markers)", () => {
  const dataDir = "C:\\Users\\Ada\\.gemini\\antigravity\\plugin_data\\codex-conductor";
  const dshDesktopReserialized = [
    "- id: llm-pi-ai",
    "  name: \"@deepseek-ai/dsh-llm-pi-ai\"",
    "",
    MANAGED_BLOCK_START,
    "- insert:",
    "    - id: mcp-codex-conductor",
    "      name: '@deepseek-ai/dsh-mcp-client'",
    "      config:",
    "        serverName: codex_conductor",
    "        transport: stdio",
    '        command: "D:\\\\App\\\\node.exe"',
    "        args:",
    "          [",
    '            "C:\\\\Users\\\\Ada\\\\.gemini\\\\config\\\\plugins\\\\codex-conductor\\\\src\\',
    '              \\\\server.js",',
    '            "--data-dir=C:\\\\Users\\\\Ada\\\\.gemini\\\\antigravity\\\\plugin_data\\\\\\',
    '              codex-conductor"',
    "          ]",
    "        cwd: .",
    "        toolCallTimeoutMs: 600000",
    "        startupTimeoutMs: 120000",
    "- id: ui-cua",
    '  name: "@deepseek-ai/dsh-cua"',
    "  config:",
    "    enabled: true",
    "- id: agent-preset-registry",
    '  name: "@deepseek-ai/dsh-agent-preset-registry"',
    "  config:",
    "    default: standard",
    "",
    MANAGED_BLOCK_END,
    "",
  ].join("\n");

  const parsed = parseDshPatchState(dshDesktopReserialized);
  assert.equal(parsed.hasManagedBlock, true);
  assert.equal(parsed.hasForeignEntriesInBlock, true);
  assert.equal(parsed.configuredMode, "local");
  assert.equal(parsed.configuredDataDir, dataDir);

  // Upserting a fresh block MUST rescue ui-cua & agent-preset-registry outside the markers without losing them
  const freshBlock = `${MANAGED_BLOCK_START}\n- insert:\n    - id: ${DSH_MCP_ENTRY_ID}\n      name: '${DSH_MCP_CLIENT_PKG}'\n      config:\n        command: npx\n        args: [-y, antigravity-codex-conductor]\n${MANAGED_BLOCK_END}`;
  const upserted = upsertManagedBlock(dshDesktopReserialized, freshBlock);
  assert.equal(upserted.changed, true);
  assert.ok(upserted.content.includes("- id: ui-cua"), "ui-cua must be preserved");
  assert.ok(upserted.content.includes("- id: agent-preset-registry"), "agent-preset-registry must be preserved");
  assert.ok(
    upserted.content.indexOf("- id: agent-preset-registry") < upserted.content.indexOf(MANAGED_BLOCK_START),
    "rescued foreign entries must sit outside the managed markers"
  );
  assert.equal(parseDshPatchState(upserted.content).hasForeignEntriesInBlock, false);

  // Removing the managed block directly from DSH Desktop's re-serialized file MUST preserve ui-cua & agent-preset-registry
  const removed = removeManagedBlock(dshDesktopReserialized);
  assert.equal(removed.changed, true);
  assert.ok(!removed.content.includes(DSH_MCP_ENTRY_ID));
  assert.ok(!removed.content.includes(MANAGED_BLOCK_START));
  assert.ok(removed.content.includes("- id: llm-pi-ai"));
  assert.ok(removed.content.includes("- id: ui-cua"));
  assert.ok(removed.content.includes("- id: agent-preset-registry"));
});

test("detectRecommendedEnvKeys honors effectiveEnvKeyName overrides and bounds stalled getHealth by deadline", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-dsh-envrec-"));
  const fakeServer = path.join(tmpDir, "server.js");
  fs.writeFileSync(fakeServer, "// server\n", "utf8");
  try {
    // Provider B override (effectiveEnvKeyName = KEY_B) supersedes active config.toml provider A (envKeyName = KEY_A)
    const mgrB = createDshSetupManager({
      dataDir: path.join(tmpDir, "data"),
      serverScriptPath: fakeServer,
      env: { DSH_HOME: path.join(tmpDir, ".dsh"), PATH: "" },
      homeDir: tmpDir,
      getHealth: async () => ({
        auth: {
          method: "custom-provider:provB",
          customProvider: { envKeyName: "KEY_A", effectiveEnvKeyName: "KEY_B" },
        },
      }),
    });
    assert.deepEqual((await mgrB.inspect()).recommendedEnvKeys, ["KEY_B"]);

    // Official OpenAI override (effectiveEnvKeyName = null) must NOT inherit stale custom envKeyName
    const mgrOpenAi = createDshSetupManager({
      dataDir: path.join(tmpDir, "data"),
      serverScriptPath: fakeServer,
      env: { DSH_HOME: path.join(tmpDir, ".dsh"), PATH: "" },
      homeDir: tmpDir,
      getHealth: async () => ({
        auth: {
          method: "codex-login",
          customProvider: { envKeyName: "KEY_A", effectiveEnvKeyName: null },
        },
      }),
    });
    assert.deepEqual((await mgrOpenAi.inspect()).recommendedEnvKeys, []);

    // Stalled getHealth must be cut short by deadlineMs instead of hanging
    const mgrSlow = createDshSetupManager({
      dataDir: path.join(tmpDir, "data"),
      serverScriptPath: fakeServer,
      env: { DSH_HOME: path.join(tmpDir, ".dsh"), PATH: "" },
      homeDir: tmpDir,
      getHealth: () => new Promise(() => {}),
    });
    const t0 = Date.now();
    const keepAlive = setTimeout(() => {}, 5000);
    try {
      const res = await mgrSlow.inspect({ deadlineMs: Date.now() + 250 });
      assert.ok(Date.now() - t0 < 2000, "inspect must respect deadlineMs when getHealth stalls");
      assert.deepEqual(res.recommendedEnvKeys, []);
    } finally {
      clearTimeout(keepAlive);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
