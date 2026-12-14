// @ts-check
"use strict";

const fs = require("fs");
const path = require("path");
const VERSION = require("./version");

const DEFAULT_UI_DIR = path.resolve(__dirname, "..", "ui");
const MAX_MCP_APP_HTML_BYTES = 10 * 1024 * 1024;

function readUiAsset(baseDir, filename) {
  const fullPath = path.join(baseDir, filename);
  return fs.readFileSync(fullPath, "utf8");
}

function safeInlineScript(js) {
  return String(js || "").replace(/<\/script>/gi, "<\\/script>");
}

function safeInlineStyle(css) {
  return String(css || "").replace(/<\/style>/gi, "<\\/style>");
}

function assertByteLimit(html, label) {
  const byteLen = Buffer.byteLength(html, "utf8");
  if (byteLen === 0 || byteLen > MAX_MCP_APP_HTML_BYTES) {
    throw new Error(
      `[codex-conductor] ${label} HTML exceeds safe size bounds (${byteLen} bytes)`
    );
  }
  return html;
}

/**
 * Builds the standalone, zero-external-network HTML document for the 4-tab
 * global Antigravity × Codex Conductor Console MCP App.
 *
 * @param {{ baseDir?: string }} [options]
 * @returns {string}
 */
function buildConsoleHtml(options = {}) {
  const baseDir = options.baseDir || DEFAULT_UI_DIR;
  const css = readUiAsset(baseDir, "console.css");
  const orbJs = readUiAsset(baseDir, "orb.js");
  const bridgeJs = readUiAsset(baseDir, "bridge.js")
    .split("__CONDUCTOR_VERSION__")
    .join(VERSION);
  const consoleJs = readUiAsset(baseDir, "console.js");

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="dark light" />
  <title>Codex Conductor — Dashboard</title>
  <style>
${safeInlineStyle(css)}
  </style>
</head>
<body>
  <div id="app" class="app-root">
    <div class="boot-state">Connecting to Codex Conductor…</div>
  </div>
  <script>
${safeInlineScript(orbJs)}
  </script>
  <script>
${safeInlineScript(bridgeJs)}
  </script>
  <script>
${safeInlineScript(consoleJs)}
  </script>
</body>
</html>
`;

  return assertByteLimit(html, "Console");
}

/**
 * Builds the standalone, zero-external-network HTML document for the minimalist
 * right-pane Codex Status sidebar MCP App.
 *
 * @param {{ baseDir?: string }} [options]
 * @returns {string}
 */
function buildSidebarHtml(options = {}) {
  const baseDir = options.baseDir || DEFAULT_UI_DIR;
  const css = readUiAsset(baseDir, "sidebar.css");
  const orbJs = readUiAsset(baseDir, "orb.js");
  const bridgeJs = readUiAsset(baseDir, "bridge.js")
    .split("__CONDUCTOR_VERSION__")
    .join(VERSION);
  const sidebarJs = readUiAsset(baseDir, "sidebar.js");

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="dark light" />
  <title>Codex Status</title>
  <style>
${safeInlineStyle(css)}
  </style>
</head>
<body>
  <div id="app" class="app-root cs-root">
    <div class="boot-state">Connecting to Codex Status…</div>
  </div>
  <script>
${safeInlineScript(orbJs)}
  </script>
  <script>
${safeInlineScript(bridgeJs)}
  </script>
  <script>
${safeInlineScript(sidebarJs)}
  </script>
</body>
</html>
`;

  return assertByteLimit(html, "Sidebar");
}

module.exports = {
  buildConsoleHtml,
  buildSidebarHtml,
  MAX_MCP_APP_HTML_BYTES
};
