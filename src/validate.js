// @ts-check
"use strict";

const PROVIDER_NAME_RE = /^[A-Za-z0-9_.-]+$/;
const EFFORT_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const SAFE_MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_./:-]{0,199}$/;
const SAFE_CONFIG_ASSIGNMENT_PATTERNS = [
  /^(?:model_provider|service_tier|model_reasoning_effort)="[A-Za-z0-9_.-]+"$/,
  /^model_providers\.cc_ext_[a-z0-9_]+\.name="[A-Za-z0-9_.-]+"$/,
  /^model_providers\.cc_ext_[a-z0-9_]+\.base_url="https?:\/\/[A-Za-z0-9._:/[\]-]+"$/,
  /^model_providers\.cc_ext_[a-z0-9_]+\.env_key="CODEX_CONDUCTOR_PROVIDER_API_KEY"$/,
  /^model_providers\.cc_ext_[a-z0-9_]+\.wire_api="responses"$/,
  /^model_providers\.cc_ext_[a-z0-9_]+\.requires_openai_auth=false$/,
];
const SHELL_FALLBACK_UNSAFE_RE = /[&|<>^%!;\r\n`"]/;

/**
 * Validate a Codex CLI `model_provider` identifier before passing to `-c model_provider="..."`
 * or saving to persistent settings. Rejects whitespace, quotes, shell metacharacters, and empty strings.
 * @param {unknown} name
 * @returns {string}
 */
function assertProviderName(name) {
  if (typeof name !== "string" || !name || !PROVIDER_NAME_RE.test(name)) {
    throw new Error(`Invalid provider name: ${String(name)}`);
  }
  return name;
}

/**
 * Validate a model identifier before passing to Codex CLI `-m <model>`.
 * Rejects leading `-` (prevents CLI flag injection), whitespace, quotes, and shell metacharacters.
 * @param {unknown} modelId
 * @returns {string}
 */
function assertSafeModelId(modelId) {
  const raw = typeof modelId === "string" ? modelId.trim() : "";
  if (!raw || !SAFE_MODEL_ID_RE.test(raw)) {
    throw new Error(`Invalid model identifier: ${String(modelId)}`);
  }
  return raw;
}

/**
 * Validate and normalize a Codex CLI `model_reasoning_effort` value.
 * Accepts model-advertised effort levels (e.g. `none`, `minimal`, `low`, `medium`, `high`,
 * `xhigh`, `max`, `ultra`, `persistent`, or future alphanumeric/hyphen/underscore levels).
 * Blank or `"auto"` clears to `null`; shell metacharacters, whitespace, quotes, or leading `-` throw.
 * @param {unknown} raw
 * @returns {string | null}
 */
function normalizeReasoningEffort(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "string") {
    throw new Error(`Invalid reasoningEffort: ${String(raw)}`);
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === "auto") return null;
  const normalized = trimmed.toLowerCase();
  if (!EFFORT_NAME_RE.test(normalized)) {
    throw new Error(`Invalid reasoningEffort: ${raw}`);
  }
  return normalized;
}

/**
 * Return true iff a `-c` assignment strictly matches an allowlisted shell-safe config override.
 * @param {string} expr
 * @returns {boolean}
 */
function isSafeShellFallbackConfigAssignment(expr) {
  return SAFE_CONFIG_ASSIGNMENT_PATTERNS.some((re) => re.test(expr));
}

/**
 * Guard dynamic CLI arguments when launching through a Windows `.cmd`/`.bat` shell fallback.
 * Allows standard `-c key="value"` config flags and ordinary paths (including spaces), while
 * rejecting cmd.exe metacharacters that could alter command interpretation.
 * @param {string[]} args
 */
function assertSafeShellFallbackArgs(args) {
  if (!Array.isArray(args)) return;
  for (let i = 0; i < args.length; i += 1) {
    const val = String(args[i]);
    if (val === "-c") {
      if (i + 1 >= args.length) {
        throw new Error(
          "Missing config assignment after '-c' while Windows shell fallback (.cmd/.bat) is active."
        );
      }
      const nextVal = String(args[i + 1]);
      if (!isSafeShellFallbackConfigAssignment(nextVal)) {
        throw new Error(
          `Unsafe or disallowed '-c' config assignment while Windows shell fallback (.cmd/.bat) is active: ${JSON.stringify(nextVal)}. Point CODEX_PATH directly to codex.exe or use an allowlisted config key.`
        );
      }
      i += 1;
      continue;
    }
    if (SHELL_FALLBACK_UNSAFE_RE.test(val)) {
      throw new Error(
        `Unsafe character in CLI argument while Windows shell fallback (.cmd/.bat) is active: ${JSON.stringify(val)}. Point CODEX_PATH directly to codex.exe or remove shell metacharacters.`
      );
    }
  }
}

/**
 * Slice the trailing `maxChars` UTF-16 code units without emitting a leading lone low surrogate.
 * If `maxChars === 1` lands on the low surrogate of a trailing emoji, returns `""`.
 * @param {string} str
 * @param {number} maxChars
 * @returns {string}
 */
function sliceTailCharsSafe(str, maxChars) {
  const s = String(str || "");
  if (maxChars === Infinity) return s;
  if (typeof maxChars !== "number" || !Number.isFinite(maxChars)) return "";
  const limit = Math.floor(maxChars);
  if (limit <= 0) return "";
  if (s.length <= limit) return s;
  let start = s.length - limit;
  const code = s.charCodeAt(start);
  if (code >= 0xdc00 && code <= 0xdfff) {
    start += 1;
  }
  return s.slice(start);
}

/** @param {unknown} value */
function describeType(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") {
    if (Number.isNaN(value)) return "NaN";
    if (!Number.isFinite(value)) return "non-finite number";
  }
  return typeof value;
}

/**
 * Check a single value against a JSON Schema type string.
 * @param {unknown} value
 * @param {string} expectedType
 * @returns {boolean}
 */
function matchesSchemaType(value, expectedType) {
  switch (expectedType) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "object":
      return Boolean(value) && typeof value === "object" && !Array.isArray(value);
    case "array":
      return Array.isArray(value);
    default:
      return true;
  }
}

/**
 * Validate tool call arguments strictly against constraints declared in `inputSchema`.
 * Supports `required`, `type` (`string`/`number`/`integer`/`boolean`/`object`/`array` + `items.type`),
 * `enum`, `maxLength`, `minimum`, and `maximum`. Undeclared keys are ignored.
 *
 * @param {Record<string, any> | null | undefined} schema
 * @param {unknown} args
 * @param {{ skipBoundsFields?: Set<string>, skipEnumFields?: Set<string> }} [opts]
 * @returns {{ ok: true } | { ok: false, field: string, error: string }}
 */
function validateToolArguments(schema, args, opts = {}) {
  if (!schema || typeof schema !== "object") return { ok: true };
  if (args === undefined) {
    args = {};
  }
  if (args === null || typeof args !== "object" || Array.isArray(args)) {
    return { ok: false, field: "arguments", error: `Invalid arguments: expected object, got ${describeType(args)}` };
  }

  const record = /** @type {Record<string, any>} */ (args);
  const required = Array.isArray(schema.required) ? schema.required : [];
  for (const key of required) {
    if (!Object.prototype.hasOwnProperty.call(record, key) || record[key] === undefined) {
      return { ok: false, field: key, error: `Invalid argument '${key}': required field is missing` };
    }
  }

  const properties = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
  const skipBounds = opts.skipBoundsFields || null;
  const skipEnum = opts.skipEnumFields || null;

  for (const [key, propSchema] of Object.entries(properties)) {
    if (!Object.prototype.hasOwnProperty.call(record, key) || record[key] === undefined) continue;
    if (!propSchema || typeof propSchema !== "object") continue;

    const val = record[key];
    if (typeof propSchema.type === "string") {
      if (!matchesSchemaType(val, propSchema.type)) {
        return {
          ok: false,
          field: key,
          error: `Invalid argument '${key}': expected ${propSchema.type}, got ${describeType(val)}`,
        };
      }
      if (propSchema.type === "array" && propSchema.items && typeof propSchema.items.type === "string") {
        for (let i = 0; i < val.length; i += 1) {
          if (!matchesSchemaType(val[i], propSchema.items.type)) {
            return {
              ok: false,
              field: key,
              error: `Invalid argument '${key}[${i}]': expected ${propSchema.items.type}, got ${describeType(val[i])}`,
            };
          }
        }
      }
    }

    if (Array.isArray(propSchema.enum) && !(skipEnum && skipEnum.has(key))) {
      if (!propSchema.enum.includes(val)) {
        return {
          ok: false,
          field: key,
          error: `Invalid argument '${key}': expected one of [${propSchema.enum.map((v) => JSON.stringify(v)).join(", ")}], got ${JSON.stringify(val)}`,
        };
      }
    }

    if (typeof propSchema.maxLength === "number" && typeof val === "string" && val.length > propSchema.maxLength) {
      return {
        ok: false,
        field: key,
        error: `Invalid argument '${key}': length ${val.length} exceeds maxLength ${propSchema.maxLength}`,
      };
    }

    if (typeof val === "number" && !(skipBounds && skipBounds.has(key))) {
      if (typeof propSchema.minimum === "number" && val < propSchema.minimum) {
        return {
          ok: false,
          field: key,
          error: `Invalid argument '${key}': value ${val} is less than minimum ${propSchema.minimum}`,
        };
      }
      if (typeof propSchema.maximum === "number" && val > propSchema.maximum) {
        return {
          ok: false,
          field: key,
          error: `Invalid argument '${key}': value ${val} exceeds maximum ${propSchema.maximum}`,
        };
      }
    }
  }

  return { ok: true };
}

/**
 * Project top-level `args` onto keys declared in `schema.properties` so ignored undeclared
 * keys never reach tool handlers (while preserving nested contents of declared object fields).
 * @param {Record<string, any> | null | undefined} schema
 * @param {Record<string, any>} args
 * @returns {Record<string, any>}
 */
function projectToolArguments(schema, args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return {};
  const properties = schema && schema.properties && typeof schema.properties === "object" ? schema.properties : null;
  if (!properties) return { ...args };
  /** @type {Record<string, any>} */
  const out = {};
  for (const key of Object.keys(properties)) {
    if (Object.prototype.hasOwnProperty.call(args, key) && args[key] !== undefined) {
      out[key] = args[key];
    }
  }
  return out;
}

module.exports = {
  PROVIDER_NAME_RE,
  EFFORT_NAME_RE,
  SAFE_MODEL_ID_RE,
  assertProviderName,
  assertSafeModelId,
  normalizeReasoningEffort,
  assertSafeShellFallbackArgs,
  sliceTailCharsSafe,
  validateToolArguments,
  projectToolArguments,
};
