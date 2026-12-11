// @ts-check
"use strict";

/**
 * Role presets tailored for complementary Antigravity <-> Codex collaboration.
 */
const ROLE_PRESETS = Object.freeze({
  implementer: {
    id: "implementer",
    label: "Implementer",
    sandbox: "workspace-write",
    autoApprove: true,
    worktree: false,
    preamble: [
      "You are acting as an autonomous coding specialist dispatched by Antigravity.",
      "Implement the requested changes cleanly, run relevant tests or linters to verify,",
      "and finish with a concise handoff summary covering:",
      "1) Files modified/created, 2) Verification commands run & exact results, 3) Remaining caveats for Antigravity to verify.",
    ].join("\n"),
  },
  refactorer: {
    id: "refactorer",
    label: "Refactorer",
    sandbox: "workspace-write",
    autoApprove: true,
    worktree: true,
    preamble: [
      "You are acting as a focused refactoring specialist working in an isolated workspace.",
      "Preserve public contracts and existing behavior unless instructed otherwise, run tests after refactoring,",
      "and summarize changed modules, preserved invariants, and test outcomes.",
    ].join("\n"),
  },
  reviewer: {
    id: "reviewer",
    label: "Cross-Model Reviewer",
    sandbox: "read-only",
    autoApprove: false,
    worktree: false,
    preamble: [
      "You are acting as an independent cross-model code reviewer.",
      "Do NOT modify files. Inspect the changes critically for correctness bugs, security issues,",
      "race conditions, API contract mismatches, and missing edge-case tests.",
      "Cite exact file paths, symbols, and concrete fixes; skip superficial nitpicks unless impactful.",
    ].join("\n"),
  },
  debugger: {
    id: "debugger",
    label: "Root-Cause Debugger",
    sandbox: "read-only",
    autoApprove: false,
    worktree: false,
    preamble: [
      "You are acting as a root-cause debugging specialist.",
      "Trace the failing behavior to its concrete cause using code inspection and read-only reproduction checks.",
      "Report root cause, supporting evidence (files/lines/logs), and a minimal targeted fix.",
    ].join("\n"),
  },
  second_opinion: {
    id: "second_opinion",
    label: "Second Opinion Architect",
    sandbox: "read-only",
    autoApprove: false,
    worktree: false,
    preamble: [
      "You are providing an independent architectural second opinion.",
      "Challenge hidden assumptions, surface failure modes or simpler alternatives,",
      "and give a clear, opinionated recommendation with trade-offs.",
    ].join("\n"),
  },
  custom: {
    id: "custom",
    label: "Custom",
    sandbox: "read-only",
    autoApprove: false,
    worktree: false,
    preamble: "",
  },
});

/**
 * Strict JSON Schema for `codex_review` structured mode (`--output-schema`).
 */
const STRUCTURED_REVIEW_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: ["verdict", "summary", "riskLevel", "findings"],
  properties: {
    verdict: {
      type: "string",
      enum: ["approve", "request_changes", "comment"],
    },
    summary: {
      type: "string",
    },
    riskLevel: {
      type: "string",
      enum: ["low", "medium", "high", "critical"],
    },
    findings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["severity", "category", "file", "line", "title", "detail", "suggestion"],
        properties: {
          severity: {
            type: "string",
            enum: ["critical", "high", "medium", "low", "nit"],
          },
          category: { type: "string" },
          file: { type: "string" },
          line: { type: ["integer", "null"] },
          title: { type: "string" },
          detail: { type: "string" },
          suggestion: { type: "string" },
        },
      },
    },
  },
});

const VALID_SANDBOXES = new Set(["read-only", "workspace-write", "danger-full-access"]);

/**
 * Resolve effective sandbox / autoApprove / worktree settings from role preset + explicit overrides.
 * Never allows `autoApprove: true` when effective sandbox is `read-only`.
 * @param {string} [roleName]
 * @param {{ sandbox?: string, autoApprove?: boolean, worktree?: boolean }} [overrides]
 */
function resolveRoleOptions(roleName, overrides = {}) {
  const key = roleName && Object.prototype.hasOwnProperty.call(ROLE_PRESETS, roleName)
    ? roleName
    : "custom";
  const preset = ROLE_PRESETS[key];

  const sandbox = overrides.sandbox && VALID_SANDBOXES.has(overrides.sandbox)
    ? overrides.sandbox
    : preset.sandbox;

  const requestedAutoApprove = typeof overrides.autoApprove === "boolean"
    ? overrides.autoApprove
    : preset.autoApprove;

  // `--approve-for-me` is only meaningful and safe when writing in workspace-write mode
  const autoApprove = sandbox === "workspace-write" ? Boolean(requestedAutoApprove) : false;

  const worktree = typeof overrides.worktree === "boolean"
    ? overrides.worktree
    : preset.worktree;

  return {
    role: key,
    roleLabel: preset.label,
    sandbox,
    autoApprove,
    worktree,
  };
}

/**
 * Compose prompt with role preamble and optional context block.
 * @param {string} roleName
 * @param {string} userPrompt
 * @param {{ files?: string[], acceptanceCriteria?: string, extraContext?: string }} [context]
 * @returns {string}
 */
function buildRolePrompt(roleName, userPrompt, context = {}) {
  const key = roleName && Object.prototype.hasOwnProperty.call(ROLE_PRESETS, roleName)
    ? roleName
    : "custom";
  const preset = ROLE_PRESETS[key];
  const parts = [];

  if (preset.preamble) {
    parts.push(`[Role: ${preset.label}]\n${preset.preamble}`);
  }
  if (Array.isArray(context.files) && context.files.length > 0) {
    parts.push(`[Focus Files]\n${context.files.map((f) => `- ${f}`).join("\n")}`);
  }
  if (context.acceptanceCriteria) {
    parts.push(`[Acceptance Criteria]\n${String(context.acceptanceCriteria).trim()}`);
  }
  if (context.extraContext) {
    parts.push(`[Additional Context]\n${String(context.extraContext).trim()}`);
  }

  parts.push(String(userPrompt || "").trim());
  return parts.filter(Boolean).join("\n\n");
}

module.exports = {
  ROLE_PRESETS,
  STRUCTURED_REVIEW_SCHEMA,
  VALID_SANDBOXES,
  resolveRoleOptions,
  buildRolePrompt,
};
