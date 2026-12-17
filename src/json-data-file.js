// @ts-check
"use strict";

const fs = require("node:fs");
const path = require("node:path");

/** Include the inode so atomic replacements with equal length and timestamp are visible. */
function fileStamp(file) {
  try {
    const st = fs.statSync(file);
    return `${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`;
  } catch (err) {
    return /** @type {any} */ (err)?.code === "ENOENT" ? "" : null;
  }
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Only a missing file represents an empty store. Writers call this under their
 * lock and must let read failures propagate before attempting any replacement.
 * Do not forward JSON parser excerpts from private configuration files.
 * @param {string} file
 * @param {(value: any) => boolean} valid
 */
function readDataFile(file, valid) {
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    if (valid(value)) return value;
  } catch (err) {
    if (/** @type {any} */ (err)?.code === "ENOENT") return undefined;
  }
  const name = path.basename(file);
  throw new Error(`Cannot read ${name}. Repair or move the file before saving changes.`);
}

module.exports = { fileStamp, isRecord, readDataFile };
