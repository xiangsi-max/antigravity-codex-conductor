# Changelog

All notable changes to **Antigravity × Codex Conductor** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.8.0] - 2026-12-12

### Added
- **Silent Non-Blocking Update Checker (`src/update-checker.js`, `test/update-checker.test.js`, `src/server.js`, `ui/console.js`, `ui/sidebar.js`)**: Checks GitHub Releases asynchronously on startup with a 6-hour atomic disk cache (`<dataDir>/update-check.json`), fails silently on offline/rate-limit/timeout errors without blocking any tool call, surfaces a dismissible top update bar in Console and Sidebar when a newer release exists, adds current-vs-latest comparison to `codex_doctor` (reading local cache to preserve `openWorldHint: false`) and CLI `--doctor`, and supports complete opt-out via `CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK=1`.
- **One-Click Acceptance Rework Loop (`codex_rework`, `codex_ui_rework`, `src/task-manager.js`, `ui/console.js`, `ui/bridge.js`)**: Adds model-visible `codex_rework` and app-only `codex_ui_rework` (bringing total MCP tools to **33**: 19 model-visible + 14 app-only) to resume a completed task's original Codex thread with structured acceptance rejection prompts (original goal, numbered findings, reviewer feedback, and verification checklist). Tracks incrementing `reworkRound`, `reworkRootTaskId`, and `reworkHistory` on disk; rejects running, queued, cancelled, non-completed, missing-thread, or empty-feedback requests with `isError: true`; and adds an editable **Rework** drawer (pre-filling findings from review results) plus round history in the Console UI.
- **Model-Aware `service_tier` Speed Tiers (`src/service-tier.js`, `test/service-tier.test.js`, `src/app-server-client.js`, `src/store.js`, `src/task-manager.js`, `ui/console.js`, `ui/sidebar.js`)**: Parses per-model `serviceTiers` and `defaultServiceTier` from `codex app-server` `model/list`; adds persistent `preferredServiceTier` (`codex_set_model`, `codex_ui_set_model`, `codex_ui_update_settings`, Console & Sidebar pickers) and per-call `serviceTier` overrides on `codex_dispatch`, `codex_ask`, `codex_resume`, `codex_fork`, `codex_review`, and `codex_rework` (`fast` aliases `priority`). Explicitly invalid or unsupported tiers are rejected locally listing available tiers; incompatible global defaults degrade visibly to `standard` with explicit warnings in task metadata, text responses, and UI.

### Changed
- **Quota-Saver Positioning & Bilingual Documentation (`README.md`, `docs/README.zh-CN.md`, `package.json`, `plugin.json`, `server.json`)**: Elevated Quota-Saver mechanisms (`reusedSession` prompt-cache reuse, `fastModel` routing, `4 KB` compact handoffs, `0-token` app-only UI polling) to the opening paragraph, added a factual comparison column with `agy-whip-codex`, documented the single optional GitHub Releases update-check request and opt-out switch in the privacy FAQ and environment variable tables, and synchronized version strings to `0.8.0`.
- **Locked v0.8.0 MCP Tool Metadata & Annotations (`test/mcp-server.test.js`, `scripts/smoke-test.mjs`)**: Updated SHA-256 metadata lock and tests for 33 tools (181 documented parameters, `title` 33/33, `openWorldHint: true` on 11 networked tools, `destructiveHint: true` on 14 mutating tools, and 4-section Glama TDQS descriptions on both new rework tools).

## [0.7.2] - 2026-12-12

### Changed
- **Targeted Glama TDQS Description & Behavioral Transparency Upgrade (`src/server.js`, `test/mcp-server.test.js`)**: Upgraded the 11 lowest-scoring MCP tool descriptions (`codex_cancel`, `codex_fork`, `codex_list_models`, `codex_sync_context`, `codex_list_tasks`, `codex_open_status`, `codex_review`, `codex_ui_providers`, `codex_ui_session`, `codex_ui_set_provider`, `codex_wait`) into a structured 4-section layout (`Purpose/Usage`, `Behavior:`, `Parameters:`, `Returns:`), adding non-redundant parameter semantics beyond `inputSchema` (cross-parameter interactions, boundary values, concrete examples, selection guidance), step-by-step side-effect ordering, permission and concurrency disclosures, non-rollback caveats, and complete `structuredContent` / `isError` documentation.
- **Zero Schema Breakage vs v0.7.1**: Kept all 20 remaining tool descriptions byte-for-byte identical, and preserved all 31 tool names, titles, `inputSchema` definitions (151 parameters), `annotations` (`openWorldHint`: 9 true, `destructiveHint`: 12 true, `title`: 31/31), `_meta`, and runtime handlers unchanged (locked by SHA-256 metadata/description digests and 6 new behavioral regression tests in `test/mcp-server.test.js`).
- **Synchronized v0.7.2 Version Identifiers**: Updated version strings across `package.json`, `server.json`, `plugin.json`, `src/server.js`, `src/app-server-client.js`, and `ui/bridge.js`.

## [0.7.1] - 2026-12-11

### Changed
- **Comprehensive MCP Tool Definition & Metadata Upgrade (`src/server.js`, `test/mcp-server.test.js`)**: Rewrote all **31 MCP tool descriptions** (18 model-visible + 13 app-only `codex_ui_*`) into a concise, front-loaded structure covering purpose, when-to-use / when-not-to-use disambiguation across sibling and paired tools, verified runtime behavior (side effects, caching, budgets, error returns), and structured return payloads — keeping tool names, parameter names, parameter types, and runtime handlers unchanged.
- **100% Parameter Semantics & Enum Alignment**: Completed `description` metadata for all **151 parameters** across all 31 tools (up from 69/151), unified `reasoningEffort` enums with `"xhigh"` on `codex_resume`, `codex_fork`, and `codex_review`, added `["", "auto", "low", "medium", "high", "xhigh"]` enums to `codex_ui_set_model.reasoningEffort` and `codex_ui_update_settings.preferredReasoningEffort`, documented both string and object shapes for `sessionContext`, and aligned `codex_sync_context.action` and `codex_set_collab_mode` descriptions with actual runtime enforcement.
- **Accurate MCP Tool Annotations**: Added `annotations.title` to all 31 tools; set `openWorldHint: true` by default on the **9 networked/external-call tools** (`codex_ask`, `codex_dispatch`, `codex_resume`, `codex_fork`, `codex_review`, `codex_list_models`, `codex_ui_models`, `codex_ui_quota`, `codex_ui_providers`, opt-out via `CODEX_OPEN_WORLD_HINT=0` / `false` / `no`) with the remaining 22 local tools set to `false`; and set `destructiveHint: true` on the **12 tools** that delete persisted records, modify workspace files, or terminate worker processes.
- **Synchronized v0.7.1 Version Identifiers**: Aligned server, CLI `--doctor`, MCP App bridge (`ui/bridge.js`), and `codex app-server` client (`src/app-server-client.js`) version strings with `package.json`, `server.json`, and `plugin.json`.

### Fixed
- **npm Package English README Packaging (`package.json`, `README.md`, `docs/README.zh-CN.md`)**: Moved `README.zh-CN.md` to `docs/README.zh-CN.md` and removed it from `package.json`'s `files` list (updating links in `README.md` and `scripts/install.mjs`) so `@npmcli/package-json` and `npm-packlist` package and render only the root English `README.md` on npmjs.com.

## [0.7.0] - 2026-12-11

### Added
- **Shared Antigravity × Codex Session Memory & Warm Thread Reuse** (`src/shared-session.js`, `src/task-manager.js`, `src/server.js`): Automatically tracks per-workspace user goals, shared architecture decisions, constraints, and recent compact handoffs (`codex_sync_context` & `codex_ui_session`) and injects `[Shared Antigravity × Codex Session Context]` or auto-resumes warm compatible Codex threads (`reusedSession: true`) so Codex always knows the requirements while hitting prompt caches.
- **1-Click In-Plugin Model & Reasoning Switcher** (`src/store.js`, `src/server.js`, `ui/console.js`, `ui/sidebar.js`): Switch `preferredModel`, `fastModel`, and `preferredReasoningEffort` directly from the Sidebar dropdown, Console 2-row Control Deck, `Providers & Models` Interactive Model Switcher (`✓ Default`, `⚡ Fast Ask`, search & engine filter), or `codex_set_model` / `codex_ui_set_model` tools.
- **Quota-Saver Mode & Efficiency Telemetry** (`src/telemetry.js`, `src/task-manager.js`): Enabled by default (`quotaSaverMode: true`); routes lightweight read-only `codex_ask` checks to `fastModel`, caps inline MCP handoff blocks (`COMPACT_HANDOFF_CHARS = 4000`), preserves zero-token app-only UI polling (`visibility: ["app"]`), and reports `cacheHitRate`, `reusedSessionRuns`, and `estimatedTokensSaved` in the Console `Quota Efficiency` KPI card.
- **Official Protocol & Account Safety Verification Panel** (`src/server.js`, `ui/console.js`): Exposes machine-verifiable `safetyAudit` flags (`officialCliOnly`, `zeroCookieOrSessionAccess`, `zeroCredentialExfiltration`, `localOnlyStorage`) in `--doctor --json`, `codex_doctor`, UI snapshots, and the dedicated `Settings & Health` green verification card — strictly invoking official `codex exec` / `codex app-server --stdio` subcommands with zero ban risk.
- **Comfortable v0.7.0 UI Redesign** (`ui/sidebar.css`, `ui/sidebar.js`, `ui/console.css`, `ui/console.js`): Softer obsidian `#0d1117` / crisp `#f6f8fb` surfaces, 2-row Control Deck, interactive `Shared Session Brief` editor on Overview, `Warm Thread Reused` indicators, and 31 total MCP tools (**18 model-visible + 13 app-only**).

### Fixed
- **9 `src/git-audit.js` & Worktree Edge Cases** (discovered by Codex live self-audit): Preserved trailing whitespace in `getGitRoot`, guarded `snapshotGitWorkspace` against prototype-key filenames using `Object.create(null)`, preserved exact path spelling with `-z --no-renames`, detected unborn `HEAD` (`git ls-tree`), hashed symlinks & streamed files up to 16 MiB, validated canonical repo roots before `computeGitDelta`, backed off UTF-8 continuation bytes cleanly in `capUtf8`, passed `--literal-pathspecs` in `buildScopedDiff`, and synthesized previews for newly added untracked files. Also resolved linked worktree root lookups before snapshotting in `src/task-manager.js`.

## [0.6.0] - 2026-12-11

### Added
- **Dual-Engine `codex app-server --stdio` + `codex exec` Architecture** (`src/app-server-client.js`, `src/server.js`): Persistent lazy JSON-RPC client for 60s-cached model discovery (`model/list`), official 5-hour / 7-day subscription rate limits (`account/rateLimits/read`), and thread lifecycle management (`thread/list`, `thread/archive`) paired with isolated `codex exec` `--worktree` workers.
- **External Multi-Provider Router & Live Latency Probing** (`src/external-providers.js`, `src/task-manager.js`): CRUD, enable/disable, `/models` discovery + HTTP latency benchmarking (`ms`), and `<providerId>/<modelId>` direct `codex_ask` routing for DeepSeek, OpenRouter, Ollama, and OpenAI-compatible relays — with `0o600` persistence, masked `apiKeyPreview` (`sk-***xxxx`), and zero LLM exposure of secrets.
- **Official 5h/7d Quota Ring Gauges & Relay Latency Banner** (`ui/console.js`, `ui/console.css`): 28px SVG ring micro-gauges with reset countdowns on official Codex logins, gracefully falling back to live Magpie / loopback TCP latency (`ms`) and Dual-Engine status strips for custom relay users.
- **Upgraded 7-State Physics Particle Orb** (`ui/orb.js`): Distinct geometric animations for `idle` (breathing orbital ring), `connecting`/`queued` (sonar ripples), `thinking` (3D constellation mesh), `coding` (dual helix stream), `executing` (kinetic turbine), `completed` (`✓`), and `failed`/`cancelled` (`×`).
- **5-Tab Dashboard + Diff Syntax Highlighting + Live Animated Walkthrough** (`ui/console.js`, `ui/sidebar.js`, `docs/demo.gif`, `docs/images/dashboard-threads.png`): Search & status filters in `Workers & History`, `+`/`-`/`@@` syntax-colored scoped diffs in both Dashboard and Sidebar, new `Threads` lifecycle tab (`Archive`, `Clear Project History`, `Reset app-server`), and 6 model/app MCP tools (`codex_list_models`, `codex_manage_threads`, `codex_ui_quota`, `codex_ui_models`, `codex_ui_providers`, `codex_ui_threads`) bringing total MCP tools to **27**.

## [0.5.0] - 2026-12-11

### Added
- **Pre/Post Git Workspace Delta Audit** (`src/git-audit.js`, `src/task-manager.js`): Snapshots repository `HEAD` and working tree fingerprints before/after each task so `gitDelta` and scoped diffs (`buildScopedDiff`) strictly report files created, modified, deleted, or committed by that task without picking up pre-existing dirty files.
- **Local Privacy-First Telemetry & Analytics** (`src/telemetry.js`): Appends sanitized execution records to `<dataDir>/telemetry.jsonl` (`PLUGIN_DATA/telemetry.jsonl`, defaulting to `~/.gemini/codex-conductor-data/telemetry.jsonl`) (7-day trend, totals, success rate, avg duration, per-role & per-project breakdowns). Supports `CODEX_TELEMETRY=0`, `CODEX_TELEMETRY_CONTENT=0`, and persistent privacy controls.
- **Hybrid Sync/Async Query Tool (`codex_ask`)**: Waits inline up to `syncWaitMs` (default `45000ms`, max `150000ms`) for quick answers and seamlessly hands back an active `taskId` when longer tasks stay running.
- **Dual-View Animated UI (`codex_open_status` + `codex_open_console`)**:
  - Added minimalist right-pane **Codex Status** sidebar (`ui/sidebar.css`, `ui/sidebar.js`) with a 7-state `<canvas>` Particle Orb (`ui/orb.js`, pauses RAF when hidden), live SVG step timeline, clickable Git Delta files, and 1-click thread copy.
  - Upgraded the global **Codex Conductor Console** (`ui/console.css`, `ui/console.js`) to a 4-tab Frosted Graphite dashboard (`Overview`, `Workers & Diff`, `Providers & Settings`, `Health`) with 7-day SVG charts (`Runs` / `Tokens` toggle), provider cards, privacy toggles, Dark/Light themes, and EN/中文 switching.
- **Per-Git-Root Write Locks, Activity Idle Timeout & Ephemeral Mode**: Automatically serializes concurrent in-place `workspace-write` tasks by Git root while keeping `--worktree` workers parallel; adds `idleTimeoutMs` (`CODEX_IDLE_TIMEOUT_MS`) reset on every stream chunk; adds `--ephemeral` toggle (`CODEX_EPHEMERAL`).
- **Explicit Tool Annotations & Terminal Doctor**: Added MCP `annotations` (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint: false` default or `CODEX_OPEN_WORLD_HINT=1`) on all 21 tools and `node src/server.js --doctor [--json]` / `npm run doctor`.
- **Two New App-Only UI Tools**: `codex_ui_update_settings` and `codex_ui_clear_telemetry` (bringing total MCP tools to 21: 14 model-visible + 7 app-only).

## [0.1.0] - 2026-12-11

### Added
- **Zero-Dependency Native Antigravity Plugin & Stdio MCP Server** (`src/server.js`, `plugin.json`, `mcp_config.json`) supporting both newline-delimited JSON and `Content-Length` LSP framing.
- **12 Model-Visible MCP Tools**:
  - `codex_doctor`, `codex_set_collab_mode`, `codex_set_provider`
  - `codex_dispatch` (role presets: `implementer`, `refactorer`, `reviewer`, `debugger`, `second_opinion`, `custom`; `--worktree` isolation; UTF-8 `stdin` prompt piping)
  - `codex_wait` (event-driven `all` / `any` fan-in without busy polling)
  - `codex_resume` & `codex_fork` (warm Codex thread continuity)
  - `codex_review` (`structured` JSON Schema mode via `--output-schema` + native `uncommitted` / `base` / `commit` modes)
  - `codex_status`, `codex_list_tasks`, `codex_cancel`, `codex_open_console`
- **Interactive MCP App Sidecar Console** (`src/ui-builder.js`, `ui/`) with `aux_pane` and `global` entrypoints, 5 app-only tools (`codex_ui_snapshot`, `codex_ui_cancel_task`, `codex_ui_clear_finished`, `codex_ui_set_provider`, `codex_ui_set_collab_mode`), EN/中文 UI switcher, live event timeline, clickable files, and structured review findings table.
- **One-Click Collaboration Mode Toggle** (`hooks.json`, `hooks/collab-mode-hook.js`, `src/store.js`, `src/server.js`) defaulting to Solo Mode (`OFF`) with server-side enforcement and debounced `PreInvocation` hook synchronization.
- **Custom Relay, Magpie & CC Switch Support** (`src/codex-resolver.js`, `src/task-manager.js`) detecting `~/.codex/config.toml` custom `model_provider` entries and `~/.codex/auth.json` without exposing secrets, probing local loopback TCP ports, and merging loopback `NO_PROXY` bypasses.
- **Windows & Cross-Platform Hardening**: Windows `.cmd` shim & `CODEX_CLI_PATH` `.exe` resolution, `taskkill /T /F` tree cancellation, atomic `state.json` persistence, and crash reconciliation (`reconcileStaleTasks`).
- **Skills, Rules, Installer & CI**: `rules/AGENTS.md`, `skills/codex-orchestration/SKILL.md`, `skills/codex-cross-review/SKILL.md`, `scripts/install.mjs`, `scripts/smoke-test.mjs`, and GitHub Actions matrix CI (`ubuntu-latest`, `macos-latest`, `windows-latest` × Node 20, 22).
