// @ts-check
"use strict";

function readVersion() {
  try {
    return require("../package.json").version;
  } catch {
    return require("../plugin.json").version;
  }
}

module.exports = readVersion();
