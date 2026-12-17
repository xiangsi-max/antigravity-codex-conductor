[English](./README.md) | [简体中文](https://github.com/xiangsi-max/antigravity-codex-conductor/blob/main/docs/README.zh-CN.md)

# Antigravity × Codex Conductor

[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](./LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node-%3E%3D%2020-339933.svg?logo=node.js&logoColor=white)](./package.json)
[![MCP](https://img.shields.io/badge/Protocol-MCP%20%2B%20MCP%20App-6366f1.svg)](./mcp_config.json)
[![Dual Engine](https://img.shields.io/badge/Engine-app--server%20%2B%20exec-0ea5e9.svg)](#dual-engine-architecture)
[![Official CLI Safe](https://img.shields.io/badge/Safety-Official%20CLI%20Only-10b981.svg)](#official-protocol--account-safety-guarantee)
[![GitHub Stars](https://img.shields.io/github/stars/xiangsi-max/antigravity-codex-conductor?style=flat&color=38bdf8)](https://github.com/xiangsi-max/antigravity-codex-conductor/stargazers)
[![CI](https://github.com/xiangsi-max/antigravity-codex-conductor/actions/workflows/ci.yml/badge.svg)](https://github.com/xiangsi-max/antigravity-codex-conductor/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/antigravity-codex-conductor?color=cb3837&logo=npm)](https://www.npmjs.com/package/antigravity-codex-conductor)
[![Official MCP Registry](https://img.shields.io/badge/MCP%20Registry-latest-6366f1.svg)](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.xiangsi-max%2Fantigravity-codex-conductor/versions/latest)
[![Glama MCP Server](https://glama.ai/mcp/servers/xiangsi-max/antigravity-codex-conductor/badges/score.svg)](https://glama.ai/mcp/servers/xiangsi-max/antigravity-codex-conductor)
[![M8ven Score](https://m8ven.ai/badge/mcp/xiangsi-max-antigravity-codex-conductor-8dyczx?v=a2301bcbeeffa0ed59d13e766251eb0b)](https://m8ven.ai/mcp/xiangsi-max-antigravity-codex-conductor-8dyczx?s=readme)

**Save combined Antigravity + Codex quota while running dual-agent orchestration** — enabled by default via **Quota-Saver Mode** (`warm-thread prompt cache reuse`, tiered `fastModel` routing for read-only `codex_ask`, `4 KB` compact handoffs capped at `4,000` chars, and `0-token` app-only UI polling across `17` `visibility: ["app"]` tools). Antigravity conducts and verifies; Codex executes in isolated `--worktree` sandboxes, closes acceptance loops via 1-click `codex_rework`, supports model-aware `service_tier` speed tiers (`Standard` / `Fast` / `Ultrafast`), and runs with **0 runtime dependencies** (`Node >= 20`, 22 or 24 recommended; 36 MCP tools including the internal invocation inspector & redacted transcript export, `codex app-server --stdio` + `codex exec`).

**Install in 1 command**: `git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git ~/.gemini/config/plugins/codex-conductor`  
**See it in action**: [Live Animated Walkthrough & Interface Preview →](#demo)

---

## Demo

![Antigravity × Codex Conductor Live Walkthrough](./docs/demo.gif)

> 9-scene `v0.10.1` walkthrough: Overview (Dark & Light, separated Provider Cache vs. Local Compaction KPI) → Structured Cross-Model Review & `threadDecision` → 1-Click Rework Drawer → Completion Diff Snapshot (`Live` / `Snapshot`) → Model Switcher & `service_tier` Speed Tiers → Shared Briefs & Threads → Official Protocol & Diff Snapshot Settings.

---

## Interface Preview

| Codex Status Sidebar (`codex_open_status` · 7-State Orb, Speed Tier & Shared Goal) | Global Console (`Overview` · Separated Cache/Compaction KPI & Shared Brief) |
| :---: | :---: |
| ![Codex Status Sidebar](./docs/images/sidebar-dark.png) | ![Dashboard Overview Dark](./docs/images/dashboard-dark.png) |

| Crisp Light Theme (`Overview` · Relay Latency, Speed Tier & Token Trend) | Workers, Thread Decisions, Review & 1-Click Rework (`Workers & History`) |
| :---: | :---: |
| ![Dashboard Overview Light](./docs/images/dashboard-light.png) | ![Workers and Review Findings](./docs/images/dashboard-review.png) |

| Interactive Model Switcher, Speed Tiers & Channel Ping (`Providers & Models`) | Shared Workspace Briefs & Persistent Threads (`Threads`) |
| :---: | :---: |
| ![Providers and Models Tab](./docs/images/dashboard-providers.png) | ![Threads Manager Tab](./docs/images/dashboard-threads.png) |

---

## What's New in `v0.11.1`

- **Multiple windows** pick up changes to tasks, models, providers and workspace briefs. If another window changes the same setting first, refresh the view before retrying. Unrelated settings can still be saved together.
- **Task results** exclude rejected edits. A failed patch with no changes confirmed by Git now reports a failure, and a successful retry still counts.
- **Diagnostics** identify unreadable data files and saved models missing from the current Codex catalog. On Windows the plugin also finds the CLI bundled with DeepSeek Harness Desktop.
- **MCP compatibility** keeps all 19 core tools unchanged in size at 45,704 bytes. The UI lists 36 tools with 211 parameters in 77,760 bytes. See the [changelog](./CHANGELOG.md) for details.

### Antigravity → Codex Internal Invocation Inspector & Transcript Export (v0.11.0)
- **Per-Task Invocation Sidecars (`src/transcript-export.js`, `src/task-manager.js`, `src/snapshot-builder.js`)**: Every `codex_ask`, `codex_dispatch`, `codex_resume`, `codex_fork`, `codex_review`, `codex_rework`, and `codex_ui_rework` run now records lightweight `sourceTool`, `invocationFiles`, and `hasInvocationTranscript` metadata on the task while persisting the full redacted invocation (`rawPrompt` / tool keywords, selected arguments, `assembledPrompt` sent to Codex, referenced files, acceptance criteria, feedback, extra context, and review scope) in a per-task sidecar `tasks/<taskId>/invocation.json`. `state.json` stays compact; legacy tasks fall back to their 300-character redacted `promptSummary` with a visible legacy notice.
- **Console & Sidebar Visibility (`ui/console.js`, `ui/sidebar.js`, `ui/bridge.js`)**: Console **Workers & History** adds a source-tool badge, prompt keyword preview with search highlighting, a source-tool filter, a full Raw Invocation Prompt / Assembled Prompt inspector, a shared synced **Include events / 包含过程事件** checkbox for batch and session exports, 1-click Copy Raw / Copy or Save Markdown & JSON (single, filtered batch up to 50, and Thread/Rework chain), a **Threads** tab session Copy/Save Markdown export, and **Open File** in Antigravity for saved exports (with clipboard and selectable-text fallback). Oversized saves return a localized 1-click **Retry without events / 不含事件重试** button in the Console and Sidebar. The Status Sidebar shows a live source-tool pill, redacted prompt keyword preview, quick **Copy MD** / **Save MD** export, and **Open** for the saved file.
- **App-Only `codex_ui_export_transcript` (`src/tool-definitions.js`, `src/tool-handlers.js`)**: Adds `inspect`, `export`, and `save` actions (Markdown or JSON, optional `sourceTool` / `query` / `limit` / `includeAssembledPrompt` / `includeEvents`). Total MCP tools are now **36** (19 core + 17 app-only); non-UI `tools/list` is **`45,704 B`** (19 tools), while UI `tools/list` is **`77,760 B`** (36 tools, 211 documented parameters). `inspect`/`export` responses stay capped at **512 KiB**; `save` is capped at **16 MiB** (exceeding it returns `EXPORT_TOO_LARGE` without writing). `save` requires an MCP Apps UI client (`canInvokeUiMutation()`), writes atomically to `<dataDir>/exports/*.md|.json` with `0o700`/`0o600` permissions and no copy fallback, refuses symlink/junction paths, and redacts secrets before storage or export.

### External `codex_ask` Role Label, System Preamble & Effort Metadata Fix (`v0.10.4`)
- **Fixed `undefined (<provider>)` External Ask Cards (`src/task-manager.js`, `src/snapshot-builder.js`)**: Fixed `_runExternalAsk` using `roleCfg.roleLabel` and `ROLE_PRESETS[roleCfg.role]?.preamble`, cleared misleading `reasoningEffort` tags on `/chat/completions` external asks (while still validating explicit arguments), and automatically repaired legacy persisted `undefined (<provider>)` labels on read.

### Opt-In External Codex CLI Channels & Model-Aware Dynamic `reasoningEffort` (`v0.10.3`)
- **Opt-In External Codex CLI Channels (`src/external-providers.js`, `src/task-manager.js`, `src/process-control.js`, `ui/console.js`, `ui/sidebar.js`)**: External OpenAI-compatible providers in `<dataDir>/providers.json` can opt into `allowCodexCli: true` (default `false`) to drive full Codex CLI workflows (Default model, `codex_dispatch`, `codex_review`, `codex_resume`, `codex_fork`, `codex_rework`) via dynamic Responses-API `-c model_providers.cc_ext_<id>.*` overrides without touching `~/.codex/config.toml` or `~/.codex/auth.json`. API keys pass strictly through child-process `CODEX_CONDUCTOR_PROVIDER_API_KEY` (never in `argv`/state/logs; stripped from `app-server` and non-target spawns), warm threads isolate by a 64-bit endpoint+key routing hash, upstream error/response echoes are redacted (`redactProviderSecrets`), and removing a provider clears/blocks stale external defaults.
- **Model-Aware Dynamic `reasoningEffort` (`src/validate.js`, `src/task-manager.js`, `ui/console.js`)**: Replaced the hardcoded 4-level enum with dynamic `normalizeReasoningEffort()` supporting model-advertised levels (`low`..`xhigh`, `max`, `ultra`, `persistent`, etc.). The Console effort selector tracks the selected model's advertised capabilities, while `TaskManager` rejects unsupported explicit values and degrades incompatible saved defaults cleanly with a warning.
- **Zero-Dependency Footprint Preserved**: Non-UI `tools/list` is **`45,704 B`** (19 tools; `−40.5%` vs `v0.8.0` baseline `76,774 B`, `6,296 B` below the `52,000 B` ceiling); UI `tools/list` is **`77,760 B`** (36 tools, 211 documented parameters).

### UI Contrast, Per-Lane Warm Threads, Quota-Saver & Runtime Hardening (`v0.10.2`)
- **Dark-Mode Native `<select>` Fix & Bridge Hardening (`src/ui-builder.js`, `ui/console.css`, `ui/sidebar.css`, `ui/bridge.js`)**: Fixed white-on-white `<select>` dropdown popups in Antigravity dark theme via `<meta name="color-scheme" content="dark light" />`, `document.documentElement.style.colorScheme` host sync, and opaque menu tokens; added `event.source === window.parent` checks and SEP-1865 `ui/open-link` support for release update banners.
- **Per-Lane Warm Threads (`src/shared-session.js`, `src/task-manager.js`)**: Scoped warm threads per `(sandbox, provider)` lane (`activeThreads`) so read-only `codex_ask` and writable `codex_dispatch` or multi-provider runs stop overwriting each other's warm slot; `autoApprove`/`profile` tasks no longer clobber reusable slots.
- **Unified Quota-Saver Budgets & `tools/list` Headroom (`src/tool-handlers.js`, `src/snapshot-builder.js`, `src/tool-definitions.js`)**: Enforced consistent 4 KB message caps, compacted reviews, 600-char list previews, and compact `codex_status` timelines across all model-visible task tools (keeping full data for `codex_ui_snapshot`), and trimmed non-UI `tools/list` from `51,839 B` down to **`45,186 B`** (−41.1% vs `v0.8.0` baseline `76,774 B`; UI **`70,089 B`** / 33 tools).
- **Process, Scheduler & Persistence Hardening (`src/process-control.js`, `src/task-scheduler.js`, `src/file-lock.js`, `src/external-providers.js`, `src/telemetry.js`)**: Routed external `codex_ask` through `TaskScheduler` with `AbortSignal` cancellation, extracted POSIX detached process-group termination + shutdown quiescing (`1.5 s` hard `SIGKILL` escalation), shared `atomicWriteFileSync` with `renameSync` retries, and added cross-process locks (`providers.json.lock` with `configRevision` ping guards, `telemetry.jsonl.lock`).

### Stabilization: Multi-Instance Live-Task Protection, Clean `safetyAudit` & Windows Bench Gate (`v0.10.1`)
- **Live-Peer-Safe Startup Reconciliation (`src/store.js`, `test/multi-instance.test.js`)**: `reconcileStaleTasks()` now skips `running`, preparing (`pid: null`), and `queued` tasks owned by another live Conductor process or backed by a live child process, preventing a newly launched instance on a shared `dataDir` from marking active peer tasks `interrupted`.
- **Clean `safetyAudit` Contract (`src/snapshot-builder.js`, `ui/console.js`)**: Removed the deprecated legacy aliases (`zeroCookieOrSessionAccess`, `zeroCredentialExfiltration`, `localOnlyStorage`) from `safetyAudit`; canonical policy flags live exclusively under `safetyPolicy`.
- **Windows CI Bench Gate & Synced Payload Figures (`scripts/measure-store.mjs`, `.github/workflows/ci.yml`)**: CI now runs `npm run bench` on both `ubuntu-latest` and `windows-latest` with a platform-tiered deferred I/O ceiling on Windows (`120 µs/evt`) and a strict `56.772 µs/evt` caller coalescing ceiling across all platforms.

### Engineering Hardening: Strict Reviews, Scheduler Safety, Multi-Instance Locks, Opt-In Diff Snapshots & Metric Transparency (`v0.10.0`)
- **Strict Structured Review & Coverage Gate (`src/review-engine.js`)**: `codex_review` rejects non-Git paths and invalid `baseBranch` / `commitSha` refs instead of silently falling back to empty/uncommitted diffs, collects commit diffs via `git show --format= --patch` (so empty or patchless merge commits never count as patches), truncates diffs on UTF-8 code-point boundaries, reports `reviewCoverage.status` (`full` | `truncated` | `binary_only` | `partial_binary` | `partial_untracked` | `empty` | `untracked_only`) + `reviewAcceptance` (`eligible` for valid result + complete coverage, `approved` for `eligible && verdict === "approve"`), strictly validates JSON output against `STRUCTURED_REVIEW_SCHEMA`, and blocks `codex_rework` from consuming failed/invalid reviews.
- **Unified Concurrency Pool & Cancel-Safe Scheduling (`src/task-scheduler.js`)**: All worker modes share one `maxConcurrent` (default `4`) pool; queued same-repo writers and tasks waiting on another instance's cross-process workspace lock wait without occupying global slots; cancelling a queued, lock-waiting, or preparing task guarantees `codex exec` never spawns; slots and write locks release only after confirmed child exit and finalization.
- **Multi-Instance Concurrency Safety (`src/file-lock.js`, `src/store.js`, `src/shared-session.js`)**: Atomic `wx` file locks + dead-PID-only stale recovery coordinate concurrent Conductor instances sharing a `dataDir` (field-level settings merge, monotonic terminal task merge, deletion tombstones, optimistic `ECONFLICT` via `expectedSettingsVersion` / `expectedBriefRevision`) and serialize same-worktree writes across separate `--data-dir` servers while linked worktrees execute in parallel.
- **Opt-In Completion Diff Snapshots (`saveDiffSnapshots`, `diffSource: "live" | "snapshot"`)**: Disabled by default (`saveDiffSnapshots: false`); opt in via settings or `CODEX_CONDUCTOR_SAVE_DIFF_SNAPSHOTS=1` to capture a 32 KiB-capped completion diff snapshot in `tasks/<taskId>/diff-snapshot.json` (excluded from `state.json` and `telemetry.jsonl`, auto-deleted on clear/prune). `codex_status` and Console UI clearly distinguish `live` (current workspace, with `readAt` and no deleted-worktree fallback) from `snapshot` (explicit unavailability reasons, never silent fallback).
- **Thread-Reuse & Usage Metric Transparency**: Tasks expose structured `threadDecision` (`mode`, `outcome`, `reasons[]`, `explanation`) and separate `briefShared` from `reusedSession`. The Overview KPI cards separate provider-reported prompt cache ratio (`Unknown` when omitted, `—` when `inputTokens = 0`) from local 4 KB handoff compaction estimates (`chars compacted · ~tok est. (local)`) without summing them together.
- **Modular Zero-Dependency Core**: Extracted `src/review-engine.js`, `src/task-scheduler.js`, `src/file-lock.js`, `src/tool-definitions.js`, `src/snapshot-builder.js`, and `src/tool-handlers.js`, keeping 0 npm dependencies and non-UI `tools/list` within the 52,000-byte ceiling (**51,839 bytes** in `v0.10.0`, **45,723 bytes** in `v0.10.3` / 19 tools; UI **71,389 bytes** / 33 tools and 191 documented parameters).

## Previously in `v0.9.0`

### Hardening, Coalesced Storage, Capability-Filtered `tools/list` & Threat Model (`v0.9.0`)
- **Capability-Filtered `tools/list` (Historical `v0.9.0` Measurements)**: In `v0.9.0`, clients without the `io.modelcontextprotocol/ui` extension received only the 19 model-visible core tools (**51,383 bytes**, −33.1% vs `v0.8.0` baseline **76,774 bytes**); UI clients received all 33 tools (76,936 bytes). Current working tree measurements are **45,704 bytes / 19 non-UI tools** (−40.5% vs that baseline) and **77,760 bytes / 36 UI tools** (17 app-only). Set `CODEX_CONDUCTOR_EXPOSE_ALL_TOOLS=1` for inspectors/registries such as Glama.
- **Fixed-Window Coalesced Persistence & Compact `state.json`**: Non-terminal task updates coalesce over a 400 ms fixed window (`CODEX_CONDUCTOR_SAVE_DELAY_MS=0` rolls back to every-write sync) with immediate synchronous flush on terminal transitions (`completed`/`failed`/`cancelled`/`interrupted`), final `commitTask` records, drained EOF/exit hooks, and exponential backoff (400 ms → 30 s) surfaced in `codex_doctor`. On a 200-task × 60-event benchmark (`docs/bench/`): `state.json` shrinks **4.34 MB → 3.10 MB** (−28.6%); single-window 1,000-event bursts drop **1,000 writes → 1 write** (total sync blocking **18.92 µs/event** including the deferred write, caller loop **5.35 µs/event**, vs `v0.8.0` **30,875 µs/event**); sustained streaming caps at **2.24 writes/sec** (≤2.5/s ceiling); terminal flush remains a single immediate sync write (**14.15 ms**).
- **2 MB Rotating Logs & Bounded Tail Reads**: `events.jsonl` and `stderr.log` rotate safely to `.1` across Windows/macOS/Linux (`CODEX_CONDUCTOR_LOG_MAX_BYTES`); `readStderr` and `readEvents` (default 500 events) read strictly from file tails without loading whole logs into memory.
- **Truthful Safety Diagnostics, Input Guards & Security Docs**: `codex_doctor` and CLI `--doctor` share `formatSafetyLines` and separate measured `safetyAudit` (`officialCliOnly`, `binaryProvenance`, `provenanceVerified`, `shellFallback`) from declared `safetyPolicy`. Added `src/validate.js` (strict provider-name guard before shell-fallback spawn + schema-driven argument validation), an 8 KB redacted `app-server` stderr ring buffer, `--uninstall` target protection, JSON-RPC `-32603` stdio dispatch error handling, [SECURITY.md](./SECURITY.md), and [docs/threat-model.md](./docs/threat-model.md).
- **Node.js `>= 20` (22 or 24 recommended)**: Dropped EOL Node 18; CI tests Node 20, 22, and 24 across Ubuntu, macOS, and Windows.

## Previously in `v0.8.0`

### Acceptance Rework Loop, Model-Aware `service_tier` & Silent Update Check (`v0.8.0`)
- **One-Click Acceptance Rework (`codex_rework` + `codex_ui_rework`)**: Close the review-and-verify loop directly on the original Codex thread. Pass `taskId` + structured `findings`, free-text `feedback`, or a `reviewTaskId` (auto-importing review findings); Conductor assembles the rework prompt with original goal, numbered issues, and verification checklist, resumes the thread, and persists per-round `reworkRound` + `reworkHistory` to disk. Active, cancelled, or missing-thread tasks fail cleanly with `isError: true`. Console task details and review findings cards include an editable **Rework** drawer.
- **Model-Aware `service_tier` Speed Tiers**: `AppServerClient.listModels` now parses each model's declared `serviceTiers` and `defaultServiceTier`. Configure a global default (`preferredServiceTier`) in settings / `codex_set_model` / Console & Sidebar pickers, or override per call via `serviceTier` on `codex_dispatch`, `codex_ask`, `codex_resume`, `codex_fork`, `codex_review`, and `codex_rework` (`fast` aliases `priority`). Explicit invalid/unsupported tiers are rejected locally listing available tiers; incompatible global defaults degrade visibly to `standard` with a warning in both tool output and UI.
- **Silent Non-Blocking Update Check**: On startup, Conductor checks GitHub Releases once every 6 hours (cached in `<dataDir>/update-check.json`), fails silently offline or when rate-limited, shows a dismissible banner in Console/Sidebar when a newer release is available, surfaces current vs. latest version in `codex_doctor` / `--doctor`, and can be fully disabled with `CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK=1`.
- **33 MCP Tools (19 Model-Visible + 14 App-Only)**: Keeps Glama TDQS 4-section structured descriptions and exact `annotations` (`title` 33/33, `openWorldHint: true` on 11 networked tools, `destructiveHint: true` on 14 mutating tools).

### `v0.7.1`–`v0.7.2` Tool Definition Quality & Official Registry Releases
- **All 31 Prior MCP Tool Definitions Graded A on Glama TDQS (4.7/5 avg in `v0.7.2`)** and published on [`npm`](https://www.npmjs.com/package/antigravity-codex-conductor) + [Official MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.xiangsi-max%2Fantigravity-codex-conductor/versions/latest) (`io.github.xiangsi-max/antigravity-codex-conductor`).

### Shared Session Continuity & 1-Click Model Switching
- **Automatic Requirements Sync (`SharedSessionStore` + `codex_sync_context`)**: Antigravity records workspace goals, shared architectural decisions, constraints, and compact handoffs, automatically injecting `[Shared Antigravity × Codex Session Context]` into fresh Codex runs and editing live via the Overview **Shared Session Brief** card.
- **Warm Thread Auto-Resume**: Compatible turns automatically resume the workspace's active Codex thread (`reusedSession: true`), preserving conversational memory without re-reading files from scratch.
- **In-Plugin Model & Reasoning Switcher (`codex_set_model`)**: Switch default model (`gpt-5.3-codex`, `o3`, `deepseek/deepseek-reasoner`, etc.), Fast Ask model, and reasoning effort directly inside the Sidebar dropdown, Console 2-row Control Deck, or `Providers & Models` (`✓ Default` / `⚡ Fast Ask` buttons).

### How Dual-Agent Collaboration Saves Quota (Quota-Saver Mode)
Running two agents should **reduce**, not double, combined token/credit usage. Enabled by default (`quotaSaverMode: true`), Quota-Saver reduces **repeated context tokens and improves prompt-cache hits** — it does **not** change per-token provider pricing:
1. **Prompt-Cache Reuse (`reusedSession`) & Separated Reporting**: Warm workspace threads keep system + repo context cached on the Codex side, while every task exposes `threadDecision` (why a thread was reused or isolated) and separates `briefShared` (shared brief injection) from `reusedSession` (thread resume). In the `Quota Efficiency` KPI card and `telemetry` summary:
   - **Provider Prompt Cache (`providerUsage.cacheHitRate`)**: computed strictly from **provider/Codex CLI reported usage fields** (`usage.cachedInputTokens`, `usage.inputTokens`); displays `Unknown` when the provider omits usage fields and `—` when `inputTokens === 0`.
   - **Local Handoff Compaction (`handoffCompression`)**: displayed separately as compacted characters + local heuristic estimate (`chars compacted · ~tok est. (local)`), **never summed** with provider `cachedInputTokens` in the UI. Legacy `estimatedTokensSaved` remains populated in JSON for backward compatibility.
2. **Tiered Fast-Ask Routing (`fastModel`)**: Lightweight `codex_ask` checks route automatically to your cheaper `fastModel` when set, saving flagship quota for coding and deep reviews.
3. **4 KB Compact Handoffs (`COMPACT_HANDOFF_CHARS = 4000`)**: Caps verbose intermediate logs returned into Antigravity's context window.
4. **Zero-Token App-Only Polling**: UI refreshes and quota gauges use `visibility: ["app"]` tools (`codex_ui_*`), consuming **0 LLM context tokens** (and hidden from non-UI clients' `tools/list`, reducing UI payload from 77,760 to 45,704 bytes; −40.5% vs `v0.8.0` baseline 76,774 bytes).

### Official Protocol & Account Safety Guarantee
- **Official CLI Only**: Executes exclusively official `codex` CLI subcommands (`codex exec`, `codex app-server --stdio`) and user-configured OpenAI-compatible API endpoints.
- **Measured vs. Declared Diagnostics**: `codex_doctor` and `npm run doctor` report measured `safetyAudit` fields (`officialCliOnly`, `binaryProvenance`, `provenanceVerified`, `shellFallback`) separately from declared `safetyPolicy` commitments (`noCookieOrSessionAccess`, `noCredentialExfiltration`, `localOnlyStorage`).
- **Strict Credential Boundaries**: `~/.codex/config.toml` and `~/.codex/auth.json` / `OPENAI_API_KEY` are inspected only for provider metadata and auth presence; secret values are never returned to clients, logged, or exfiltrated. Optional external API keys (`sk-***xxxx`) stay in local `<dataDir>/providers.json` (`0o600` on POSIX) and are sent only to their own configured `baseUrl`. See [SECURITY.md](./SECURITY.md) and [docs/threat-model.md](./docs/threat-model.md).

---

## Why Use Conductor Instead of Direct `codex exec --worktree` + Manual Review Prompts?

If you already run `codex exec --worktree` in a terminal and paste review prompts by hand, Conductor adds six structured workflows on top of the official CLI:

| Workflow | Direct `codex exec --worktree` + Hand-Written Prompts | **Antigravity × Codex Conductor** |
| :--- | :--- | :--- |
| **Structured Cross-Model Review** | Free-text prompt; inconsistent severity/file/line output that must be parsed manually | `codex_review({ cwd, mode: "structured" })` passes `--output-schema`, returns machine-readable `{ verdict, riskLevel, findings[] }`, and computes a scoped pre/post Git Delta |
| **Acceptance Rework Loop** | Manually find thread ID, copy review notes, and run `codex exec resume` | `codex_rework({ taskId, reviewTaskId, feedback })` (or 1-click `codex_ui_rework`) auto-assembles original goal + numbered findings, resumes the thread, and persists `reworkRound` & `reworkHistory` |
| **Warm Thread Reuse & Shared Brief** | Each CLI invocation starts cold unless you manually track thread IDs and re-paste constraints | `codex_sync_context({ action: "update", goal, constraints })` injects `[Shared Antigravity × Codex Session Context]` and automatically reuses compatible workspace threads (`reusedSession: true`) |
| **4 KB Compact Handoffs** | Raw multi-thousand-line stdout/diff floods the parent model's context window | `quotaSaverMode: true` caps handoff message fields (`lastMessage`, compacted `reviewResult`) to `4,000` chars (`COMPACT_HANDOFF_CHARS`), while task logs and `gitDelta` metadata persist on disk and `codex_status({ taskId, includeDiff: true })` computes an on-demand 32 KiB workspace diff |
| **Live MCP App Console & Sidebar** | Terminal-only text output; manual `config.toml` edits to switch provider/model | `codex_open_console` + `codex_open_status` provide live worker progress, diff viewer, invocation inspector & transcript export, 1-click model/provider/speed-tier switching, and 0-token polling across 17 `visibility: ["app"]` tools |
| **Internal Invocation Inspector & Transcript Export** | Terminal scrollback only; manually copy prompts or logs | Every task records its source tool plus a redacted raw/assembled prompt sidecar; Console, Sidebar, Thread/Rework chains, Threads sessions, and app-only `codex_ui_export_transcript` offer keyword search, tool filtering, 1-click Markdown/JSON copy & save, and Open File in Antigravity |

## Comparison: Why Codex Conductor `v0.11.1`?

| Capability | **Codex Conductor `v0.11.1`** | [`agy-whip-codex`](https://github.com/kingrichsound/agy-whip-codex) | Direct Codex CLI | Single-Worker MCP Wrappers |
| :--- | :--- | :--- | :--- | :--- |
| **Native Antigravity Plugin** | Built-in `plugin.json`, `hooks.json` & skills — auto-discovered, zero manual config | Antigravity plugin with supervisor workflow & stealth option | N/A | Manual `mcp_config.json` & rule copy |
| **Quota-Saver Architecture** | Per-lane warm-thread cache reuse + tiered `fastModel` + `4 KB` compact handoffs + capability-filtered `tools/list` (`45,704 B` non-UI) + live `Quota Efficiency` KPI | Focuses on task brief & review oversight | Manual flags | Full context re-sent every turn |
| **Shared Session & Coordination** | Persistent per-workspace goal/decisions/constraints brief + warm thread auto-resume | Collaborative blackboard with pinned contracts & async notes | Separate history | Stateless single prompt per call |
| **Acceptance Rework Loop** | `codex_rework` + `codex_ui_rework` + editable UI drawer from review findings + persisted round history | 1-click "whip" rework feedback loop | Manual `codex exec resume` | Manual re-prompt |
| **Speed Tiers (`service_tier`)** | Model-aware local validation (`fast` → `priority`, `ultrafast`, `flex`), explicit global degradation warning & UI selector | Native `service_tier` speed tier selector | `-c service_tier=...` flag | Rarely exposed |
| **Execution Engine & Runner** | Dual engine: persistent `codex app-server --stdio` **+** isolated `codex exec` (`--worktree` parallel + per-repo write locks) | Hot-reload-resilient detached runner + local CLI/app-server integration | Manual CLI calls | `app-server` only or `exec` only |
| **Multi-Provider & External Routing** | `~/.codex/config.toml` channel switcher + opt-in external Codex CLI channels (`allowCodexCli`, read-only `config.toml`, env-scoped keys) + external `codex_ask` router + TCP `ms` ping | Official local Codex CLI / Desktop app integration | Manual flags | Primarily official login |
| **Structured Cross-Model Review** | Built-in `codex_review` (`--output-schema`) + severity/line findings table + pre/post Git Delta audit | Multi-round markdown evaluations & diff inspection | Manual prompt | Free-text ask only |
| **Silent Update Check** | 6h-cached non-blocking GitHub Releases check + banner + `--doctor` comparison (`CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK=1`) | Built-in silent update check | Manual `codex update` | Rarely included |
| **Packaging & Dependencies** | **0 npm dependencies** (`Node >= 20`), npm `npx`, Official MCP Registry, threat model & Glama Grade A (36 tools) | GitHub plugin install | Native binary | Often requires build step |

---

## Dual-Engine Architecture

```mermaid
flowchart LR
  U[User] --> AGY[Antigravity Conductor]
  AGY -->|MCP stdio · 36 Tools| MCP[Codex Conductor MCP Server]
  MCP <-->|Shared Brief + Multi-Instance Locks| SESS[TaskStore + SharedSessionStore]
  MCP <-->|Persistent JSON-RPC| APP[codex app-server --stdio]
  APP -->|5h/7d Quota · Models · Speed Tiers| UI[Sidebar + 6-Tab Console]
  MCP -->|Repo Lock or --worktree + Rework| EXEC[codex exec --json Workers]
  MCP -->|Fast Ask / provider/model| EXT[DeepSeek / OpenRouter / Ollama]
  EXEC -->|Schema Review + Diff Snapshots| AUD[Coverage Gate + Separated KPIs]
```

---

## Quick Start

### Prerequisites
1. **Node.js `>= 20`** (Node **22 or 24 recommended**; Node 18 support was dropped in `v0.9.0`)
2. **OpenAI Codex CLI** installed (`codex --version`) configured via **any** auth method:
   - Official `codex login`, **or**
   - `OPENAI_API_KEY` / `~/.codex/auth.json`, **or**
   - Custom `model_provider` in `~/.codex/config.toml` (such as **Magpie**, **CC Switch**, or third-party relays — **no official Codex account required**)
3. **Git** (recommended for `--worktree` isolation and Git Delta audit)

### Option A: One-Command Plugin Install (Recommended for Antigravity)
```bash
git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git ~/.gemini/config/plugins/codex-conductor
```

In Windows Command Prompt (`cmd.exe`), replace `~` with `%USERPROFILE%`, or use the `node scripts/install.mjs` command below.

Or clone anywhere and run the installer (copies in-place safely on Windows even while Antigravity is running):
```bash
git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git
cd antigravity-codex-conductor
node scripts/install.mjs
```

### Option B: Run Directly via `npx` (Standalone MCP Server)
If you want to run the MCP server directly from npm without cloning the repository (for standalone MCP clients or quick diagnostics):
```bash
npx -y antigravity-codex-conductor --doctor
```

Add this to your MCP client configuration:
```json
{
  "mcpServers": {
    "codex_conductor": {
      "command": "npx",
      "args": ["-y", "antigravity-codex-conductor"]
    }
  }
}
```
On Windows clients that launch commands without a shell, use `"command": "cmd.exe"` with `"args": ["/d", "/c", "npx", "-y", "antigravity-codex-conductor"]`.

### Option C: Local Clone MCP Registration & Terminal Diagnostics
```bash
node scripts/install.mjs --print-mcp-config
node src/server.js --doctor
```

Run these commands from the cloned repository root. Merge the JSON printed by `--print-mcp-config` into your MCP client's config file.

---

## MCP Tools & UI Reference (36 Tools)

### Model-Visible Tools (19)
| Tool | Purpose |
| :--- | :--- |
| `codex_doctor` | Inspect Codex binary resolution, dual-engine capabilities, `safetyAudit`, cached version update comparison, Git, auth, relay latency, collaboration mode & settings |
| `codex_set_collab_mode` | Turn Antigravity × Codex Collaboration Mode `ON` or `OFF` (`OFF` = Antigravity Solo Mode) |
| `codex_set_provider` | Switch persistent default Codex `model_provider` (`magpie`, `custom`, or `auto` to use Codex CLI settings) |
| `codex_set_model` | Set and persist default Codex `model`, `fastModel` (used by Quota-Saver `codex_ask`), `reasoningEffort`, and `serviceTier` |
| `codex_sync_context` | Sync shared workspace `goal`, architectural `decisions`, and `constraints` between Antigravity and Codex |
| `codex_list_models` | Discover merged Codex `app-server` models (with `serviceTiers`) + enabled external models (`deepseek/deepseek-reasoner`, etc.) |
| `codex_ask` | Fast read-only consultation / second opinion (`syncWaitMs` default `45s`, supports Quota-Saver `fastModel`, `serviceTier`, and warm session) |
| `codex_dispatch` | Launch an async `codex exec` worker with role preset, `--worktree` isolation, `serviceTier`, `idleTimeoutMs`, `ephemeral`, and session sync |
| `codex_wait` | Event-driven wait on `taskIds` (`mode: "all" \| "any"`) |
| `codex_resume` | Continue a warm Codex thread (`codex exec resume`) with new feedback/logs and optional `serviceTier` |
| `codex_fork` | Branch an existing Codex thread (`codex exec fork`) for A/B exploration with optional `serviceTier` |
| `codex_review` | Cross-model code review (`structured` JSON Schema or native `uncommitted` / `base` / `commit`) with optional `serviceTier` |
| `codex_rework` | Reject a completed Codex task and resume its original thread with structured acceptance findings/feedback, persisting `reworkRound` & `reworkHistory` |
| `codex_status` | Get detailed status, live `phase`, thread ID, `serviceTier`, `reworkRound`, `gitDelta`, timeline events, summary, and scoped git diff |
| `codex_list_tasks` | List active and historical Conductor tasks |
| `codex_cancel` | Cancel queued or running work in the instance that started it |
| `codex_manage_threads` | List `app-server` threads + local sessions, `archive` a thread, `clear_project` history, or `reset_app_server` |
| `codex_open_status` | Open minimalist right-pane **Codex Status** sidebar (`ui://codex-conductor/sidebar.html`) |
| `codex_open_console` | Open full 6-tab **Codex Conductor** Dashboard (`ui://codex-conductor/console.html`) |

### App-Only UI Tools (17, `visibility: ["app"]`, 0 LLM Tokens)
> Clients that declare the `io.modelcontextprotocol/ui` extension receive all 36 tools (77,760 bytes). Other clients receive 19 core tools (45,704 bytes, down 40.5% from 76,774 in `v0.8.0`). Run `npm run measure:tools` to check the current build. Set `CODEX_CONDUCTOR_EXPOSE_ALL_TOOLS=1` to list all 36 everywhere.

- `codex_ui_snapshot`, `codex_ui_cancel_task`, `codex_ui_clear_finished`, `codex_ui_set_provider`, `codex_ui_set_collab_mode`, `codex_ui_set_model`, `codex_ui_rework`, `codex_ui_session`, `codex_ui_update_settings`, `codex_ui_check_updates`, `codex_ui_clear_telemetry`, `codex_ui_quota`, `codex_ui_models`, `codex_ui_providers`, `codex_ui_threads`, `codex_ui_dsh_setup`, `codex_ui_export_transcript`

---

## Internal Invocation Inspector & Transcript Export

Every Antigravity → Codex call (`codex_ask`, `codex_dispatch`, `codex_resume`, `codex_fork`, `codex_review`, `codex_rework`, `codex_ui_rework`) records what Antigravity actually sent and what Codex returned, so you can audit prompts and export transcripts without copying logs by hand:

- **Compact task metadata + per-task sidecar**: `state.json` stores only `sourceTool`, `invocationFiles` (up to 12), `hasInvocationTranscript`, and the redacted 300-character `promptSummary`. The full redacted record lives in `<dataDir>/tasks/<taskId>/invocation.json` (raw prompt/keywords, arguments, assembled prompt sent to Codex, referenced files, acceptance criteria, feedback, extra context, and review scope; 64K characters per prompt, 1.5 MiB cap). Legacy tasks without a sidecar display their 300-character summary with a notice.
- **Console Workers & History**: Source-tool badge, prompt keyword preview with search highlighting, source-tool filter, full Raw Invocation Prompt / Keywords and Full Assembled Prompt Sent to Codex inspector, Copy Raw Prompt, Copy / Save Markdown & JSON (single task or filtered batch up to 50), Thread / Rework Chain export (groups `parentTaskId`, `reworkRootTaskId`, `reworkHistory`, and shared `codexThreadId`), a compact **Include events / 包含过程事件** checkbox (default on, synced with the Threads tab), plus **Open File** in Antigravity for saved exports. If a save exceeds the 16 MiB cap, the server returns `EXPORT_TOO_LARGE` and the UI shows a localized error with a 1-click **Retry without events / 不含事件重试** button that repeats the exact request with `includeEvents: false`.
- **Console Threads tab**: **Copy Session (n)** copies a redacted Markdown transcript for all tasks in a shared workspace session (up to 50 tasks) to the clipboard in 1 click, **Save Session (n)** saves the same Markdown transcript locally, and the **Include events / 包含过程事件** checkbox next to the session header stays synced with **Workers & History**.
- **Status Sidebar**: Live source-tool pill on worker chips and task card, redacted prompt keyword preview, quick **Copy MD** / **Save MD**, **Open** for the saved export, and a localized **Retry without events / 不含事件重试** button for oversized saves.
- **App-only `codex_ui_export_transcript`**: `action: "inspect" | "export" | "save"`, optional `taskId` / `taskIds` (1–50), `format: "markdown" | "json"`, `includeAssembledPrompt`, `includeEvents`, `sourceTool`, `query`, and `limit` (1–50). `inspect` returns one task's invocation + bounded timeline (max 500 events / 512 KiB); `export` returns redacted text (512 KiB cap); `save` writes atomically to `<dataDir>/exports/codex-transcript-<timestamp>-<hint>-<rand>.md|.json` (16 MiB cap, with structured `EXPORT_TOO_LARGE` errors that write nothing) and is gated by `canInvokeUiMutation()` so only MCP Apps UI clients can write exports.
- **Secret redaction & private storage**: Bearer tokens, `sk-` / GitHub / AWS / Google token families, PEM private keys, query-string credentials, and API-key-style assignments are redacted before writing `invocation.json`, returning inspect/export responses, formatting Markdown/JSON, and saving exports. Export directories use `0o700`, files `0o600`, atomic writes without copy fallback, and symlink/junction refusal. See [docs/threat-model.md](./docs/threat-model.md).

---

## Configuration & Environment Variables

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `CODEX_PATH` | Auto-resolved | Explicit path to `codex` / `codex.exe` / `.cmd` shim |
| `CODEX_IDLE_TIMEOUT_MS` | `300000` (5 min) | Activity-based idle timeout per worker; resets on every output chunk (`0` disables) |
| `CODEX_EPHEMERAL` | `0` | Set `1` to pass `--ephemeral` to `codex exec` by default |
| `CODEX_TELEMETRY` | `1` | Set `0` to disable writing `<dataDir>/telemetry.jsonl` (`PLUGIN_DATA/telemetry.jsonl`) |
| `CODEX_TELEMETRY_CONTENT` | `1` | Set `0` to scrub task titles from local telemetry records |
| `CODEX_OPEN_WORLD_HINT` | `1` | Networked tools (13 tools) declare `openWorldHint: true` by default; set `0`, `false`, or `no` to force `false` across all tools for strict sandbox clients |
| `CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK` | `0` | Set `1`, `true`, `yes`, or `on` to completely disable automatic and manual GitHub Releases update checks (otherwise configurable `0–168` hours in Console Settings, default `6h`) |
| `CODEX_CONDUCTOR_EXPOSE_ALL_TOOLS` | `0` | Set `1` (or `true`/`yes`) to list all 36 tools even to clients without the MCP Apps UI extension (for registries/inspectors such as Glama). By default non-UI clients get the 19 core tools |
| `CODEX_CONDUCTOR_SAVE_DELAY_MS` | `400` | Fixed coalescing window (ms) for non-terminal `state.json` writes; terminal transitions always flush immediately. Set `0` to write synchronously on every `putTask` |
| `CODEX_CONDUCTOR_LOG_MAX_BYTES` | `2097152` (2 MB) | Maximum byte size per task log (`events.jsonl` / `stderr.log`) before rotating to `.1` |
| `CODEX_CONDUCTOR_SAVE_DIFF_SNAPSHOTS` | `0` | Opt-in (`1`/`true`/`yes`/`on`) to capture a 32 KiB completion diff snapshot (`tasks/<taskId>/diff-snapshot.json`) before releasing the task write lock; overrides `settings.saveDiffSnapshots` |

---

## Sharing a data directory

Instances started with the same `--data-dir=<path>` pick up saved tasks, settings, session briefs and providers on the next read. Running tasks may take up to the configured save interval (400 ms by default) to appear. The Console and Sidebar keep your selected live or saved diff across refreshes.

- **Wait and cancel.** After a task appears, `codex_wait` can follow it from another instance. It watches the shared directory and checks again at timeout if file notifications are unavailable. Use the instance that started the task to cancel it.
- **Resolve an edit conflict.** The Console keeps your brief draft if saving fails. Copy your edits, close the editor, refresh and reopen the latest brief before merging your changes. For a settings conflict, refresh and retry the affected setting.
- **Recover unreadable data.** Check `codex_doctor` or **Settings & Health** for warnings about `state.json`, `sessions.json` or `providers.json`. Writes to an unreadable file are blocked. Stop the instances, back up the affected file and repair it or restore a known good copy. Move it aside only if you want to start that file from scratch.

## FAQ

**Why does Doctor report a working login while a saved model fails?**

After Codex returns its model list, the Console and MCP Doctor flag saved models missing from the current Codex login's catalog. Check the selected provider first. **Clear unlisted models** removes only the flagged overrides and preserves reasoning effort and speed. With no Fast Ask override, quick questions use the default model. Registered external models are checked separately.

**Why did an edit fail even though Codex finished its turn?**

If all patch attempts failed and Git confirms there were no changes, Conductor marks the task as failed. Check the final message for a rejected approval or a patch mismatch. Successful retries and edits made through other tools still count.

**How is this different from using Codex CLI directly?**

Codex Conductor is a native Antigravity MCP plugin with 36 tools, a collaboration toggle in `hooks.json`, and an MCP App Sidebar plus a six-tab Console. It adds a shared per-workspace goal, decisions, and constraints brief through `SharedSessionStore` with warm-thread auto-resume, parallel `--worktree` workers with per-repository write locks for in-place writable tasks, pre/post Git Delta audits, structured cross-model `codex_review`, 1-click acceptance rework (`codex_rework` + `codex_ui_rework`), redacted internal invocation inspection & Markdown/JSON transcript export (Console, Sidebar, Thread/Rework chain, Threads session, and `codex_ui_export_transcript`), model-aware `service_tier` speed tiers, one-click UI model/provider switching, configurable periodic & manual GitHub Releases update checks, one-click DSH auto-setup, and Quota-Saver mode with `fastModel`, warm-cache reuse, 4,000-character compact handoffs, and zero-token `visibility: ["app"]` UI polling.

**What account or subscription do I need?**

You can use any of these supported paths.

- Official `codex login` with an OpenAI/ChatGPT Codex account. This supports the official five-hour and weekly quota readout through `codex app-server`.
- `OPENAI_API_KEY` or `~/.codex/auth.json` with a direct OpenAI API key.
- A third-party relay or custom `model_provider` in `~/.codex/config.toml`, such as Magpie, CC Switch, or another OpenAI-compatible relay. These do not require an official Codex account. Official quota gauges require official authentication. If a relay does not support `--output-schema`, use `codex_review(mode="uncommitted")` or `codex_dispatch(role="reviewer")`. Optional external OpenAI-compatible endpoints such as DeepSeek, OpenRouter, and Ollama can also be configured in the UI for `codex_ask`.

The Console shows Auto as the provider Codex CLI actually resolves, for example `Auto → openai` when no custom `model_provider` is configured. If an older `config.toml` still selects a custom relay, choose **OpenAI (official)** in the Console or Sidebar to override it for Conductor launches without editing that file.

**How well is Windows supported?**

Windows is a first-class CI-tested target alongside `ubuntu-latest` and `macos-latest`, across Node 20, 22, and 24. Built-in handling resolves Codex across `PATH`, npm `.cmd` shims, and WindowsApps Store installs, unwraps `.exe` targets when possible to avoid shell fallback, and recognizes `~/.codex/.sandbox-bin/codex.exe`. It cancels process trees with `taskkill /PID ... /T /F`, normalizes project paths case-insensitively on `win32`, adds automatic loopback `NO_PROXY` entries for local relays, rotates `.1` logs cleanly on Windows, and supports safe in-place plugin upgrades and guarded `--uninstall` checks with `node scripts/install.mjs`. Codex worker execution inside Windows sandboxes remains subject to Codex CLI's own OS sandbox rules.

**Does my data leave my machine? How are API keys stored?**

The plugin has zero runtime dependencies, no cloud backend of its own, and sends no telemetry to the author or any third-party server. Tasks, settings, shared briefs, per-task redacted invocation sidecars (`tasks/<taskId>/invocation.json`), saved transcript exports (`exports/*.md|.json`), update-check cache (`update-check.json`), and optional local telemetry (`telemetry.jsonl`, disabled with `CODEX_TELEMETRY=0`) stay locally in `PLUGIN_DATA`, which defaults to `~/.gemini/codex-conductor-data`.

Conductor's outbound network calls are strictly limited to: (1) an optional, non-blocking `GET` to the public GitHub Releases API (`https://api.github.com/repos/xiangsi-max/antigravity-codex-conductor/releases/latest`, 6h cache, 4s timeout, disabled with `CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK=1`), (2) requests to external OpenAI-compatible `baseUrl` endpoints you explicitly configure and enable/ping (`providers.json`), (3) local loopback TCP latency probes (`127.0.0.1`), and (4) traffic initiated by the spawned Codex CLI itself. See the complete source-verified egress inventory in [docs/threat-model.md](./docs/threat-model.md).

Codex CLI config (`~/.codex/config.toml`) and auth files (`~/.codex/auth.json` / `OPENAI_API_KEY`) are read only to determine provider metadata and whether authentication is configured; credential values are never returned to clients, written to logs, or exfiltrated. Optional external provider API keys entered in the Conductor UI are stored locally in `<dataDir>/providers.json` (`0o600` on POSIX; user-profile NTFS ACLs on Windows), masked as `sk-***xxxx` in UI/tool outputs, and sent only to their own configured `baseUrl`. Invocation sidecars and transcript exports redact Bearer tokens, API-key-style assignments, private keys, token families, and query-string credentials before storage, response, or export; the patterns are best-effort and not a guarantee against arbitrary secrets pasted into free-form prompts.

**Who is this for — and who should skip it?**

This is for developers using both Antigravity and OpenAI Codex CLI through an official account, an API key, or relays such as Magpie and CC Switch who want shared workspace context, multi-worker `--worktree` delegation, independent cross-model reviews, and an in-IDE status and console UI.

Skip it if you only want Antigravity solo or prefer to keep Collaboration Mode `OFF`, if you prefer running standalone Codex CLI directly in a terminal without MCP orchestration, or if your environment cannot install Node.js `>= 20` or Codex CLI.

---

## Optional DSH integration

On Windows, Conductor checks `DSH_CLI_PATH` and `PATH` first. When neither provides a CLI, it checks the registered DeepSeek Harness desktop installation for its bundled `dsh.cmd`. An invalid explicit override is reported so you can correct it.

This project is primarily designed for Antigravity, including its native Console, Sidebar, collaboration switch, and MCP App UI. DSH can also use the same Codex Conductor package through the official `@deepseek-ai/dsh-mcp-client`. DSH starts its own local MCP server process, sharing the Codex CLI installation and login under the same operating-system user.

**One-Click Auto-Setup (Recommended):** Open the Antigravity Console's **Use with DSH** tab. Conductor automatically detects your local `dsh` CLI version and profiles (such as `desktop`, `tui`, `web`, `acp`), lets you select one or multiple profiles, defaults to launching the local installed plugin (`node <src/server.js>`, instant offline startup — with a toggle to switch to `npx -y antigravity-codex-conductor`), installs the version-matched `@deepseek-ai/dsh-mcp-client@<dsh-version>`, safely writes a delimited managed block into each selected `cordis.patch.yml` (preserving existing Magpie/provider config with a `.bak-codex-conductor` backup), verifies non-desktop profiles via `dsh --dump-config`, and supports one-click removal of only Conductor's managed block.

**Manual Setup Fallback:** Install the MCP client in the DSH profile you use. DSH validates client compatibility against its runtime, so match the package version to `dsh --version`:

```bash
dsh --version
dsh plugin --profile <profile> add @deepseek-ai/dsh-mcp-client@0.2.2-rc.5
```

Replace `0.2.2-rc.5` when your DSH runtime reports another version. That exact pairing is verified on Windows. An unpinned install resolves the npm `latest` tag, which may not match the installed DSH runtime.

Add this entry to that profile's `cordis.patch.yml`. Without `DSH_HOME`, profiles live under `~/.dsh/profiles/<profile>`. With `DSH_HOME` set, use `$DSH_HOME/profiles/<profile>`:

```yaml
- insert:
    - id: mcp-codex-conductor
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: codex_conductor
        transport: stdio
        command: npx
        args: [-y, antigravity-codex-conductor]
        cwd: .
        toolCallTimeoutMs: 600000
        startupTimeoutMs: 120000
```

The `cwd: .` setting uses the directory DSH was started from. Start DSH from the project workspace, or replace `.` with the absolute workspace path. This also sets the MCP server's default working directory for Codex tools.

After restarting the DSH profile, tools use the `mcp__codex_conductor__` prefix. Call `mcp__codex_conductor__codex_set_collab_mode` with `enabled: true` once before using worker tools. Settings, collaboration mode, and task history are shared when both instances use the same data directory. The Console's DSH setup tab reads the current Conductor data directory and inserts it into the copied configuration automatically, quoting Windows paths and spaces as one YAML argument. If you configure DSH manually, add the actual Antigravity data path, for example `args: [-y, antigravity-codex-conductor, "--data-dir=C:/Users/name/App Data/codex-conductor-data"]`, and keep the whole `--data-dir=...` value as one argument. If you omit the argument, DSH uses the default `~/.gemini/codex-conductor-data` directory.

DSH scrubs credential-like environment variables before spawning MCP servers, including `OPENAI_API_KEY` and custom provider `env_key` names. File-based Codex CLI login (`~/.codex/auth.json` and `~/.codex/config.toml`) remains shared between clients. If your Codex setup depends on an environment variable, forward only that variable explicitly in the MCP entry:

```yaml
        env:
          OPENAI_API_KEY: !!js process.env.OPENAI_API_KEY
```

For a custom provider, replace `OPENAI_API_KEY` with its configured `env_key` name. The `startupTimeoutMs: 120000` field is supported by the verified `0.2.2-rc.5` client. Remove that field if you pair the profile with an older client whose schema rejects it.

Codex CLI treats a custom provider's `env_key` as authoritative. If that variable is missing, Doctor reports the provider as unconfigured even when a global ChatGPT login exists, because Codex execution itself will reject the request.

On Windows, keep `npx` on `PATH`. If DSH cannot resolve it, set `command` to the absolute path of `npx.cmd` instead.

When testing from a checkout of this repository, launch DSH from your target project or configure `node` with the absolute path to this checkout's `src/server.js`. In the plugin repository root, npm can resolve the checkout's own package name instead of fetching the published CLI.

DSH receives the core MCP tools. The Antigravity Console and Sidebar remain Antigravity-specific. Use Antigravity to access the visual dashboard, quota panels, model settings, and DSH setup guide.

The DSH MCP client follows DSH's Cordis YAML integration documented in the [official DSH MCP client guide](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/README.md).

---

## Verification & Project Docs

```bash
npm run check:version
npm test
npm run smoke
npm run doctor
npm run bench
```

- [Security Policy](./SECURITY.md) · [Threat Model](./docs/threat-model.md) · [Contributing Guide](./CONTRIBUTING.md) · [Changelog](./CHANGELOG.md) · [60s Demo Script](./docs/demo-script.md) · [MIT License](./LICENSE)
