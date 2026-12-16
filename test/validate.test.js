"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  assertProviderName,
  assertSafeModelId,
  normalizeReasoningEffort,
  assertSafeShellFallbackArgs,
  sliceTailCharsSafe,
  validateToolArguments,
  projectToolArguments,
} = require("../src/validate");
const { createConductorServer } = require("../src/server");

test("assertProviderName accepts safe identifiers and rejects shell metacharacters and whitespace", () => {
  for (const ok of ["magpie", "custom", "my_prov-1.0", "OpenAI.Relay_2"]) {
    assert.equal(assertProviderName(ok), ok);
  }
  for (const bad of ["", "   ", 'x" & calc & "', "a;b", "a b", "foo|bar", "$(id)", "a\nb", null, 123]) {
    assert.throws(() => assertProviderName(bad), /Invalid provider name/);
  }
});

test("validateToolArguments enforces declared required, type, enum, maxLength, minimum, maximum and ignores undeclared keys", () => {
  const schema = {
    type: "object",
    required: ["name"],
    properties: {
      name: { type: "string", maxLength: 10 },
      count: { type: "integer", minimum: 1, maximum: 5 },
      ratio: { type: "number", minimum: 0, maximum: 1 },
      flag: { type: "boolean" },
      mode: { type: "string", enum: ["fast", "slow"] },
      meta: { type: "object" },
      tags: { type: "array", items: { type: "string" } },
      flexible: { description: "untyped field" },
    },
  };

  assert.deepEqual(
    validateToolArguments(schema, { name: "ok", count: 3, ratio: 0.5, flag: true, mode: "fast", meta: {}, tags: ["a"], flexible: { any: 1 }, undeclaredExtra: "ignored" }),
    { ok: true }
  );

  const missing = validateToolArguments(schema, {});
  assert.equal(missing.ok, false);
  assert.equal(missing.field, "name");

  const wrongType = validateToolArguments(schema, { name: {} });
  assert.equal(wrongType.ok, false);
  assert.match(wrongType.error, /'name': expected string, got object/);

  const nonInt = validateToolArguments(schema, { name: "ok", count: 1.5 });
  assert.equal(nonInt.ok, false);
  assert.match(nonInt.error, /'count': expected integer/);

  const tooLow = validateToolArguments(schema, { name: "ok", count: 0 });
  assert.equal(tooLow.ok, false);
  assert.match(tooLow.error, /'count'.*minimum 1/);

  const tooHigh = validateToolArguments(schema, { name: "ok", count: 6 });
  assert.equal(tooHigh.ok, false);
  assert.match(tooHigh.error, /'count'.*maximum 5/);

  const tooLong = validateToolArguments(schema, { name: "01234567890" });
  assert.equal(tooLong.ok, false);
  assert.match(tooLong.error, /'name'.*maxLength 10/);

  const badEnum = validateToolArguments(schema, { name: "ok", mode: "turbo" });
  assert.equal(badEnum.ok, false);
  assert.match(badEnum.error, /'mode': expected one of/);

  const badObj = validateToolArguments(schema, { name: "ok", meta: [] });
  assert.equal(badObj.ok, false);
  assert.match(badObj.error, /'meta': expected object, got array/);

  const badItem = validateToolArguments(schema, { name: "ok", tags: ["a", 42] });
  assert.equal(badItem.ok, false);
  assert.match(badItem.error, /'tags\[1\]': expected string, got number/);

  const nanVal = validateToolArguments(schema, { name: "ok", ratio: NaN });
  assert.equal(nanVal.ok, false);
  assert.match(nanVal.error, /expected number, got NaN/);

  const infVal = validateToolArguments(schema, { name: "ok", ratio: Infinity });
  assert.equal(infVal.ok, false);
  assert.match(infVal.error, /expected number, got non-finite number/);

  const nullArgs = validateToolArguments(schema, null);
  assert.equal(nullArgs.ok, false);
  assert.match(nullArgs.error, /expected object, got null/);

  assert.deepEqual(projectToolArguments(schema, { name: "ok", undeclaredExtra: 123 }), { name: "ok" });

  // sliceTailCharsSafe handles maxChars === 1 and 2 on trailing 4-byte emoji without lone surrogates, plus non-finite/fractional inputs
  assert.equal(sliceTailCharsSafe("abc🚀", 1), "");
  assert.equal(sliceTailCharsSafe("abc🚀", 2), "🚀");
  assert.equal(sliceTailCharsSafe("abc🚀", 3), "c🚀");
  assert.equal(sliceTailCharsSafe("abc🚀", 2.9), "🚀");
  assert.equal(sliceTailCharsSafe("abc", 0.5), "");
  assert.equal(sliceTailCharsSafe("abc", NaN), "");
  assert.equal(sliceTailCharsSafe("abc", undefined), "");
  assert.equal(sliceTailCharsSafe("abc", -5), "");
  assert.equal(sliceTailCharsSafe("abc", Infinity), "abc");

  // assertSafeShellFallbackArgs allows paths with spaces and allowlisted -c config flags while blocking cmd metacharacters & arbitrary keys
  assert.doesNotThrow(() =>
    assertSafeShellFallbackArgs([
      "exec",
      "-C",
      "C:\\Users\\Alice Smith\\My Repo",
      "-c",
      'model_provider="magpie"',
      "-c",
      'service_tier="priority"',
      "-c",
      'model_reasoning_effort="high"',
      "-",
    ])
  );
  assert.throws(() => assertSafeShellFallbackArgs(["exec", "-m", "gpt-5 & calc"]), /Unsafe character/);
  assert.throws(() => assertSafeShellFallbackArgs(["exec", "review", "--title", "bad|pipe"]), /Unsafe character/);
  assert.throws(() => assertSafeShellFallbackArgs(["exec", "-c", 'service_tier="fast&calc"']), /Unsafe or disallowed '-c'/);
  assert.throws(() => assertSafeShellFallbackArgs(["exec", "-c", 'model_provider="a|b"']), /Unsafe or disallowed '-c'/);
  assert.throws(() => assertSafeShellFallbackArgs(["exec", "-c", 'arbitrary_key="value"']), /Unsafe or disallowed '-c'/);
  assert.throws(() => assertSafeShellFallbackArgs(["exec", "-c", "arbitrary_key=value"]), /Unsafe or disallowed '-c'/);
  assert.throws(() => assertSafeShellFallbackArgs(["exec", "-c", "model_provider=magpie"]), /Unsafe or disallowed '-c'/);
  assert.throws(() => assertSafeShellFallbackArgs(["exec", "-c"]), /Missing config assignment/);
});

test("MCP server rejects invalid tool argument types with isError + field name and never false-positives on minimal valid args for all 36 tools", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-val-"));
  const server = createConductorServer({
    dataDir: tmpDir,
    autoCheckUpdates: false,
    homeDir: tmpDir,
    env: { ...process.env, DSH_HOME: path.join(tmpDir, ".dsh"), PATH: "" },
  });
  try {
    await server.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: { extensions: { "io.modelcontextprotocol/ui": {} } } },
    });
    const { result: { tools } } = await server.handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    assert.equal(tools.length, 36);

    // Explicit invalid type on codex_status({ taskId: {} })
    const badStatus = await server.handleMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "codex_status", arguments: { taskId: {} } },
    });
    assert.equal(badStatus.result.isError, true);
    assert.match(badStatus.result.content[0].text, /taskId/);
    assert.match(badStatus.result.content[0].text, /expected string, got object/);

    // Undeclared extra keys are ignored without error AND stripped before reaching handlers
    const extraKey = await server.handleMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "codex_list_tasks", arguments: { undeclaredKey: "should-be-ignored" } },
    });
    assert.equal(extraKey.result.isError, undefined);

    // Handler-level projection test: undeclared collaborationEnabled/preferredProvider passed to codex_ui_update_settings have no effect
    const beforeSettings = server.store.getSettings();
    assert.equal(beforeSettings.collaborationEnabled, false);
    assert.equal(beforeSettings.preferredProvider, null);
    const updRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: {
        name: "codex_ui_update_settings",
        arguments: { defaultEphemeral: true, collaborationEnabled: true, preferredProvider: "injected" },
      },
    });
    assert.equal(updRes.result.isError, undefined);
    const afterSettings = server.store.getSettings();
    assert.equal(afterSettings.defaultEphemeral, true);
    assert.equal(afterSettings.collaborationEnabled, false, "undeclared collaborationEnabled must not mutate settings");
    assert.equal(afterSettings.preferredProvider, null, "undeclared preferredProvider must not mutate settings");

    // Synthesize minimal valid arguments from every tool's inputSchema and confirm zero false rejections
    const sampleForProp = (prop) => {
      if (Array.isArray(prop.enum) && prop.enum.length > 0) return prop.enum[0];
      switch (prop.type) {
        case "string":
          return "sample";
        case "integer":
          return typeof prop.minimum === "number" ? prop.minimum : 1;
        case "number":
          return typeof prop.minimum === "number" ? prop.minimum : 1;
        case "boolean":
          return true;
        case "object":
          return {};
        case "array": {
          const item = prop.items ? sampleForProp(prop.items) : "item";
          return [item];
        }
        default:
          return "any";
      }
    };

    for (const tool of tools) {
      /** @type {Record<string, any>} */
      const minimalArgs = {};
      const required = Array.isArray(tool.inputSchema.required) ? tool.inputSchema.required : [];
      for (const reqKey of required) {
        const prop = tool.inputSchema.properties[reqKey] || {};
        minimalArgs[reqKey] = sampleForProp(prop);
      }
      const res = validateToolArguments(tool.inputSchema, minimalArgs);
      assert.equal(res.ok, true, `Minimal valid args failed validation for ${tool.name}: ${!res.ok ? res.error : ""}`);
    }
  } finally {
    await server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});


test("assertSafeModelId accepts raw and slash model IDs and blocks CLI flag or shell injection", () => {
  for (const id of ["o3", "openrouter/openai/o3-mini", "gpt-6.3-astra", "qwen2.5-coder:32b"]) {
    assert.equal(assertSafeModelId(id), id);
  }
  for (const id of [
    "--dangerously-bypass-approvals-and-sandbox", "-m", "", "   ",
    "gpt 6", "gpt\t6", "gpt\n6", 'gpt"6', "gpt'6", "gpt&calc", "gpt|calc",
    "gpt;calc", "gpt>file", "gpt<file", "gpt^calc", "gpt%ENV%", "gpt!ENV!",
    "gpt`cmd`", "$(calc)", "gpt\0x", null, 123,
  ]) {
    assert.throws(() => assertSafeModelId(id), /Invalid model identifier/, String(id));
  }
});

test("Windows shell fallback strictly allowlists dynamic external Responses provider overrides", () => {
  const provider = "cc_ext_catee_abc123";
  for (const baseUrl of ["https://catbee.online/v1", "http://127.0.0.1:11434/v1", "http://[::1]:11434/v1"]) {
    const assignments = [
      `model_provider="${provider}"`,
      `model_providers.${provider}.name="Catee-Relay"`,
      `model_providers.${provider}.base_url="${baseUrl}"`,
      `model_providers.${provider}.env_key="CODEX_CONDUCTOR_PROVIDER_API_KEY"`,
      `model_providers.${provider}.wire_api="responses"`,
      `model_providers.${provider}.requires_openai_auth=false`,
    ];
    assert.doesNotThrow(() => assertSafeShellFallbackArgs([
      "exec", "-m", "gpt-6.3-astra", ...assignments.flatMap((a) => ["-c", a]), "-",
    ]));
  }
  for (const expr of [
    'model_providers.openai.base_url="https://catbee.online/v1"',
    `model_providers.${provider}.experimental_bearer_token="sk-secret"`,
    `model_providers.${provider}.wire_api="chat"`,
    `model_providers.${provider}.requires_openai_auth=true`,
    `model_providers.${provider}.base_url="https://catbee.online/v1?query&cmd"`,
    `model_providers.${provider}.base_url="https://catbee.online/%ENV%"`,
    `model_providers.${provider}.base_url="https://catbee.online/v1" & calc & ""`,
    `model_providers.${provider}.env_key="OPENAI_API_KEY"`,
    `model_providers.${provider}.env_key="ARBITRARY_SECRET"`,
    `model_providers.${provider}.name="Relay & calc"`,
    'model_providers.cc_ext_catee_abc123.extra="value"',
  ]) {
    assert.throws(() => assertSafeShellFallbackArgs(["exec", "-c", expr]), /Unsafe or disallowed '-c'/, expr);
  }
});

test("normalizeReasoningEffort supports model-advertised levels (max/ultra/persistent) and blocks unsafe values", () => {
  assert.equal(normalizeReasoningEffort(null), null);
  assert.equal(normalizeReasoningEffort(undefined), null);
  assert.equal(normalizeReasoningEffort(""), null);
  assert.equal(normalizeReasoningEffort("  AUTO "), null);
  for (const ok of ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent", "ULTRA", "custom_tier-2"]) {
    assert.equal(normalizeReasoningEffort(ok), ok.toLowerCase());
  }
  for (const bad of ["-high", "high & calc", 'high"', "high low", "a;b", "a\nb", "a".repeat(33), 42]) {
    assert.throws(() => normalizeReasoningEffort(bad), /Invalid reasoningEffort/, String(bad));
  }
});
