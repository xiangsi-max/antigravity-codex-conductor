"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  DEFAULT_INTERVAL_HOURS,
  MIN_INTERVAL_HOURS,
  MAX_INTERVAL_HOURS,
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

// Mock fetches must work regardless of the developer's update-check preference.
function createChecker(options) {
  return new UpdateChecker({ env: {}, ...options });
}

function releaseResponse(data, ok = true) {
  return { ok, status: ok ? 200 : 403, json: async () => data };
}

async function waitFor(predicate, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for update-checker condition");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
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
    const checker = createChecker({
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
    const first = createChecker({ dataDir, currentVersion: "1.2.0", now: () => now, fetchFn, cacheTtlMs: 100 });
    assert.equal(first.getCacheTtlMs(), 100);
    assert.equal((await first.check()).updateAvailable, true);
    const second = createChecker({ dataDir, currentVersion: "1.2.0", now: () => now + 50, fetchFn, cacheTtlMs: 100 });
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
    const checker = createChecker({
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

test("intervalHours 0 disables auto checks but manual force still queries GitHub and updates cache", async () => {
  await withTempDir(async (dataDir) => {
    assert.equal(DEFAULT_INTERVAL_HOURS, 6);
    assert.equal(MIN_INTERVAL_HOURS, 0);
    assert.equal(MAX_INTERVAL_HOURS, 168);

    let calls = 0;
    let intervalHours = 2;
    const checker = createChecker({
      dataDir,
      currentVersion: "1.2.0",
      getIntervalHours: () => intervalHours,
      fetchFn: async () => {
        calls += 1;
        return releaseResponse({ tag_name: "1.2.4", html_url: "https://example.test/v1.2.4" });
      },
    });
    assert.equal(checker.getIntervalHours(), 2);
    assert.equal(checker.getCacheTtlMs(), 2 * 60 * 60 * 1000);
    intervalHours = 0;
    assert.equal(checker.getIntervalHours(), 0);
    assert.equal(checker.getCacheTtlMs(), Infinity);
    assert.equal(checker.getCachedState().intervalHours, 0);
    assert.equal(checker.getCachedState().autoCheckEnabled, false);
    assert.equal(checker.triggerBackgroundCheck(), null);
    assert.equal(checker.startAutoRefresh(), null);
    assert.equal(checker.autoRefreshTimer, null);
    assert.equal(calls, 0);

    const nonForced = await checker.check();
    assert.equal(nonForced.fromCache, true);
    assert.equal(calls, 0);

    const manual = await checker.check({ force: true });
    assert.equal(calls, 1);
    assert.equal(manual.latestVersion, "1.2.4");
    assert.equal(manual.updateAvailable, true);
    assert.equal(manual.fromCache, false);
    assert.equal(manual.intervalHours, 0);
    assert.equal(manual.autoCheckEnabled, false);
    const stored = JSON.parse(fs.readFileSync(path.join(dataDir, "update-check.json"), "utf8"));
    assert.equal(stored.latestVersion, "1.2.4");

    assert.equal(createChecker({ dataDir, currentVersion: "1.2.0", intervalHours: 169 }).getIntervalHours(), 6);
    checker.abort();
  });
});

test("reloads update-check.json when another process changes its mtime or size", async () => {
  await withTempDir(async (dataDir) => {
    const nowMs = Date.parse("2026-12-15T12:00:00.000Z");
    let calls = 0;
    const checker = createChecker({
      dataDir,
      currentVersion: "1.2.0",
      now: () => nowMs,
      fetchFn: async () => {
        calls += 1;
        return releaseResponse({ tag_name: "1.2.3", html_url: "https://example.test/v1.2.3" });
      },
    });
    assert.equal((await checker.check()).latestVersion, "1.2.3");
    assert.equal(calls, 1);

    const cachePath = path.join(dataDir, "update-check.json");
    const externalCache = {
      latestVersion: "2.0.0",
      releaseUrl: "https://example.test/v2.0.0",
      releaseName: "External refresh with a longer release name",
      publishedAt: "2026-12-15T11:30:00.000Z",
      checkedAt: new Date(nowMs + 1000).toISOString(),
      checkedAtMs: nowMs + 1000,
    };
    fs.writeFileSync(cachePath, JSON.stringify(externalCache, null, 2), "utf8");
    const future = new Date(Date.now() + 5000);
    fs.utimesSync(cachePath, future, future);

    const refreshed = checker.getCachedState();
    assert.equal(refreshed.latestVersion, "2.0.0");
    assert.equal(refreshed.updateAvailable, true);
    assert.equal(refreshed.checkedAt, externalCache.checkedAt);
    assert.equal(refreshed.status, "update-available");
    assert.equal(calls, 1);

    fs.rmSync(cachePath);
    assert.equal(checker.getCachedState().latestVersion, "2.0.0");
  });
});

test("periodic auto-refresh reschedules cleanly and abort clears timers", async () => {
  await withTempDir(async (dataDir) => {
    let calls = 0;
    const checker = createChecker({
      dataDir,
      currentVersion: "1.2.0",
      cacheTtlMs: 150,
      minAutoRefreshDelayMs: 120,
      fetchFn: async () => {
        calls += 1;
        return releaseResponse({ tag_name: `1.2.${calls + 2}` });
      },
    });

    await checker.startAutoRefresh();
    assert.equal(calls, 1);
    assert.ok(checker.autoRefreshTimer);
    const firstTimer = checker.autoRefreshTimer;
    checker.rescheduleAutoRefresh();
    assert.ok(checker.autoRefreshTimer);
    assert.notEqual(checker.autoRefreshTimer, firstTimer);

    await waitFor(() => calls >= 2);
    await waitFor(() => checker.inFlight === null && checker.autoRefreshTimer !== null);
    assert.equal(calls, 2);
    assert.equal(checker.getCachedState().latestVersion, "1.2.4");

    checker.abort();
    assert.equal(checker.autoRefreshTimer, null);
    assert.equal(checker._autoRefreshActive, false);
    const callsAtStop = calls;
    await new Promise((resolve) => setTimeout(resolve, 180));
    assert.equal(calls, callsAtStop);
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
    const checker = createChecker({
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
    const checker = createChecker({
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

test("falls back to same-origin GitHub releases redirect when REST API is rate limited (403/429)", async () => {
  await withTempDir(async (dataDir) => {
    const calls = [];
    const checker = createChecker({
      dataDir,
      currentVersion: "0.10.2",
      now: () => Date.parse("2026-12-15T12:00:00.000Z"),
      fetchFn: async (url, options) => {
        calls.push({ url, method: options?.method, redirect: options?.redirect });
        if (String(url).includes("api.github.com")) {
          return {
            ok: false,
            status: 403,
            headers: new Headers({ "x-ratelimit-remaining": "0" }),
            json: async () => ({ message: "API rate limit exceeded" }),
          };
        }
        return {
          ok: false,
          status: 302,
          headers: new Headers({
            location: "https://github.com/xiangsi-max/antigravity-codex-conductor/releases/tag/v0.10.4",
          }),
        };
      },
    });
    const state = await checker.check({ force: true });
    assert.equal(calls.length, 2);
    assert.equal(calls[1].method, "HEAD");
    assert.equal(calls[1].redirect, "manual");
    assert.equal(state.status, "update-available");
    assert.equal(state.updateAvailable, true);
    assert.equal(state.latestVersion, "0.10.4");
    assert.equal(
      state.releaseUrl,
      "https://github.com/xiangsi-max/antigravity-codex-conductor/releases/tag/v0.10.4"
    );

    // Cross-origin redirect must be rejected safely
    const evilChecker = createChecker({
      dataDir,
      currentVersion: "0.10.2",
      fetchFn: async (url) => {
        if (String(url).includes("api.github.com")) {
          return { ok: false, status: 429, headers: new Headers({ "retry-after": "60" }) };
        }
        return {
          ok: false,
          status: 302,
          headers: new Headers({ location: "https://evil.example/releases/tag/v9.9.9" }),
        };
      },
    });
    const evilState = await evilChecker.check({ force: true });
    assert.equal(evilState.status, "error");
    assert.equal(evilState.latestVersion, "0.10.4", "rejected redirect must preserve prior valid cache");
  });
});

test("recovers from an initial cold failure when another process subsequently writes a newer cache file", async () => {
  await withTempDir(async (dataDir) => {
    let now = 50_000;
    const checker = createChecker({
      dataDir,
      currentVersion: "0.10.4",
      now: () => now,
      fetchFn: async () => {
        throw new Error("initial offline");
      },
    });
    const failed = await checker.check({ force: true });
    assert.equal(failed.status, "error");
    assert.equal(failed.latestVersion, null);

    // Another process succeeds later and writes update-check.json for the first time
    now += 5_000;
    fs.writeFileSync(
      path.join(dataDir, "update-check.json"),
      JSON.stringify({
        latestVersion: "0.11.0",
        releaseUrl: "https://github.com/xiangsi-max/antigravity-codex-conductor/releases/tag/v0.11.0",
        checkedAt: new Date(now).toISOString(),
        checkedAtMs: now,
      }),
      "utf8"
    );

    const recovered = checker.getCachedState();
    assert.equal(recovered.status, "update-available");
    assert.equal(recovered.updateAvailable, true);
    assert.equal(recovered.latestVersion, "0.11.0");
  });
});
