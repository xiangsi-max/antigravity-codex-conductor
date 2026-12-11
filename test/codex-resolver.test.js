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

test("inspectCodexHealth probes local machine codex if installed without throwing", async () => {
  const realBin = resolveCodexBinary();
  if (!realBin.ok) return;
  const health = await inspectCodexHealth();
  assert.equal(health.ok, true);
  assert.match(health.version, /codex/i);
  assert.equal(health.binary.needsShellFallback, false);
});
