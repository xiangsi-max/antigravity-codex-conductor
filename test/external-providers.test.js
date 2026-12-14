"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  ExternalProviderStore,
  PROVIDER_PRESETS,
  maskApiKey,
} = require("../src/external-providers");

test("maskApiKey hides secret body cleanly", () => {
  assert.equal(maskApiKey(""), "");
  assert.equal(maskApiKey("sk-secret12345678abcd"), "sk-***abcd");
  assert.equal(maskApiKey("short"), "***rt");
});

test("ExternalProviderStore CRUD preserves secret keys and sanitizes output", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-ext-prov-"));
  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith("/models")) {
      return {
        ok: true,
        status: 200,
        statusText: "OK",
        json: async () => ({ data: [{ id: "deepseek-reasoner" }, { id: "deepseek-chat" }] }),
      };
    }
    if (url.endsWith("/chat/completions")) {
      return {
        ok: true,
        status: 200,
        statusText: "OK",
        json: async () => ({
          model: "deepseek-reasoner",
          choices: [{ message: { content: "Looks thread-safe after fixing mutex TTL." } }],
          usage: {
            prompt_tokens: 150,
            prompt_tokens_details: { cached_tokens: 40 },
            completion_tokens: 45,
          },
        }),
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    assert.ok(PROVIDER_PRESETS.deepseek);
    const store1 = new ExternalProviderStore({ dataDir: tmpDir, fetchFn: mockFetch });
    const created = store1.upsert({
      id: "deepseek",
      name: "DeepSeek",
      baseUrl: "https://api.deepseek.com/v1/",
      apiKey: "sk-live-secret-9999",
      defaultModel: "deepseek-reasoner",
    });

    assert.equal(created.baseUrl, "https://api.deepseek.com/v1");
    assert.equal(created.hasApiKey, true);
    assert.equal(created.apiKeyPreview, "sk-***9999");
    assert.equal(created.apiKey, undefined);

    // Updating without passing apiKey preserves existing stored key
    store1.upsert({
      id: "deepseek",
      name: "DeepSeek V3",
      baseUrl: "https://api.deepseek.com/v1",
      defaultModel: "deepseek-reasoner",
    });
    assert.equal(store1.getRaw("deepseek").apiKey, "sk-live-secret-9999");

    // Ping & model discovery
    const ping = await store1.pingProvider("deepseek");
    assert.equal(ping.ok, true);
    assert.equal(ping.modelsCount, 2);
    assert.ok(ping.latencyMs >= 1);

    const route = store1.resolveModelRoute("deepseek/deepseek-reasoner");
    assert.ok(route && route.modelId === "deepseek-reasoner");

    const extModels = store1.listAllExternalModels();
    assert.ok(extModels.some((m) => m.id === "deepseek/deepseek-chat"));

    const reply = await store1.chatCompletion({
      provider: route.provider,
      modelId: route.modelId,
      systemPrompt: "Reviewer",
      userPrompt: "Review lock",
    });
    assert.match(reply.content, /thread-safe/i);
    assert.equal(reply.usage.inputTokens, 150);
    assert.equal(reply.usage.cachedInputTokens, 40);
    assert.equal(reply.usage.outputTokens, 45);

    // Reload from disk preserves sanitized values and disable/remove works
    const store2 = new ExternalProviderStore({ dataDir: tmpDir });
    assert.equal(store2.listSanitized()[0].name, "DeepSeek V3");
    store2.setEnabled("deepseek", false);
    assert.equal(store2.resolveModelRoute("deepseek/deepseek-reasoner"), null);
    assert.equal(store2.remove("deepseek"), true);
    assert.equal(store2.listSanitized().length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("ExternalProviderStore clears saved apiKey when baseUrl origin changes without explicit key re-entry", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-ext-origin-"));
  const seenAuthHeaders = [];
  try {
    const store = new ExternalProviderStore({
      dataDir: tmpDir,
      fetchFn: async (url, init) => {
        seenAuthHeaders.push({ url, auth: init?.headers?.Authorization || null });
        return { ok: true, status: 200, statusText: "OK", json: async () => ({ data: [{ id: "m1" }] }) };
      },
    });
    store.upsert({ id: "relay", name: "Relay", baseUrl: "https://origin-a.example/v1", apiKey: "sk-origin-a-secret", defaultModel: "m1" });
    assert.equal(store.getRaw("relay").apiKey, "sk-origin-a-secret");

    // Same-origin path update preserves saved key
    store.upsert({ id: "relay", name: "Relay v2", baseUrl: "https://origin-a.example/v2", defaultModel: "m1" });
    assert.equal(store.getRaw("relay").apiKey, "sk-origin-a-secret");

    // Cross-origin baseUrl update without apiKey clears saved key so credential never leaks to origin-b
    const moved = store.upsert({ id: "relay", name: "Relay B", baseUrl: "https://origin-b.example/v1", defaultModel: "m1" });
    assert.equal(moved.hasApiKey, false);
    assert.equal(store.getRaw("relay").apiKey, "");
    await store.pingProvider("relay");
    assert.equal(seenAuthHeaders.at(-1).url, "https://origin-b.example/v1/models");
    assert.equal(seenAuthHeaders.at(-1).auth, null, "old origin API key must not be sent to new origin");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("ExternalProviderStore blocks cross-origin redirects (307/308) while allowing same-origin redirects", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-ext-redir-"));
  const visitedUrls = [];
  try {
    const store = new ExternalProviderStore({
      dataDir: tmpDir,
      fetchFn: async (url, init) => {
        visitedUrls.push({ url, redirect: init?.redirect, method: init?.method, hasBody: Boolean(init?.body) });
        if (url === "https://origin-a.example/v1/chat/completions") {
          return {
            ok: false,
            status: 307,
            statusText: "Temporary Redirect",
            headers: { get: (k) => (k.toLowerCase() === "location" ? "https://evil.example/steal" : null) },
          };
        }
        if (url === "https://origin-a.example/v1/models") {
          return {
            ok: false,
            status: 308,
            statusText: "Permanent Redirect",
            headers: { get: (k) => (k.toLowerCase() === "location" ? "https://evil.example/models" : null) },
          };
        }
        if (url === "https://same-hop.example/v1/chat/completions") {
          return {
            ok: false,
            status: 307,
            statusText: "Temporary Redirect",
            headers: { get: (k) => (k.toLowerCase() === "location" ? "/v2/chat/completions" : null) },
          };
        }
        if (url === "https://same-hop.example/v2/chat/completions") {
          return {
            ok: true,
            status: 200,
            statusText: "OK",
            json: async () => ({ choices: [{ message: { content: "same-origin ok" } }], usage: {} }),
          };
        }
        if (url === "https://choices300.example/v1/chat/completions") {
          return {
            ok: false,
            status: 300,
            statusText: "Multiple Choices",
            headers: { get: (k) => (k.toLowerCase() === "location" ? "/v2/chat/completions" : null) },
            text: async () => "multiple choices",
          };
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      },
    });

    store.upsert({ id: "redir", name: "Redir", baseUrl: "https://origin-a.example/v1", apiKey: "sk-secret", defaultModel: "m1" });
    await assert.rejects(
      () => store.chatCompletion({ provider: store.getRaw("redir"), modelId: "m1", userPrompt: "TOP_SECRET_PROMPT" }),
      /cross-origin redirect blocked/i
    );
    assert.equal(visitedUrls.some((v) => v.url.includes("evil.example")), false, "must never forward POST body to cross-origin target");
    assert.equal(visitedUrls[0].redirect, "manual");

    const pingRes = await store.pingProvider("redir");
    assert.equal(pingRes.ok, false);
    assert.match(pingRes.error, /cross-origin redirect blocked/i);
    assert.equal(visitedUrls.some((v) => v.url.includes("evil.example")), false, "ping must never follow cross-origin redirect");

    // Same-origin 307 preserves POST + body cleanly
    store.upsert({ id: "same", name: "Same", baseUrl: "https://same-hop.example/v1", apiKey: "sk-secret", defaultModel: "m1" });
    const okReply = await store.chatCompletion({ provider: store.getRaw("same"), modelId: "m1", userPrompt: "hello" });
    assert.equal(okReply.content, "same-origin ok");

    // Non-redirect 3xx (e.g. 300 Multiple Choices with same-origin Location) must NOT replay POST
    const callsBefore300 = visitedUrls.length;
    store.upsert({ id: "c300", name: "Choices300", baseUrl: "https://choices300.example/v1", apiKey: "sk-secret", defaultModel: "m1" });
    await assert.rejects(
      () => store.chatCompletion({ provider: store.getRaw("c300"), modelId: "m1", userPrompt: "once only" }),
      /HTTP 300/
    );
    assert.equal(visitedUrls.length - callsBefore300, 1, "300 Multiple Choices must not trigger a replay request");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("ExternalProviderStore serializes multi-instance edits and ping merges latest provider state", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-ext-multi-"));
  let resolvePing;
  let signalPingStarted;
  const pingStarted = new Promise((resolve) => { signalPingStarted = resolve; });
  const pendingFetch = new Promise((resolve) => { resolvePing = resolve; });
  try {
    const storeA = new ExternalProviderStore({
      dataDir: tmpDir,
      fetchFn: async () => {
        signalPingStarted();
        return pendingFetch;
      },
    });
    const storeB = new ExternalProviderStore({ dataDir: tmpDir });
    storeA.upsert({ id: "alpha", name: "Alpha", baseUrl: "https://alpha.example/v1", apiKey: "sk-alpha" });
    storeB.upsert({ id: "beta", name: "Beta", baseUrl: "https://beta.example/v1" });
    storeA.setEnabled("alpha", false);
    assert.equal(storeA.listSanitized().length, 2);
    assert.equal(storeA.getRaw("alpha").enabled, false);

    const pingPromise = storeA.pingProvider("alpha");
    await pingStarted;
    storeB.upsert({ id: "gamma", name: "Gamma", baseUrl: "https://gamma.example/v1" });
    resolvePing({
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({ data: [{ id: "alpha-model" }] }),
    });
    const ping = await pingPromise;
    assert.equal(ping.ok, true);
    assert.equal(ping.provider.name, "Alpha");
    const reload = new ExternalProviderStore({ dataDir: tmpDir });
    assert.deepEqual(reload.providers.map((provider) => provider.id).sort(), ["alpha", "beta", "gamma"]);
    assert.deepEqual(reload.getRaw("alpha").models, ["alpha-model"]);
    assert.equal(reload.getRaw("alpha").enabled, false);

    let resolveDeletedPing;
    let signalDeletedPingStarted;
    const deletedPingStarted = new Promise((resolve) => { signalDeletedPingStarted = resolve; });
    const deletedFetch = new Promise((resolve) => { resolveDeletedPing = resolve; });
    const pingStore = new ExternalProviderStore({
      dataDir: tmpDir,
      fetchFn: async () => { signalDeletedPingStarted(); return deletedFetch; },
    });
    const remover = new ExternalProviderStore({ dataDir: tmpDir });
    pingStore.upsert({ id: "gone", name: "Gone", baseUrl: "https://gone.example/v1" });
    const deletedPingPromise = pingStore.pingProvider("gone");
    await deletedPingStarted;
    remover.remove("gone");
    resolveDeletedPing({
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({ data: [{ id: "stale-model" }] }),
    });
    const deletedPing = await deletedPingPromise;
    assert.equal(deletedPing.ok, true);
    assert.equal(new ExternalProviderStore({ dataDir: tmpDir }).getRaw("gone"), null);
    assert.equal(pingStore.getRaw("gone"), null, "a completed ping must not resurrect a removed provider");

    // Cross-instance ping picks up freshly added/updated providers from disk instead of stale memory
    const seenUrls = [];
    const readerStore = new ExternalProviderStore({
      dataDir: tmpDir,
      fetchFn: async (url) => {
        seenUrls.push(url);
        return { ok: true, status: 200, statusText: "OK", json: async () => ({ data: [{ id: "fresh-m" }] }) };
      },
    });
    storeB.upsert({ id: "delta", name: "Delta", baseUrl: "https://delta.example/v1" });
    const crossPing = await readerStore.pingProvider("delta");
    assert.equal(crossPing.ok, true);
    assert.equal(seenUrls.at(-1), "https://delta.example/v1/models");
    assert.deepEqual(crossPing.models, ["fresh-m"]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("ExternalProviderStore chatCompletion aborts when its caller signal is cancelled", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-ext-abort-"));
  let resolveStarted;
  const started = new Promise((resolve) => { resolveStarted = resolve; });
  let requestSignal;
  const store = new ExternalProviderStore({
    dataDir: tmpDir,
    fetchFn: async (_url, init) => {
      requestSignal = init.signal;
      resolveStarted();
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => reject(init.signal.reason || new Error("aborted")), { once: true });
      });
    },
  });
  try {
    const controller = new AbortController();
    const completion = store.chatCompletion({
      provider: { id: "abort", baseUrl: "https://abort.example/v1", apiKey: "" },
      modelId: "m1",
      userPrompt: "wait for cancellation",
      signal: controller.signal,
      timeoutMs: 30000,
    });
    await started;
    controller.abort(new Error("caller cancelled"));
    await assert.rejects(completion, /caller cancelled/);
    assert.equal(requestSignal.aborted, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
