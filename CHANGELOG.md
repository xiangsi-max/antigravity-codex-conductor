# Changelog

All notable changes to **Antigravity × Codex Conductor** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
