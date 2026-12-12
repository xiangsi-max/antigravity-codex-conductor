"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  KNOWN_SERVICE_TIERS,
  normalizeServiceTierInput,
  normalizeModelServiceTiers,
  formatAvailableTiers,
  validateSavedServiceTier,
  resolveServiceTier,
} = require("../src/service-tier");

const model = {
  id: "gpt-5.3-codex",
  serviceTiers: [
    { id: "priority", name: "Fast", description: "1.5x" },
    { id: "ultrafast", name: "Ultrafast", description: "" },
  ],
};

test("normalizes tier aliases, defaults, and model metadata", () => {
  assert.deepEqual(KNOWN_SERVICE_TIERS, ["standard", "priority", "ultrafast", "flex"]);
  assert.equal(normalizeServiceTierInput("fast").canonical, "priority");
  assert.equal(normalizeServiceTierInput(" FAST ").cliValue, "priority");
  assert.equal(normalizeServiceTierInput("standard").cliValue, "default");
  assert.equal(normalizeServiceTierInput("default").canonical, "standard");
  assert.equal(normalizeServiceTierInput("auto").cliValue, null);
  assert.equal(normalizeServiceTierInput(" AuTo ").kind, "auto");
  assert.equal(normalizeServiceTierInput("   ").kind, "auto");
  assert.deepEqual(normalizeModelServiceTiers({ additional_speed_tiers: ["fast", "ultrafast"] }).serviceTiers, [
    { id: "priority", name: "Fast", description: "" },
    { id: "ultrafast", name: "Ultrafast", description: "" },
  ]);
  assert.equal(validateSavedServiceTier("fast"), "priority");
  assert.equal(validateSavedServiceTier("default"), "standard");
  assert.equal(validateSavedServiceTier("auto"), null);
});

test("explicit tiers reject unsupported values with available options", () => {
  assert.throws(() => resolveServiceTier({ explicitTier: "bogus", modelInfo: model }), /standard \(default\).*priority.*ultrafast.*auto/);
  assert.throws(() => resolveServiceTier({ explicitTier: "bogus" }), /priority \(Fast, alias: fast\).*auto/);
  assert.throws(() => resolveServiceTier({ explicitTier: "priority", modelId: "o3", modelInfo: { id: "o3", serviceTiers: [] } }), /Available service tiers: standard \(default\), auto/);
  assert.throws(() => resolveServiceTier({ explicitTier: "priority", modelId: "remote", isExternal: true }), /not supported by external model.*standard \(default\), auto/);
  assert.throws(() => validateSavedServiceTier("bogus"), /auto, standard, priority \(alias: fast\), ultrafast, flex/);
});

test("explicit choice overrides global default and supports auto reset", () => {
  assert.deepEqual(resolveServiceTier({ globalTier: "priority", modelInfo: model }), {
    effectiveTier: "priority", cliValue: "priority", requestedTier: "priority", degraded: false, warning: null, source: "global",
  });
  assert.equal(resolveServiceTier({ explicitTier: "auto", globalTier: "priority", modelInfo: model }).cliValue, null);
  const explicitStd = resolveServiceTier({ explicitTier: "standard", globalTier: "priority", modelInfo: model });
  assert.equal(explicitStd.effectiveTier, "standard");
  assert.equal(explicitStd.cliValue, "default");
});

test("incompatible global defaults degrade visibly to standard", () => {
  const unsupported = resolveServiceTier({ globalTier: "priority", modelId: "o3", modelInfo: { id: "o3", serviceTiers: [] } });
  assert.equal(unsupported.degraded, true);
  assert.equal(unsupported.effectiveTier, "standard");
  assert.equal(unsupported.cliValue, "default");
  assert.match(unsupported.warning, /does not support default serviceTier "priority"/);

  const external = resolveServiceTier({ globalTier: "fast", modelId: "relay-model", isExternal: true });
  assert.equal(external.degraded, true);
  assert.equal(external.effectiveTier, "standard");
  assert.equal(external.cliValue, null);
  assert.match(external.warning, /not supported by external model/);
});

test("formats external and discovered tiers", () => {
  assert.equal(formatAvailableTiers(model), "standard (default), priority (Fast, alias: fast), ultrafast, auto");
  assert.equal(formatAvailableTiers(null, { isExternal: true }), "standard (default), auto");
});

test("surfaces explicit unverified warning when model metadata is unavailable", () => {
  const unverifiedExplicit = resolveServiceTier({ explicitTier: "fast", modelId: null, modelInfo: null });
  assert.equal(unverifiedExplicit.effectiveTier, "priority");
  assert.equal(unverifiedExplicit.degraded, false);
  assert.match(unverifiedExplicit.warning, /metadata.*unavailable.*unverified/i);

  const unverifiedGlobal = resolveServiceTier({ globalTier: "ultrafast", modelId: "custom-m", modelInfo: null });
  assert.equal(unverifiedGlobal.effectiveTier, "ultrafast");
  assert.equal(unverifiedGlobal.degraded, false);
  assert.match(unverifiedGlobal.warning, /custom-m.*unavailable.*unverified/i);
});
