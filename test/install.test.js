"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { spawnSync } = require("node:child_process");

const REPO_ROOT = path.resolve(__dirname, "..");
const INSTALL_SCRIPT = path.join(REPO_ROOT, "scripts", "install.mjs");
const PKG_VERSION = require("../package.json").version;

function runScript(scriptPath, args, extraEnv = {}) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    encoding: "utf8",
    windowsHide: true,
    env: { ...process.env, ...extraEnv },
  });
}

test("validateUninstallTarget rejects protected roots, ancestors containing protected roots, missing manifest, and wrong plugin name without touching real checkout", async () => {
  const { validateUninstallTarget, parseArgs } = await import(pathToFileURL(INSTALL_SCRIPT).href);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-install-unit-"));
  try {
    const fakeHomeParent = path.join(tmpDir, "users");
    const fakeHome = path.join(fakeHomeParent, "alice");
    const fakeRepoParent = path.join(tmpDir, "work");
    const fakeRepo = path.join(fakeRepoParent, "conductor-repo");
    fs.mkdirSync(fakeHome, { recursive: true });
    fs.mkdirSync(fakeRepo, { recursive: true });
    // Even if stray matching plugin.json exists in protected roots or their ancestors, guard MUST reject
    for (const dir of [fakeHomeParent, fakeHome, fakeRepoParent, fakeRepo]) {
      fs.writeFileSync(path.join(dir, "plugin.json"), JSON.stringify({ name: "codex-conductor" }), "utf8");
    }

    const opts = { repoRoot: fakeRepo, homeDir: fakeHome, expectedPluginName: "codex-conductor" };
    assert.equal(validateUninstallTarget(fakeRepo, opts).ok, false);
    assert.equal(validateUninstallTarget(fakeRepoParent, opts).ok, false, "ancestor of repoRoot must be rejected");
    assert.equal(validateUninstallTarget(fakeHome, opts).ok, false);
    assert.equal(validateUninstallTarget(fakeHomeParent, opts).ok, false, "ancestor of homeDir must be rejected");
    assert.equal(validateUninstallTarget(path.parse(tmpDir).root, opts).ok, false, "filesystem root must be rejected");

    // Child directory starting with ".." (e.g. "..repo") must still recognize its parent as an ancestor
    const dotDotRepo = path.join(tmpDir, "..repo");
    fs.mkdirSync(dotDotRepo, { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "plugin.json"), JSON.stringify({ name: "codex-conductor" }), "utf8");
    assert.equal(
      validateUninstallTarget(tmpDir, { repoRoot: dotDotRepo, homeDir: fakeHome, expectedPluginName: "codex-conductor" }).ok,
      false,
      "parent of '..repo' must be rejected as an ancestor of repoRoot"
    );

    // Missing plugin.json -> rejected
    const noManifest = path.join(tmpDir, "no-manifest");
    fs.mkdirSync(noManifest, { recursive: true });
    assert.equal(validateUninstallTarget(noManifest, opts).ok, false);

    // Wrong plugin name -> rejected
    const wrongName = path.join(tmpDir, "wrong-name");
    fs.mkdirSync(wrongName, { recursive: true });
    fs.writeFileSync(path.join(wrongName, "plugin.json"), JSON.stringify({ name: "other-plugin" }), "utf8");
    assert.equal(validateUninstallTarget(wrongName, opts).ok, false);

    // Valid isolated install directory -> allowed
    const validTarget = path.join(tmpDir, "isolated-install");
    fs.mkdirSync(validTarget, { recursive: true });
    fs.writeFileSync(path.join(validTarget, "plugin.json"), JSON.stringify({ name: "codex-conductor" }), "utf8");
    assert.deepEqual(validateUninstallTarget(validTarget, opts), { ok: true, exists: true });

    // parseArgs rejects missing/empty/flag-like --target values
    assert.throws(() => parseArgs(["--uninstall", "--target"]), /Missing or invalid value/);
    assert.throws(() => parseArgs(["--uninstall", "--target="]), /Missing or empty value/);
    assert.throws(() => parseArgs(["--target", "--uninstall"]), /Missing or invalid value/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("install.mjs CLI enforces uninstall guards inside disposable fixture and installs standalone package.json", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-install-cli-"));
  try {
    // Disposable copy of install.mjs in a sandboxed fake repo + isolated fake HOME/USERPROFILE so even a regression cannot touch real user files
    const fakeHome = path.join(tmpDir, "fake-home");
    const sentinelDefaultPlugin = path.join(fakeHome, ".gemini", "config", "plugins", "codex-conductor");
    fs.mkdirSync(sentinelDefaultPlugin, { recursive: true });
    fs.writeFileSync(path.join(sentinelDefaultPlugin, "plugin.json"), JSON.stringify({ name: "codex-conductor" }), "utf8");
    fs.writeFileSync(path.join(sentinelDefaultPlugin, "sentinel.txt"), "do-not-delete", "utf8");
    const isoEnv = { HOME: fakeHome, USERPROFILE: fakeHome };

    const repoParent = path.join(tmpDir, "repo-parent");
    const sandboxRepo = path.join(repoParent, "sandbox-repo");
    fs.mkdirSync(path.join(sandboxRepo, "scripts"), { recursive: true });
    fs.copyFileSync(INSTALL_SCRIPT, path.join(sandboxRepo, "scripts", "install.mjs"));
    fs.writeFileSync(path.join(sandboxRepo, "plugin.json"), JSON.stringify({ name: "codex-conductor" }), "utf8");
    const sandboxInstaller = path.join(sandboxRepo, "scripts", "install.mjs");

    // 1. Missing / empty --target exits non-zero without touching isolated default plugin directory
    assert.notEqual(runScript(sandboxInstaller, ["--uninstall", "--target"], isoEnv).status, 0);
    assert.notEqual(runScript(sandboxInstaller, ["--uninstall", "--target="], isoEnv).status, 0);
    assert.notEqual(runScript(sandboxInstaller, ["--target", "--uninstall"], isoEnv).status, 0);
    assert.ok(fs.existsSync(path.join(sentinelDefaultPlugin, "sentinel.txt")), "malformed --target must never touch default plugin dir");

    // 2. Directory without plugin.json -> refused, files untouched
    const noManifestDir = path.join(tmpDir, "no-manifest");
    fs.mkdirSync(noManifestDir, { recursive: true });
    fs.writeFileSync(path.join(noManifestDir, "keep.txt"), "important", "utf8");
    const r1 = runScript(sandboxInstaller, ["--uninstall", `--target=${noManifestDir}`], isoEnv);
    assert.notEqual(r1.status, 0);
    assert.match(r1.stderr, /plugin\.json.*not found/i);
    assert.ok(fs.existsSync(path.join(noManifestDir, "keep.txt")));

    // 3. Mismatched plugin.json name -> refused, files untouched
    const wrongNameDir = path.join(tmpDir, "wrong-name");
    fs.mkdirSync(wrongNameDir, { recursive: true });
    fs.writeFileSync(path.join(wrongNameDir, "plugin.json"), JSON.stringify({ name: "some-other-plugin" }), "utf8");
    const r2 = runScript(sandboxInstaller, ["--uninstall", `--target=${wrongNameDir}`], isoEnv);
    assert.notEqual(r2.status, 0);
    assert.match(r2.stderr, /some-other-plugin.*expected "codex-conductor"/i);
    assert.ok(fs.existsSync(wrongNameDir));

    // 4. Sandbox repo itself and its parent (ancestor) -> refused
    const rRepo = runScript(sandboxInstaller, ["--uninstall", `--target=${sandboxRepo}`], isoEnv);
    assert.notEqual(rRepo.status, 0);
    assert.match(rRepo.stderr, /repository root/i);
    assert.ok(fs.existsSync(path.join(sandboxRepo, "plugin.json")));

    fs.writeFileSync(path.join(repoParent, "plugin.json"), JSON.stringify({ name: "codex-conductor" }), "utf8");
    const rParent = runScript(sandboxInstaller, ["--uninstall", `--target=${repoParent}`], isoEnv);
    assert.notEqual(rParent.status, 0);
    assert.match(rParent.stderr, /repository root/i);
    assert.ok(fs.existsSync(sandboxRepo));

    // 5. Real install to isolated temp dir copies package.json so installed src/version.js works standalone, then --uninstall removes it
    const installedDir = path.join(tmpDir, "installed");
    const rInstall = runScript(INSTALL_SCRIPT, [`--target=${installedDir}`]);
    assert.equal(rInstall.status, 0);
    assert.ok(fs.existsSync(path.join(installedDir, "package.json")), "install must copy package.json");
    assert.ok(fs.existsSync(path.join(installedDir, "src", "version.js")), "install must copy src/version.js");
    const verCheck = spawnSync(
      process.execPath,
      ["-e", `console.log(require(${JSON.stringify(path.join(installedDir, "src", "version.js"))}))`],
      { encoding: "utf8", windowsHide: true }
    );
    assert.equal(verCheck.status, 0);
    assert.equal(verCheck.stdout.trim(), PKG_VERSION);

    const rClean = runScript(INSTALL_SCRIPT, ["--uninstall", `--target=${installedDir}`]);
    assert.equal(rClean.status, 0);
    assert.equal(fs.existsSync(installedDir), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
