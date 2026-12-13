#!/usr/bin/env node
// @ts-check
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);

export function buildToolSchemaSnapshot(tools) {
  /** @type {Record<string, Record<string, { type: string, enum?: any[], required: boolean }>>} */
  const snapshot = {};
  const sortedTools = [...tools].sort((a, b) => a.name.localeCompare(b.name));
  for (const tool of sortedTools) {
    const requiredSet = new Set(Array.isArray(tool.inputSchema?.required) ? tool.inputSchema.required : []);
    const props = tool.inputSchema?.properties || {};
    /** @type {Record<string, { type: string, enum?: any[], required: boolean }>} */
    const projected = {};
    for (const key of Object.keys(props).sort()) {
      const prop = props[key] || {};
      /** @type {{ type: string, enum?: any[], required: boolean }} */
      const entry = {
        type: prop.type || "any",
      };
      if (Array.isArray(prop.enum)) {
        entry.enum = prop.enum.slice();
      }
      entry.required = requiredSet.has(key);
      projected[key] = entry;
    }
    snapshot[tool.name] = projected;
  }
  return snapshot;
}

async function main() {
  const { createConductorServer } = require(path.join(REPO_ROOT, "src", "server.js"));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-tool-snap-"));
  const server = createConductorServer({ dataDir: tmpDir, autoCheckUpdates: false });
  try {
    const snapshot = buildToolSchemaSnapshot(server.tools);
    const outPath = path.join(REPO_ROOT, "test", "fixtures", "tool-schema-snapshot.json");
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
    console.log(`Generated ${outPath} (${Object.keys(snapshot).length} tools).`);
  } finally {
    await server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function isDirectEntrypoint(moduleFile) {
  if (!process.argv[1]) return false;
  const norm = (p) => {
    let real;
    try { real = fs.realpathSync(p); } catch { real = path.resolve(p); }
    return process.platform === "win32" ? real.toLowerCase() : real;
  };
  return norm(process.argv[1]) === norm(moduleFile);
}

if (isDirectEntrypoint(__filename)) {
  main().catch((err) => {
    console.error("generate-tool-snapshot failed:", err);
    process.exit(1);
  });
}
