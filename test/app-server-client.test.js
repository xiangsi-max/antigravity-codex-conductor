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

test("AppServerClient preserves UTF-8 characters split across stdout chunks", async () => {
  const client = new AppServerClient();
  let timer;
  const response = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error("fragmented response timed out")), 1000);
    client.pending.set(1, { resolve, reject, timer });
  });
  const frame = Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { label: "Codex 🚀 雪" } }) + "\n");
  const emojiStart = frame.indexOf(Buffer.from("🚀"));
  const splitAt = emojiStart + 1;

  client._handleStdoutChunk(frame.subarray(0, splitAt));
  client._handleStdoutChunk(frame.subarray(splitAt));

  try {
    assert.deepEqual(await response, { label: "Codex 🚀 雪" });
  } finally {
    clearTimeout(timer);
  }
});

test("AppServerClient serializes a provider switch behind in-flight initialization", async () => {
  const { EventEmitter } = require("node:events");
  const { PassThrough } = require("node:stream");
  const initializationDeferreds = [];
  const children = [];
  const client = new AppServerClient({
    resolver: () => ({
      ok: true,
      executable: "/fake/codex",
      spawnCommand: "/fake/codex",
      spawnPrefixArgs: [],
      needsShellFallback: false,
      source: "test-fake",
    }),
    spawnFn: () => {
      const child = Object.assign(new EventEmitter(), {
        pid: null,
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        killed: false,
        exitCode: null,
        signalCode: null,
        kill() { this.killed = true; this.exitCode = 0; return true; },
      });
      children.push(child);
      return child;
    },
  });
  client._rpc = (method) => {
    if (method !== "initialize") return Promise.resolve({});
    return new Promise((resolve, reject) => initializationDeferreds.push({ resolve, reject }));
  };

  const staleStart = client._ensureStarted("provider-one");
  const providerSwitchStart = client._ensureStarted("provider-two");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(children.length, 1, "only the first provider may initialize while its request is in flight");
  const staleFailure = assert.rejects(staleStart, /stale provider initialization failed/);
  initializationDeferreds[0].reject(new Error("stale provider initialization failed"));
  await staleFailure;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(children.length, 2, "provider switch should start after the stale initialization settles");
  const replacementChild = children[1];
  client.stdoutBuf = "replacement-output";
  children[0].stdout.write("stale-output\n");
  assert.equal(client.stdoutBuf, "replacement-output", "stale stdout must not corrupt the replacement process parser");
  initializationDeferreds[1].resolve({});

  await providerSwitchStart;
  assert.equal(client.proc, replacementChild);
  assert.equal(client.activeProvider, "provider-two");
  assert.equal(client.isRunning(), true);
  assert.equal(replacementChild.killed, false);
  await client.close();
});

test("AppServerClient keeps concurrent provider-sensitive model requests on their own connections", async () => {
  const { EventEmitter } = require("node:events");
  const { PassThrough } = require("node:stream");
  const spawnedProviders = [];
  const modelRequests = [];
  const client = new AppServerClient({
    resolver: () => ({
      ok: true,
      executable: "/fake/codex",
      spawnCommand: "/fake/codex",
      spawnPrefixArgs: [],
      needsShellFallback: false,
      source: "test-fake",
    }),
    spawnFn: (_command, args) => {
      const providerArg = args.find((arg) => arg.startsWith("model_provider="));
      spawnedProviders.push(providerArg || null);
      return Object.assign(new EventEmitter(), {
        pid: null,
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        killed: false,
        exitCode: null,
        signalCode: null,
        kill() { this.killed = true; this.exitCode = 0; return true; },
      });
    },
  });
  client._rpc = async (method) => {
    if (method === "initialize") return {};
    modelRequests.push({ method, provider: client.activeProvider });
    return { data: [{ id: `model-${client.activeProvider}`, isDefault: true }] };
  };

  const results = await Promise.all([
    client.listModels({ provider: "provider-b", forceRefresh: true }),
    client.listModels({ provider: "provider-c", forceRefresh: true }),
    client.listModels({ provider: "provider-d", forceRefresh: true }),
  ]);

  assert.deepEqual(
    results.map((result) => [result.ok, result.provider, result.models[0].id]),
    [
      [true, "provider-b", "model-provider-b"],
      [true, "provider-c", "model-provider-c"],
      [true, "provider-d", "model-provider-d"],
    ]
  );
  assert.deepEqual(modelRequests, [
    { method: "model/list", provider: "provider-b" },
    { method: "model/list", provider: "provider-c" },
    { method: "model/list", provider: "provider-d" },
  ]);
  assert.deepEqual(spawnedProviders, [
    'model_provider="provider-b"',
    'model_provider="provider-c"',
    'model_provider="provider-d"',
  ]);
  assert.equal(client.activeProvider, "provider-d");
  await client.close();
});

test("AppServerClient close prevents already queued operations from spawning a replacement process", async () => {
  const { EventEmitter } = require("node:events");
  const { PassThrough } = require("node:stream");
  const children = [];
  const client = new AppServerClient({
    resolver: () => ({
      ok: true,
      executable: "/fake/codex",
      spawnCommand: "/fake/codex",
      spawnPrefixArgs: [],
      needsShellFallback: false,
      source: "test-fake",
    }),
    spawnFn: () => {
      const child = Object.assign(new EventEmitter(), {
        pid: null,
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        killed: false,
        exitCode: null,
        signalCode: null,
        kill() { this.killed = true; this.exitCode = 0; return true; },
      });
      children.push(child);
      return child;
    },
  });

  const first = client.listModels({ provider: "provider-a", forceRefresh: true });
  const second = client.listModels({ provider: "provider-b", forceRefresh: true });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(children.length, 1);

  await client.close();
  const [firstResult, secondResult] = await Promise.all([first, second]);
  assert.equal(firstResult.ok, false);
  assert.match(firstResult.error, /closed/i);
  assert.equal(secondResult.ok, false);
  assert.match(secondResult.error, /closed before this queued operation started/i);
  assert.equal(children.length, 1, "close must invalidate queued provider operations instead of spawning later");
});

function createFakeAppClient() {
  const { EventEmitter } = require("node:events");
  const { PassThrough } = require("node:stream");
  const children = [];
  const client = new AppServerClient({
    resolver: () => ({ ok: true, spawnCommand: "/fake/codex", spawnPrefixArgs: [] }),
    spawnFn: () => {
      const child = Object.assign(new EventEmitter(), {
        pid: null, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
        exitCode: null, signalCode: null,
        kill() { this.exitCode = 0; return true; },
      });
      children.push(child);
      return child;
    },
  });
  client._rpc = async () => ({});
  return { client, children };
}

test("AppServerClient recovers from a broken stdin and ignores errors from replaced pipes", async () => {
  const { client, children } = createFakeAppClient();
  client._rpc = AppServerClient.prototype._rpc;
  const pending = client.listModels();
  await new Promise((resolve) => setImmediate(resolve));
  children[0].stdin.emit("error", new Error("broken pipe"));
  const failed = await pending;
  assert.equal(failed.ok, false);
  assert.match(failed.error, /stdin error: broken pipe/);
  assert.equal(client.pending.size, 0);
  assert.equal(client.proc, null);
  client._rpc = async () => ({ data: [{ id: "reconnected" }] });
  const result = await client.listModels();
  assert.equal(result.models[0].id, "reconnected");
  children[0].stdin.emit("error", new Error("late error"));
  assert.equal(client.proc, children[1]);
  await client.close();
});

test("cached UI models and quota follow the preferred provider even after a one-off override", async () => {
  const { client } = createFakeAppClient();
  client._rpc = async () => ({ data: [{ id: "override-model" }] });
  await client.listModels({ provider: "override" });
  await client.readRateLimits({ provider: "override" });
  assert.equal(client.getCachedModels(), null);
  assert.equal(client.getCachedModelInfo("override-model"), null);
  assert.equal(client.getCachedQuota(), null);
  client.getProvider = () => "override";
  assert.equal(client.getCachedModelInfo("override-model").id, "override-model");
  assert.equal(client.getCachedQuota().ok, true);
  await client.close();
});

test("AppServerClient close during provider reset never spawns the replacement", async () => {
  const { client, children } = createFakeAppClient();
  await client._ensureStarted("provider-a");
  let releaseReset;
  let resetEntered;
  const entered = new Promise((resolve) => { resetEntered = resolve; });
  const held = new Promise((resolve) => { releaseReset = resolve; });
  const closeNow = client._closeNow.bind(client);
  client._closeNow = async (...args) => {
    await closeNow(...args);
    resetEntered();
    await held;
  };
  const switching = client._ensureStarted("provider-b");
  const rejected = assert.rejects(switching, /closed before this operation started/);
  await entered;
  client._closeNow = closeNow;
  await client.close();
  releaseReset();
  await rejected;
  assert.equal(children.length, 1, "provider B must never spawn after close during reset");
  assert.equal(client.proc, null);
});

test("AppServerClient close during initialization rejects a late successful handshake", async () => {
  const { client, children } = createFakeAppClient();
  let releaseInitialization;
  const held = new Promise((resolve) => { releaseInitialization = resolve; });
  client._rpc = () => held;
  client._sendLine = () => {};
  const starting = client._ensureStarted("provider-a");
  const rejected = assert.rejects(starting, /closed before this operation started/);
  await new Promise((resolve) => setImmediate(resolve));
  await client.close();
  releaseInitialization({});
  await rejected;
  assert.equal(children.length, 1);
  assert.equal(children[0].exitCode, 0);
  assert.equal(client.proc, null);
});

for (const [method, rpcMethod] of [["listModels", "model/list"], ["readRateLimits", "account/rateLimits/read"]]) {
  test(`AppServerClient concurrent cold ${method} calls share one RPC and timestamp its completion`, async () => {
    const { client } = createFakeAppClient();
    let clock = 1000;
    client.now = () => clock;
    let calls = 0;
    client._rpc = async (name) => {
      if (name === "initialize") return {};
      assert.equal(name, rpcMethod);
      calls += 1;
      await new Promise((resolve) => setImmediate(resolve));
      clock = 3000;
      return { data: [{ id: "test-model" }] };
    };
    try {
      const results = await Promise.all(Array.from({ length: 3 }, () => client[method]({ provider: "p" })));
      assert.equal(calls, 1);
      assert.equal(results[0].ok, true);
      assert.strictEqual(results[0], results[1]);
      assert.strictEqual(results[1], results[2]);
      assert.equal(results[0].cachedAt, new Date(3000).toISOString());
    } finally {
      await client.close();
    }
  });
}

test("AppServerClient archiveThread keeps the provider selected when it was queued", async () => {
  const { EventEmitter } = require("node:events");
  const { PassThrough } = require("node:stream");
  let configuredProvider = "provider-a";
  const client = new AppServerClient({
    getProvider: () => configuredProvider,
    resolver: () => ({
      ok: true,
      executable: "/fake/codex",
      spawnCommand: "/fake/codex",
      spawnPrefixArgs: [],
      needsShellFallback: false,
      source: "test-fake",
    }),
    spawnFn: () =>
      Object.assign(new EventEmitter(), {
        pid: null,
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        killed: false,
        exitCode: null,
        signalCode: null,
        kill() { this.killed = true; this.exitCode = 0; return true; },
      }),
  });
  const archiveProviders = [];
  client._rpc = async (method) => {
    if (method === "initialize") return {};
    if (method === "thread/archive") archiveProviders.push(client.activeProvider);
    return {};
  };

  const archivePromise = client.archiveThread("thread-1");
  configuredProvider = "provider-b";
  await archivePromise;
  assert.deepEqual(archiveProviders, ["provider-a"]);
  assert.equal(client.activeProvider, "provider-a");
  await client.close();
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

test("AppServerClient validates provider before spawn (shell-fallback injection guard) and buffers redacted 8 KB stderr tail", async () => {
  const { EventEmitter } = require("node:events");
  const { PassThrough } = require("node:stream");
  const { redactSecrets, MAX_STDERR_RING_BYTES } = require("../src/app-server-client");

  // 1. Invalid provider names throw before spawnFn is ever called
  let spawnCalls = 0;
  const guarded = new AppServerClient({
    resolver: () => ({
      ok: true,
      executable: "codex.cmd",
      spawnCommand: "cmd.exe",
      spawnPrefixArgs: ["/d", "/s", "/c", "codex.cmd"],
      needsShellFallback: true,
      source: "test-shim",
    }),
    spawnFn: () => {
      spawnCalls += 1;
      throw new Error("spawnFn must not be called for invalid provider");
    },
  });

  for (const badProvider of ['x" & calc & "', "a;b", "a b"]) {
    await assert.rejects(() => guarded._ensureStarted(badProvider), /Invalid provider name/);
  }
  assert.equal(spawnCalls, 0, "spawnFn must never be called for invalid provider names");

  // 2. Valid provider name spawns normally and 8 KB stderr ring buffer captures & redacts secrets
  const { client } = createMockAppClient({ provider: "valid_prov-1.0" });
  try {
    const models = await client.listModels();
    assert.equal(models.ok, true);
  } finally {
    await client.close();
  }

  // Direct ring buffer test (> 8 KB overflow + chunk-spanning & eviction-boundary secret redaction + maxChars=1 emoji + cmd.exe no-double-shell)
  let stderrStream;
  let capturedSpawnOpts = null;
  const ringClient = new AppServerClient({
    maxStderrBytes: MAX_STDERR_RING_BYTES,
    resolver: () => ({
      ok: true,
      executable: process.platform === "win32" ? "C:\\tools\\codex.cmd" : "/fake/codex",
      spawnCommand: process.platform === "win32" ? "C:\\Windows\\System32\\cmd.exe" : "/fake/codex",
      spawnPrefixArgs: process.platform === "win32" ? ["/d", "/s", "/c", "C:\\tools\\codex.cmd"] : [],
      needsShellFallback: process.platform === "win32",
      source: "test-fake",
    }),
    spawnFn: (_cmd, _args, opts) => {
      capturedSpawnOpts = opts;
      const stdin = new PassThrough();
      const stdout = new PassThrough();
      stderrStream = new PassThrough();
      const child = Object.assign(new EventEmitter(), {
        pid: 55555,
        stdin,
        stdout,
        stderr: stderrStream,
        killed: false,
        exitCode: null,
        kill() { this.killed = true; return true; },
      });
      stdin.on("data", (chunk) => {
        const lines = chunk.toString("utf8").split("\n").filter(Boolean);
        for (const line of lines) {
          const msg = JSON.parse(line);
          if (msg.method === "initialize") {
            stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} })}\n`);
          }
        }
      });
      return child;
    },
  });

  try {
    await ringClient._ensureStarted("valid-prov.1");
    assert.equal(capturedSpawnOpts.shell, false, "cmd.exe wrapper must not set shell: true (prevents double shell and DEP0190)");

    // Span a secret across BOTH a chunk split AND the 8 KB ring eviction boundary
    stderrStream.write("OLD_PREFIX_".repeat(900) + "\n");
    stderrStream.write("BOUNDARY_SECRET auth=Bearer split_chunk_part1_");
    stderrStream.write("part2_TOPSECRET_999999999 key=sk-chunked_");
    stderrStream.write("SECRET_VALUE_8888888\n");
    stderrStream.write("MID_FILLER_".repeat(720) + "\n"); // pushes BOUNDARY_SECRET near/across 8 KB ring boundary
    stderrStream.write("TAIL_DIAG auth=Bearer eyJhbGciOiJIUzI1NiJ9.secret key=sk-proj-abc123456789 end🚀\n");
    await new Promise((r) => setTimeout(r, 30));

    assert.ok(ringClient._stderrBuf.length <= MAX_STDERR_RING_BYTES);
    const tail = ringClient.getStderrTail(2000);
    assert.match(tail, /TAIL_DIAG/);
    assert.match(tail, /Bearer \[REDACTED\]/);
    assert.match(tail, /sk-\[REDACTED\]/);
    assert.ok(!tail.includes("eyJhbGciOiJIUzI1NiJ9"), "Bearer token must be redacted");
    assert.ok(!tail.includes("sk-proj-abc123456789"), "sk-... secret must be redacted");
    assert.ok(!tail.includes("TOPSECRET_999999999"), "chunk/ring-spanning Bearer secret must never leak");
    assert.ok(!tail.includes("SECRET_VALUE_8888888"), "chunk/ring-spanning sk- secret must never leak");
    assert.equal(redactSecrets("Bearer tok123 and sk-test9999"), "Bearer [REDACTED] and sk-[REDACTED]");

    // Single-code-unit tail on trailing emoji must return "" (never a lone low surrogate)
    const tinyClient = new AppServerClient();
    tinyClient._appendStderr("hi🚀");
    assert.equal(tinyClient.getStderrTail(1), "");
    assert.equal(tinyClient.getStderrTail(2), "🚀");

    // Streaming redaction across >2 KB unterminated lines (sk-, oversized sk-, oversized Bearer, Bearer + huge whitespace, surrogate cut)
    const streamClient1 = new AppServerClient({ maxStderrBytes: MAX_STDERR_RING_BYTES });
    streamClient1._appendStderr("x".repeat(2050) + " sk-proj");
    streamClient1._appendStderr("SECRET_API_KEY_TAIL_99999\n");
    const s1Tail = streamClient1.getStderrTail(4000);
    assert.match(s1Tail, /sk-\[REDACTED\]/);
    assert.ok(!s1Tail.includes("SECRET_API_KEY_TAIL_99999"), "unterminated long line sk- continuation must never leak");

    const streamClient2 = new AppServerClient({ maxStderrBytes: MAX_STDERR_RING_BYTES });
    streamClient2._appendStderr("sk-" + "A".repeat(2500));
    streamClient2._appendStderr("OVERSIZED_SK_TAIL_77777 after_sk\n");
    const s2Tail = streamClient2.getStderrTail(4000);
    assert.match(s2Tail, /sk-\[REDACTED\] after_sk/);
    assert.ok(!s2Tail.includes("OVERSIZED_SK_TAIL_77777"), "oversized sk- token continuation must be discarded");
    assert.ok(!s2Tail.includes("AAAA"), "oversized sk- token body must never appear");

    const streamClient3 = new AppServerClient({ maxStderrBytes: MAX_STDERR_RING_BYTES });
    streamClient3._appendStderr("Bearer " + "B".repeat(2500));
    streamClient3._appendStderr("OVERSIZED_BEARER_TAIL_66666 ok_after\n");
    const s3Tail = streamClient3.getStderrTail(4000);
    assert.match(s3Tail, /Bearer \[REDACTED\] ok_after/);
    assert.ok(!s3Tail.includes("OVERSIZED_BEARER_TAIL_66666"), "oversized Bearer continuation must be discarded");
    assert.ok(!s3Tail.includes("BBBB"), "oversized Bearer body must never appear");

    const streamClient4 = new AppServerClient({ maxStderrBytes: MAX_STDERR_RING_BYTES });
    streamClient4._appendStderr("p".repeat(2050) + " Bearer" + " ".repeat(2600));
    streamClient4._appendStderr("DELAYED_JWT_SECRET_55555\n");
    const s4Tail = streamClient4.getStderrTail(4000);
    assert.match(s4Tail, /Bearer \[REDACTED\]/);
    assert.ok(!s4Tail.includes("DELAYED_JWT_SECRET_55555"), "Bearer followed by >2KB whitespace must still redact token");

    const streamClient5 = new AppServerClient({ maxStderrBytes: MAX_STDERR_RING_BYTES });
    streamClient5._appendStderr("z".repeat(2040) + "🚀" + "y".repeat(15));
    streamClient5._appendStderr("end\n");
    const s5Tail = streamClient5.getStderrTail(4000);
    assert.ok(!s5Tail.includes("\uFFFD"), "long unterminated line cut must never split UTF-16 surrogate pair");
    assert.ok(s5Tail.includes("🚀" + "y".repeat(15) + "end"));

    // Long unterminated line with sk-... followed by 1..15 punctuation/query chars must NEVER slice inside the secret
    for (const [label, payload, forbidden] of [
      ["query-param", "x".repeat(2048) + "=sk-proj-TOPSECRET1234567890&v=1", "TOPSECRET1234567890"],
      ["long-url", "INFO ".repeat(350) + "https://api.example.com/" + "a".repeat(520) + "?api_key=sk-LIVE9999888877776666&ok=1", "888877776666"],
      ["trailing-dot", "x".repeat(2048) + "=sk-ABCD1234567890123456.", "234567890123456"],
      ["short-prefix-before-cut", "x".repeat(2048) + "=sk-abcDEFGHIJKL&v=1", "DEFGHIJKL"],
    ]) {
      const sc = new AppServerClient({ maxStderrBytes: MAX_STDERR_RING_BYTES });
      sc._appendStderr(payload);
      // Verify raw ring buffer never holds unredacted secret bytes even before newline
      assert.ok(!sc._stderrBuf.toString("utf8").includes(forbidden), `${label}: raw _stderrBuf leaked secret`);
      sc._appendStderr("\n");
      const out = sc.getStderrTail(4000);
      assert.match(out, /sk-\[REDACTED\]/, `${label}: expected redacted marker`);
      assert.ok(!out.includes(forbidden), `${label}: getStderrTail leaked secret suffix`);
    }

    // Unicode whitespace delimiter after long Bearer token must redact cleanly in _stderrBuf (Case 3 uses \s)
    const uniClient = new AppServerClient({ maxStderrBytes: MAX_STDERR_RING_BYTES });
    uniClient._appendStderr("x".repeat(1500) + " Bearer " + "U".repeat(600) + "ENDSECRET\u00a0tail");
    assert.ok(!uniClient._stderrBuf.toString("utf8").includes("ENDSECRET"), "Unicode whitespace after Bearer must not leak into _stderrBuf");
    uniClient._appendStderr("\n");
    const uniTail = uniClient.getStderrTail(4000);
    assert.match(uniTail, /Bearer \[REDACTED\]\u00a0tail/);
    assert.ok(!uniTail.includes("ENDSECRET"));

    // Cross-newline Bearer marker split across chunks + ring eviction must redact credential before ring insertion
    const nlBearer = new AppServerClient({ maxStderrBytes: 256 });
    nlBearer._appendStderr("Authorization: Bearer\n");
    nlBearer._appendStderr("CROSS_LINE_JWT_SECRET_44444\n");
    assert.ok(!nlBearer._stderrBuf.toString("utf8").includes("CROSS_LINE_JWT_SECRET_44444"), "cross-newline Bearer secret must never enter _stderrBuf");
    nlBearer._appendStderr("post_line_ok\n" + "F".repeat(120) + "\n");
    const nlTail = nlBearer.getStderrTail(2000);
    assert.ok(!nlTail.includes("CROSS_LINE_JWT_SECRET_44444"), "cross-newline Bearer secret must never leak after eviction");
    assert.match(nlTail, /post_line_ok/);

    // Consecutive Bearer markers (single chunk and split across newline) must still redact the following credential in _stderrBuf
    const consec1 = new AppServerClient({ maxStderrBytes: 256 });
    consec1._appendStderr("Authorization: Bearer\nBearer CONSEC_SINGLE_SECRET_111\n");
    assert.ok(!consec1._stderrBuf.toString("utf8").includes("CONSEC_SINGLE_SECRET_111"), "single-chunk consecutive Bearer leaked into _stderrBuf");
    assert.ok(!consec1.getStderrTail(2000).includes("CONSEC_SINGLE_SECRET_111"));

    const consec2 = new AppServerClient({ maxStderrBytes: 256 });
    consec2._appendStderr("Authorization: Bearer\n");
    consec2._appendStderr("Bearer CONSEC_SPLIT_SECRET_222\n");
    assert.ok(!consec2._stderrBuf.toString("utf8").includes("CONSEC_SPLIT_SECRET_222"), "split consecutive Bearer leaked into _stderrBuf");
    assert.ok(!consec2.getStderrTail(2000).includes("CONSEC_SPLIT_SECRET_222"));

    // Every split position inside a second `Bearer` marker preceded by >512 spaces must never trigger premature discard mode
    for (let split = 1; split <= 6; split += 1) {
      const part1 = "Bearer".slice(0, split);
      const part2 = "Bearer".slice(split);
      const secret = `PARTIAL_BEARER_SECRET_${split}_99999`;
      const pc = new AppServerClient({ maxStderrBytes: MAX_STDERR_RING_BYTES });
      pc._appendStderr("p".repeat(1600) + " Bearer" + " ".repeat(600) + part1);
      pc._appendStderr(`${part2} ${secret}\n`);
      assert.ok(!pc._stderrBuf.toString("utf8").includes(secret), `split=${split}: leaked into _stderrBuf`);
      assert.ok(!pc.getStderrTail(4000).includes(secret), `split=${split}: leaked in getStderrTail`);
      assert.match(pc.getStderrTail(4000), /Bearer \[REDACTED\]/);
    }

    // Single oversized (>8 KB) newline-terminated diagnostic retains its trailing error text after eviction
    const bigDiag = new AppServerClient({ maxStderrBytes: MAX_STDERR_RING_BYTES });
    bigDiag._appendStderr("ERROR: " + "x".repeat(MAX_STDERR_RING_BYTES + 1200) + " FINAL_FATAL_ERROR_MARKER\n");
    const bigTail = bigDiag.getStderrTail(2000);
    assert.match(bigTail, /FINAL_FATAL_ERROR_MARKER\n$/);
  } finally {
    await ringClient.close();
  }
});

test("AppServerClient.close falls back to direct child.kill and logs diagnostic when Windows taskkill fails", async () => {
  if (process.platform !== "win32") return;
  let killSignal = null;
  const fakeChild = {
    pid: 77777,
    exitCode: null,
    signalCode: null,
    kill(sig) {
      killSignal = sig;
      return true;
    },
  };
  const client = new AppServerClient({
    execFileFn: (_cmd, _args, _opts, cb) => {
      const err = Object.assign(new Error("Access is denied"), { code: 1 });
      cb(err, "", "ERROR: Access is denied.");
    },
  });
  client.proc = /** @type {any} */ (fakeChild);
  await client.close();
  assert.equal(killSignal, "SIGKILL", "must fall back to direct child.kill when taskkill fails");
  assert.match(client.getStderrTail(2000), /taskkill failed for pid 77777.*Access is denied/i);
});

test("AppServerClient keys _modelsCache by provider and rejects invalid readRateLimits provider names", async () => {
  const { EventEmitter } = require("node:events");
  const { PassThrough } = require("node:stream");
  const children = [];
  const client = new AppServerClient({
    resolver: () => ({
      ok: true,
      executable: "/fake/codex",
      spawnCommand: "/fake/codex",
      spawnPrefixArgs: [],
      needsShellFallback: false,
      source: "test-fake",
    }),
    spawnFn: () => {
      const child = Object.assign(new EventEmitter(), {
        pid: null,
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        killed: false,
        exitCode: null,
        signalCode: null,
        kill() { this.killed = true; this.exitCode = 0; return true; },
      });
      children.push(child);
      return child;
    },
  });
  let failProviderB = true;
  client._rpc = async (method) => {
    if (method === "initialize") return {};
    if (method === "model/list") {
      if (client.activeProvider === "provider-b" && failProviderB) {
        throw new Error("provider-b model/list failed");
      }
      return { data: [{ id: `model-${client.activeProvider}`, isDefault: true }] };
    }
    return {};
  };

  const resA = await client.listModels({ provider: "provider-a" });
  assert.equal(resA.ok, true);
  assert.equal(resA.models[0].id, "model-provider-a");

  // Simulate provider-a exiting unexpectedly (leaving _modelsCache populated for provider-a)
  children[0].emit("exit", 1);
  // Late stderr arriving right after exit (before close/replacement) is still captured
  children[0].stderr.write("late-stderr-after-exit\n");
  assert.match(client.getStderrTail(200), /late-stderr-after-exit/);

  const resBFail = await client.listModels({ provider: "provider-b" });
  assert.equal(resBFail.ok, false);
  const resBSecond = await client.listModels({ provider: "provider-b" });
  assert.equal(resBSecond.ok, false, "provider-b must never inherit provider-a cached models");

  const badRate = await client.readRateLimits({ provider: "bad auth" });
  assert.equal(badRate.ok, false, "invalid provider name containing 'auth' must not degrade as ok:true");
  assert.equal(client._quotaCache, null);
  await client.close();
});
