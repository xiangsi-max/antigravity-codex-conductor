// Usage and optional, isolated dependencies are documented in docs/demo-script.md.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { buildConsoleHtml, buildSidebarHtml } from "../../src/ui-builder.js";
import { buildToolDefinitions } from "../../src/tool-definitions.js";
import version from "../../src/version.js";
import { preview, now } from "./preview.mjs";

const docs = fileURLToPath(new URL("../../docs/", import.meta.url));
const load = createRequire(path.resolve(docs, "../.tmp/showcase/package.json"));
const { chromium } = load("playwright-core");
const { PNG } = load("pngjs");
const { GIFEncoder, quantize, applyPalette } = load("gifenc");

// Each frame pairs a real UI view with a caption outside the app.
const scenes = [
  ["dark", "Share a goal with Codex", "与 Codex 共享工作区目标"],
  ["invocation", "Inspect the prompt Codex received", "查看实际发给 Codex 的提示词"],
  ["review", "Check the review findings", "核对审查意见与代码行号"],
  ["drawer", "Send feedback to the original thread", "把修改意见发回原线程"],
  ["diff", "Verify the fix in the saved diff", "从完工快照核实修改结果"],
  ["threads", "Export the workspace conversation", "导出工作区会话记录"],
  ["providers", "Choose a model for quick questions", "为快速提问选择模型"],
  ["health", "Clear a model missing from the catalog", "单独清除已不在列表中的模型"],
  ["dsh", "Connect DeepSeek Harness profiles", "选择要接入的 DeepSeek Harness 配置"],
  ["light", "Track usage and local compaction", "分别查看模型用量和本地压缩统计"],
];

function caption(index, lang) {
  const title = scenes[index][lang === "zh" ? 2 : 1];
  return `<div style="height:64px;background:linear-gradient(105deg,#0c2338,#0d1628);color:white;display:flex;
    align-items:center;padding:0 25px;gap:22px;font:600 23px 'Segoe UI','Microsoft YaHei',sans-serif">
    <span style="color:#48e9c0;font:700 19px Consolas,monospace">${String(index + 1).padStart(2, "0")} / ${scenes.length}</span>
    ${title}
    <div style="margin-left:auto;display:flex;gap:6px">${scenes.map((_, i) =>
      `<span style="width:24px;height:5px;border-radius:4px;background:${i <= index ? "#45d9bc" : "#334359"}"></span>`
    ).join("")}</div></div>`;
}

async function capture(browser, scene, lang, gif, index) {
  const data = preview(scene, lang);
  const sidebar = scene === "sidebar";
  const width = sidebar ? 540 : 1160;
  const height = sidebar ? 940 : 924;
  const page = await browser.newPage({
    viewport: { width, height: height + (sidebar ? 0 : 64) }, deviceScaleFactor: 1.5, offline: true,
  });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(4000);
  await page.addInitScript(({ data, now }) => {
    Date.now = () => now;
    window.__CODEX_CONDUCTOR_PREVIEW__ = data;
    if (window !== window.parent) return;
    window.addEventListener("message", ({ data: msg, source }) => {
      if (msg?.method !== "tools/call") return;
      const replies = {
        codex_ui_quota: { quota: data.quota }, codex_ui_models: { models: data.models },
        codex_ui_export_transcript: { transcript: data.transcript },
      };
      source.postMessage({ jsonrpc: "2.0", id: msg.id, result: { structuredContent: replies[msg.params.name] } }, "*");
    });
  }, { data, now });
  await page.route("http://demo.test/app", route => route.fulfill({
    contentType: "text/html; charset=utf-8", body: sidebar ? buildSidebarHtml() : buildConsoleHtml(),
  }));
  await page.route("http://demo.test/", route => route.fulfill({
    contentType: "text/html; charset=utf-8",
    body: `<body style="margin:0">${sidebar ? "" : caption(index, lang)}
      <iframe style="border:0;display:block" width="${width}" height="${height}" src="/app"></iframe>`,
  }));
  await page.goto("http://demo.test/");
  const app = page.frameLocator("iframe");
  assert.equal(await app.locator(".cc-ver,.cs-ver").innerText(), "v" + version);
  if (scene === "invocation") {
    await app.locator("#btn-inspect-invocation").click();
    await app.locator("#assembled-prompt summary").click();
  }
  if (scene === "drawer") await app.locator("#cc-rework-from-review").click();
  if (scene === "dsh") {
    await app.locator("#cc-dsh-prof-desktop").check();
    await app.locator("#cc-dsh-prof-tui").check();
  }
  const focus = { invocation: ".cc-invocation", review: ".cc-invocation", drawer: ".cc-rework-card", diff: ".cc-card:has(.cc-file-list)" }[scene];
  if (focus) {
    await app.locator(focus).evaluate(el => {
      const panel = el.closest(".cc-inspector");
      panel.scrollTop += el.getBoundingClientRect().top - panel.getBoundingClientRect().top - 14;
    });
  }
  await page.mouse.move(0, 0);
  const target = {
    invocation: "#assembled-prompt", review: ".cc-inspector .cc-table", drawer: "#cc-submit-rework",
    diff: ".cc-diff-add", threads: ".cc-session-card", health: "#cc-reset-unlisted", dsh: "#cc-dsh-select-all",
    providers: "[data-set-fast-model]", sidebar: "#sb-save-transcript-md", dark: ".cc-chart-svg", light: ".cc-chart-svg",
  }[scene];
  const bounds = await app.locator(target).first().boundingBox();
  assert(bounds && bounds.y >= 0 && bounds.y + bounds.height <= page.viewportSize().height, scene + " is clipped");
  assert.deepEqual(errors, []);
  const dir = path.join(docs, "images", lang === "zh" ? "zh-CN" : "");
  fs.mkdirSync(dir, { recursive: true });
  if (!["drawer", "diff"].includes(scene)) {
    await page.locator("iframe").screenshot({ path: path.join(dir, sidebar ? "sidebar-dark.png" : "dashboard-" + scene + ".png") });
  }
  if (!sidebar) {
    const png = await page.screenshot({ scale: "css" });
    const frame = PNG.sync.read(png);
    const palette = quantize(frame.data, 256);
    gif.writeFrame(applyPalette(frame.data, palette), frame.width, frame.height, { palette, delay: 6000, repeat: 0 });
  }
  await page.close();
}

async function socialPreview(browser) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 640 }, offline: true });
  const pkg = JSON.parse(fs.readFileSync(path.join(docs, "../package.json"), "utf8"));
  const html = fs.readFileSync(new URL("social.html", import.meta.url), "utf8")
    .replace("{{logo}}", fs.readFileSync(path.join(docs, "../assets/logo.svg"), "utf8"))
    .replace("{{version}}", version)
    .replace("{{count}}", String(buildToolDefinitions().length))
    .replace("{{node}}", pkg.engines.node.match(/\d+/)[0]);
  await page.setContent(html);
  const png = await page.screenshot({ path: path.join(docs, "social-preview.png") });
  assert(png.length < 1000000, "Social preview exceeds GitHub's size limit");
  await page.close();
}

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    await socialPreview(browser);
    if (process.argv.includes("--social-only")) return;
    for (const lang of ["en", "zh"]) {
      const gif = GIFEncoder();
      for (const [index, [scene]] of scenes.entries()) await capture(browser, scene, lang, gif, index);
      gif.finish();
      fs.writeFileSync(path.join(docs, lang === "zh" ? "demo.zh-CN.gif" : "demo.gif"), gif.bytes());
      await capture(browser, "sidebar", lang);
    }
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
