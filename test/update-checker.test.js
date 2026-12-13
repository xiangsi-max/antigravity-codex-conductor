"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  compareVersions,
  normalizeVersion,
  UpdateChecker,
} = require("../src/update-checker");

async function withTempDir(callback) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-update-check-"));
  try {
    return await callback(dataDir);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

function releaseResponse(data, ok = true) {
  return { ok, status: ok ? 200 : 403, json: async () => data };
}

test("normalizes and compares stable, prerelease, and invalid versions", () => {
  assert.equal(normalizeVersion("v1.2.3+build.12"), "1.2.3");
  assert.equal(compareVersions("1.2.3", "1.2.0"), 1);
  assert.equal(compareVersions("v1.3.0", "1.2.3"), 1);
  assert.equal(compareVersions("1.2.3-rc.1", "1.2.3"), -1);
  assert.equal(compareVersions("1.2.3", "1.2.3-rc.1"), 1);
  assert.equal(compareVersions("invalid", "1.2.3"), null);
  assert.equal(compareVersions("1.2", "also-invalid"), null);
});

test("fetches a newer release and persists its cache", async () => {
  await withTempDir(async (dataDir) => {
    const checker = new UpdateChecker({
      dataDir,
      currentVersion: "1.2.0",
      now: () => Date.parse("2026-12-12T12:00:00.000Z"),
      fetchFn: async () => releaseResponse({
        tag_name: "v1.2.3",
        html_url: "https://example.test/releases/v1.2.3",
        name: "Version 1.2.3",
        published_at: "2026-12-12T11:00:00.000Z",
      }),
    });
    const state = await checker.check();
    assert.equal(state.updateAvailable, true);
    assert.equal(state.latestVersion, "1.2.3");
    assert.equal(state.releaseUrl, "https://example.test/releases/v1.2.3");
    assert.equal(state.status, "update-available");
    const stored = JSON.parse(fs.readFileSync(path.join(dataDir, "update-check.json"), "utf8"));
    assert.equal(stored.latestVersion, "1.2.3");
    assert.equal(stored.checkedAtMs, Date.parse("2026-12-12T12:00:00.000Z"));
  });
});

test("uses fresh disk cache, refetches after TTL, and recomputes against current version", async () => {
  await withTempDir(async (dataDir) => {
    let now = 1_000_000;
    let calls = 0;
    const fetchFn = async () => {
      calls += 1;
      return releaseResponse({ tag_name: "1.2.3" });
    };
    const first = new UpdateChecker({ dataDir, currentVersion: "1.2.0", now: () => now, fetchFn, cacheTtlMs: 100 });
    assert.equal((await first.check()).updateAvailable, true);
    const second = new UpdateChecker({ dataDir, currentVersion: "1.2.0", now: () => now + 50, fetchFn, cacheTtlMs: 100 });
    const cached = await second.check();
    assert.equal(calls, 1);
    assert.equal(cached.fromCache, true);
    assert.equal(cached.updateAvailable, true);
    second.currentVersion = "1.2.3";
    assert.equal(second.getCachedState().updateAvailable, false);
    assert.equal(second.getCachedState().status, "up-to-date");
    now += 101;
    second.now = () => now;
    await second.check();
    assert.equal(calls, 2);
  });
});

test("disabled checking never calls fetch", async () => {
  await withTempDir(async (dataDir) => {
    let calls = 0;
    const checker = new UpdateChecker({
      dataDir,
      currentVersion: "1.2.0",
      env: { CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK: " 1 " },
      fetchFn: async () => { calls += 1; return releaseResponse({ tag_name: "1.2.3" }); },
    });
    const state = await checker.check();
    assert.equal(calls, 0);
    assert.equal(state.disabled, true);
    assert.equal(state.updateAvailable, false);
    assert.equal(state.status, "disabled");
    assert.equal(checker.triggerBackgroundCheck(), null);
  });
});

function hangingFetchPromise(signal) {
  return new Promise(() => {
    // Real fetch holds a ref'd socket handle while in flight; keep the event loop alive
    // until UpdateChecker aborts the request (Node 20/22 exit early if only unref'd timers remain).
    const keepAlive = setTimeout(() => {}, 60_000);
    if (signal) {
      if (signal.aborted) {
        clearTimeout(keepAlive);
      } else {
        signal.addEventListener("abort", () => clearTimeout(keepAlive), { once: true });
      }
    }
  });
}

test("network failures, rate limits, and timeouts return error states and preserve cache", async () => {
  await withTempDir(async (dataDir) => {
    let now = 10_000;
    let calls = 0;
    const checker = new UpdateChecker({
      dataDir,
      currentVersion: "1.2.0",
      now: () => now,
      cacheTtlMs: 100,
      fetchFn: async (_url, options) => {
        calls += 1;
        if (calls === 1) return releaseResponse({ tag_name: "1.2.3" });
        if (calls === 2) throw new Error("offline");
        if (calls === 3) return releaseResponse({}, false);
        return hangingFetchPromise(options?.signal);
      },
    });
    await checker.check();
    now += 101;
    const offline = await checker.check();
    assert.equal(offline.status, "error");
    assert.equal(offline.latestVersion, "1.2.3");
    const before = Date.now();
    const background = checker.triggerBackgroundCheck();
    assert.ok(Date.now() - before < 100);
    assert.equal((await background).latestVersion, "1.2.3");
    now += 101;
    assert.equal((await checker.check()).status, "error");
    now += 101;
    const timeoutState = await checker.check({ timeoutMs: 10 });
    assert.equal(timeoutState.status, "error");
    assert.equal(timeoutState.latestVersion, "1.2.3");
  });
});

test("abort cancels a hanging request without leaving its timer active", async () => {
  await withTempDir(async (dataDir) => {
    let requestSignal;
    const checker = new UpdateChecker({
      dataDir,
      currentVersion: "1.2.0",
      timeoutMs: 60_000,
      fetchFn: async (_url, options) => {
        requestSignal = options.signal;
        return hangingFetchPromise(options?.signal);
      },
    });
    const pending = checker.check();
    await new Promise((resolve) => setImmediate(resolve));
    checker.abort();
    const state = await pending;
    assert.equal(requestSignal.aborted, true);
    assert.equal(state.status, "error");
    assert.equal(checker.timer, null);
  });
});
