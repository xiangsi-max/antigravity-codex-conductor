#!/usr/bin/env node
// @ts-check
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

function readJson(relPath) {
  const fullPath = path.join(REPO_ROOT, relPath);
  return JSON.parse(fs.readFileSync(fullPath, "utf8"));
}

function main() {
  const pkg = readJson("package.json");
  const expected = pkg.version;
  if (typeof expected !== "string" || !expected.trim()) {
    console.error("package.json:version is missing or empty");
    process.exit(1);
  }

  const plugin = readJson("plugin.json");
  const server = readJson("server.json");

  /** @type {Array<{ file: string, field: string, actual: unknown }>} */
  const checks = [
    { file: "plugin.json", field: "version", actual: plugin.version },
    { file: "server.json", field: "version", actual: server.version },
  ];

  if (!Array.isArray(server.packages) || server.packages.length === 0) {
    console.error("server.json:packages is missing or empty");
    process.exit(1);
  }
  server.packages.forEach((entry, idx) => {
    checks.push({
      file: "server.json",
      field: `packages[${idx}].version`,
      actual: entry && entry.version,
    });
  });

  let mismatches = 0;
  for (const check of checks) {
    if (check.actual !== expected) {
      console.error(`${check.file}:${check.field} ${String(check.actual)} != ${expected}`);
      mismatches += 1;
    }
  }

  if (mismatches > 0) {
    process.exit(1);
  }

  if (typeof server.description !== "string" || !server.description.trim() || server.description.length > 100) {
    console.error(`server.json:description must be 1-100 chars (got ${typeof server.description === "string" ? server.description.length : typeof server.description})`);
    process.exit(1);
  }

  console.log(`check:version OK (${expected}) — package.json, plugin.json, server.json in sync.`);
}

main();
