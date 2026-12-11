// @ts-check
"use strict";

const fs = require("fs");
const path = require("path");

const MAX_MCP_APP_HTML_BYTES = 10 * 1024 * 1024;

/** @param {string} code */
function safeInlineScript(code) {
  return String(code || "").replace(/<\/script>/gi, "<\\/script>");
}

/** @param {string} css */
function safeInlineStyle(css) {
  return String(css || "").replace(/<\/style>/gi, "<\\/style>");
}

/**
 * Assemble a self-contained single-file HTML document for `ui://codex-conductor/console.html`.
 * @param {{ baseDir?: string }} [opts]
 * @returns {string}
 */
function buildConsoleHtml(opts = {}) {
  const uiDir = opts.baseDir || path.join(__dirname, "..", "ui");
  const css = fs.readFileSync(path.join(uiDir, "console.css"), "utf8");
  const bridgeJs = fs.readFileSync(path.join(uiDir, "bridge.js"), "utf8");
  const consoleJs = fs.readFileSync(path.join(uiDir, "console.js"), "utf8");

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Codex Conductor</title>
  <style>
${safeInlineStyle(css)}
  </style>
</head>
<body>
  <div id="app"></div>
  <script>
${safeInlineScript(bridgeJs)}
  </script>
  <script>
${safeInlineScript(consoleJs)}
  </script>
</body>
</html>`;

  const byteLen = Buffer.byteLength(html, "utf8");
  if (byteLen === 0 || byteLen > MAX_MCP_APP_HTML_BYTES) {
    throw new Error(`Console MCP App HTML out of size bounds: ${byteLen} bytes`);
  }
  return html;
}

module.exports = {
  buildConsoleHtml,
  MAX_MCP_APP_HTML_BYTES,
};
