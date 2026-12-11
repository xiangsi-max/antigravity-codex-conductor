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
