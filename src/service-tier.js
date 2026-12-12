// @ts-check
"use strict";

const KNOWN_SERVICE_TIERS = ["standard", "priority", "ultrafast", "flex"];

/** @param {unknown} raw */
function normalizeServiceTierInput(raw) {
  const rawStr = raw === null || raw === undefined ? "" : String(raw);
  const value = rawStr.trim().toLowerCase();
  if (!value || value === "auto") return { kind: "auto", canonical: null, cliValue: null, raw: rawStr };
  if (value === "standard" || value === "default") return { kind: "standard", canonical: "standard", cliValue: "default", raw: rawStr };
  if (value === "fast" || value === "priority") return { kind: "tier", canonical: "priority", cliValue: "priority", raw: rawStr };
  if (["ultrafast", "flex"].includes(value)) return { kind: "tier", canonical: value, cliValue: value, raw: rawStr };
  if (/^[A-Za-z0-9_.-]+$/.test(rawStr.trim())) return { kind: "custom", canonical: value, cliValue: value, raw: rawStr };
  return { kind: "invalid", canonical: null, cliValue: null, raw: rawStr };
}

/** @param {any} rawModel */
function normalizeModelServiceTiers(rawModel) {
  const rawTiers = rawModel?.serviceTiers || rawModel?.service_tiers || [];
  const additional = rawModel?.additionalSpeedTiers || rawModel?.additional_speed_tiers || [];
  let serviceTiers = Array.isArray(rawTiers) ? rawTiers.map((tier) => {
    if (typeof tier === "string") {
      const id = tier.trim().toLowerCase();
      return { id: id === "fast" ? "priority" : id, name: id === "fast" ? "Fast" : tier.trim(), description: "" };
    }
    const id = String(tier?.id || "").trim().toLowerCase();
    return { id: id === "fast" ? "priority" : id, name: String(tier?.name || id).trim(), description: String(tier?.description || "") };
  }) : [];
  const additionalSpeedTiers = Array.isArray(additional) ? additional.map((tier) => String(tier || "").trim().toLowerCase()).filter(Boolean) : [];
  if (!serviceTiers.length && additionalSpeedTiers.length) {
    serviceTiers = additionalSpeedTiers.map((tier) => tier === "fast"
      ? { id: "priority", name: "Fast", description: "" }
      : { id: tier, name: tier === "ultrafast" ? "Ultrafast" : tier, description: "" });
  }
  const seen = new Set();
  serviceTiers = serviceTiers.filter((tier) => {
    const key = tier.id;
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return {
    serviceTiers,
    defaultServiceTier: rawModel?.defaultServiceTier || rawModel?.default_service_tier || null,
    additionalSpeedTiers,
  };
}

/** @param {any} modelInfo @param {{ isExternal?: boolean }} [opts] */
function formatAvailableTiers(modelInfo, opts = {}) {
  if (opts.isExternal) return "standard (default), auto";
  if (modelInfo && typeof modelInfo === "object") {
    const tiers = Array.isArray(modelInfo.serviceTiers) ? modelInfo.serviceTiers.map((tier) => {
      if (tier.id === "priority") return "priority (Fast, alias: fast)";
      return tier.name && tier.name.toLowerCase() !== tier.id ? `${tier.id} (${tier.name})` : tier.id;
    }) : [];
    return ["standard (default)", ...tiers, "auto"].join(", ");
  }
  return "standard (default), priority (Fast, alias: fast), ultrafast, flex, auto";
}

function validateSavedServiceTier(raw) {
  if (raw === null || raw === undefined || raw === "") return null;
  const value = String(raw).trim().toLowerCase();
  if (!value || value === "auto") return null;
  if (value === "standard" || value === "default") return "standard";
  if (value === "fast" || value === "priority") return "priority";
  if (value === "ultrafast" || value === "flex") return value;
  throw new Error(`Invalid service tier. Valid tiers: auto, standard, priority (alias: fast), ultrafast, flex`);
}

/** @param {{ explicitTier?: string | null, globalTier?: string | null, modelId?: string | null, modelInfo?: any, isExternal?: boolean }} opts */
function resolveServiceTier({ explicitTier, globalTier, modelId, modelInfo, isExternal = false }) {
  const result = (effectiveTier, cliValue, requestedTier, degraded, warning, source) => ({ effectiveTier, cliValue, requestedTier, degraded, warning, source });
  const matches = (parsed) => modelInfo?.serviceTiers?.find((tier) =>
    String(tier.id || "").toLowerCase() === parsed.canonical || String(tier.name || "").toLowerCase() === parsed.raw.trim().toLowerCase());
  const hasExplicit = explicitTier !== undefined && explicitTier !== null && String(explicitTier).trim() !== "";
  const explicit = hasExplicit ? String(explicitTier) : null;
  const standardCliValue = isExternal ? null : "default";
  if (explicit !== null) {
    const parsed = normalizeServiceTierInput(explicit);
    if (parsed.kind === "auto") return result(null, null, null, false, null, "explicit");
    if (parsed.kind === "standard") return result("standard", standardCliValue, "standard", false, null, "explicit");
    if (parsed.kind === "invalid") throw new Error(`Invalid serviceTier "${explicit}". Available service tiers: ${formatAvailableTiers(modelInfo, { isExternal })}.`);
    if (isExternal) throw new Error(`Service tier "${explicit}" is not supported by external model "${modelId || "external"}". Available service tiers: ${formatAvailableTiers(modelInfo, { isExternal })}.`);
    if (modelInfo) {
      const match = matches(parsed);
      if (match) return result(match.id, match.id, match.id, false, null, "explicit");
      throw new Error(`Invalid or unsupported serviceTier "${explicit}" for model "${modelId || modelInfo.id}". Available service tiers: ${formatAvailableTiers(modelInfo)}.`);
    }
    if (parsed.kind === "tier") {
      const target = modelId ? `model "${modelId}"` : "the CLI default model";
      return result(
        parsed.canonical,
        parsed.cliValue,
        parsed.canonical,
        false,
        `Speed-tier metadata for ${target} is unavailable; forwarding serviceTier "${parsed.canonical}" unverified.`,
        "explicit"
      );
    }
    throw new Error(`Invalid serviceTier "${explicit}". Known service tiers: ${formatAvailableTiers(null)}.`);
  }
  if (typeof globalTier === "string" && globalTier.trim()) {
    const parsed = normalizeServiceTierInput(globalTier);
    if (parsed.kind === "auto") return result(null, null, null, false, null, "global");
    if (parsed.kind === "standard") return result("standard", standardCliValue, "standard", false, null, "global");
    const requested = parsed.canonical || globalTier;
    if (isExternal) return result("standard", null, requested, true, `Default serviceTier "${requested}" is not supported by external model "${modelId || "external"}"; degraded to standard.`, "global");
    if (modelInfo) {
      const match = matches(parsed);
      if (match) return result(match.id, match.id, match.id, false, null, "global");
      return result("standard", standardCliValue, requested, true, `Model "${modelId || modelInfo.id}" does not support default serviceTier "${requested}" (available: ${formatAvailableTiers(modelInfo)}); degraded to standard.`, "global");
    }
    if (parsed.kind === "tier") {
      const target = modelId ? `model "${modelId}"` : "the CLI default model";
      return result(
        parsed.canonical,
        parsed.cliValue,
        parsed.canonical,
        false,
        `Speed-tier metadata for ${target} is unavailable; forwarding default serviceTier "${parsed.canonical}" unverified.`,
        "global"
      );
    }
    return result("standard", standardCliValue, requested, true, `Default serviceTier "${requested}" is invalid; degraded to standard.`, "global");
  }
  return result(null, null, null, false, null, "default");
}

module.exports = { KNOWN_SERVICE_TIERS, normalizeServiceTierInput, normalizeModelServiceTiers, formatAvailableTiers, validateSavedServiceTier, resolveServiceTier };
