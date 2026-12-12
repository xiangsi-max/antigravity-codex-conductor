"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const { AppServerClient, normalizeRateLimitsResponse } = require("../src/app-server-client");

const MOCK_CODEX = path.resolve(__dirname, "fixtures", "mock-codex.mjs");

function createMockAppClient(extra = {}) {
  let activeProv = extra.provider || null;
  const { spawn } = require("node:child_process");
  const client = new AppServerClient({
    resolver: () => ({
      ok: true,
      executable: process.execPath,
      spawnCommand: process.execPath,
      spawnPrefixArgs: [MOCK_CODEX],
      needsShellFallback: false,
      source: "test-mock",
    }),
    spawnFn: (cmd, args, opts) =>
      spawn(cmd, args, {
        ...opts,
        env: { ...process.env, ...(extra.env || {}) },
      }),
    getProvider: () => activeProv,
  });
  return {
    client,
    setProvider(p) {
      activeProv = p;
    },
  };
}

test("normalizeRateLimitsResponse normalizes 5h and 7d quota windows", () => {
  const norm = normalizeRateLimitsResponse({
    accountId: "acc_1",
    ordinaryUsageAllowed: true,
    rateLimitResetCredits: { availableCount: 3 },
    rateLimits: {
      planType: "plus",
      primary: { usedPercent: 30, windowDurationMins: 300, resetsAt: 1800000100 },
      secondary: { usedPercent: 85, windowDurationMins: 10080, resetsAt: 1800500100 },
      credits: { hasCredits: false, unlimited: false, balance: null },
    },
  });
  assert.equal(norm.planType, "plus");
  assert.equal(norm.primary.remainingPercent, 70);
  assert.equal(norm.secondary.remainingPercent, 15);
  assert.equal(norm.resetCreditsAvailable, 3);
});

test("AppServerClient performs handshake, caches model/list, reads quota, manages threads, and resets", async () => {
  const { client, setProvider } = createMockAppClient();
  try {
    const m1 = await client.listModels();
    assert.equal(m1.ok, true);
    assert.equal(m1.models.length, 2);
    assert.equal(m1.models[0].id, "o3");
    assert.equal(m1.models[0].source, "codex");
    assert.deepEqual(m1.models[0].serviceTiers, []);
    assert.equal(m1.models[0].isDefault, false);
    assert.equal(m1.models[1].isDefault, true);
    assert.deepEqual(m1.models[1].serviceTiers.map((tier) => tier.id), ["priority", "ultrafast"]);
    assert.equal(client.getCachedModelInfo("gpt-5.3-codex").defaultServiceTier, null);
    assert.equal(client.getCachedModelInfo("missing"), null);

    const openaiQuota = await client.readRateLimits();
    assert.equal(openaiQuota.ok, true);
    assert.equal(openaiQuota.available, true);
    assert.equal(openaiQuota.planType, "pro");

    // Read quota before another RPC can clear the OpenAI cache on provider switch.
    setProvider("magpie");
    const quota = await client.readRateLimits();
    assert.equal(quota.ok, true);
    assert.equal(quota.available, true);
    assert.equal(quota.planType, null);
    assert.equal(quota.primary.remainingPercent, 75);
    assert.equal(quota.secondary.remainingPercent, 60);
    assert.equal(quota.resetCreditsAvailable, 2);

    const m2 = await client.listModels();
    assert.equal(m2.ok, true);
    assert.equal(m2.models[0].id, "magpie/o3");

    const threads = await client.listThreads({ limit: 10 });
    assert.equal(threads.ok, true);
    assert.equal(threads.threads[0].threadId, "th_app_01");
    assert.equal(threads.threads[0].modelProvider, "magpie");

    const arch = await client.archiveThread("th_app_01");
    assert.equal(arch.ok, true);

    await client.reset();
    assert.equal(client.isRunning(), false);
  } finally {
    await client.close();
  }
});

test("AppServerClient degrades gracefully when rateLimits requires official login", async () => {
  const { client } = createMockAppClient({ env: { MOCK_APP_SERVER_QUOTA_MODE: "unauth" } });
  try {
    const quota = await client.readRateLimits();
    assert.equal(quota.ok, true);
    assert.equal(quota.available, false);
    assert.match(quota.reason, /authentication required/i);
  } finally {
    await client.close();
  }
});
