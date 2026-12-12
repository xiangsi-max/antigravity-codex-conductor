[English](./README.md) | [简体中文](https://github.com/xiangsi-max/antigravity-codex-conductor/blob/main/docs/README.zh-CN.md)

# Antigravity × Codex Conductor

[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](./LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/Node-%3E%3D%2018-339933.svg?logo=node.js&logoColor=white)](./package.json)
[![MCP](https://img.shields.io/badge/Protocol-MCP%20%2B%20MCP%20App-6366f1.svg)](./mcp_config.json)
[![Dual Engine](https://img.shields.io/badge/Engine-app--server%20%2B%20exec-0ea5e9.svg)](#dual-engine-architecture)
[![Official CLI Safe](https://img.shields.io/badge/Safety-Official%20CLI%20Only-10b981.svg)](#official-protocol--account-safety-guarantee)
[![GitHub Stars](https://img.shields.io/github/stars/xiangsi-max/antigravity-codex-conductor?style=flat&color=38bdf8)](https://github.com/xiangsi-max/antigravity-codex-conductor/stargazers)
[![CI](https://github.com/xiangsi-max/antigravity-codex-conductor/actions/workflows/ci.yml/badge.svg)](https://github.com/xiangsi-max/antigravity-codex-conductor/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/antigravity-codex-conductor?color=cb3837&logo=npm)](https://www.npmjs.com/package/antigravity-codex-conductor)
[![Official MCP Registry](https://img.shields.io/badge/MCP%20Registry-v0.8.0-6366f1.svg)](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.xiangsi-max%2Fantigravity-codex-conductor/versions/latest)
[![Glama MCP Server](https://glama.ai/mcp/servers/xiangsi-max/antigravity-codex-conductor/badges/score.svg)](https://glama.ai/mcp/servers/xiangsi-max/antigravity-codex-conductor)

**Save combined Antigravity + Codex quota while running dual-agent orchestration** — enabled by default via **Quota-Saver Mode** (`warm-thread prompt cache reuse`, tiered `fastModel` routing for read-only `codex_ask`, `4 KB` compact handoffs capped at `4,000` chars, and `0-token` app-only UI polling across `14` `visibility: ["app"]` tools). Antigravity conducts and verifies; Codex executes in isolated `--worktree` sandboxes, closes acceptance loops via 1-click `codex_rework`, supports model-aware `service_tier` speed tiers (`Standard` / `Fast` / `Ultrafast`), and runs with **0 runtime dependencies** (`Node >= 18`, 33 MCP tools, `codex app-server --stdio` + `codex exec`).

**Install in 1 command**: `git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git ~/.gemini/config/plugins/codex-conductor`  
**See it in action**: [Live Animated Walkthrough & Interface Preview →](#demo)

---

## Demo

![Antigravity × Codex Conductor Live Walkthrough](./docs/demo.gif)

---

## Interface Preview

| Codex Status Sidebar (`codex_open_status` · 7-State Orb & Model Quick-Bar) | Global Console (`Overview` · Quota Efficiency & Shared Session Brief) |
| :---: | :---: |
| ![Codex Status Sidebar](./docs/images/sidebar-dark.png) | ![Dashboard Overview Dark](./docs/images/dashboard-dark.png) |

| Crisp Light Theme (`Overview` · Relay Latency, Model & Shared Context) | Workers, Reused Sessions & Review (`Workers & History`) |
| :---: | :---: |
| ![Dashboard Overview Light](./docs/images/dashboard-light.png) | ![Workers and Review Findings](./docs/images/dashboard-review.png) |

| Interactive Model Switcher & Channel Ping (`Providers & Models`) | Shared Workspace Briefs & Persistent Threads (`Threads`) |
| :---: | :---: |
| ![Providers and Models Tab](./docs/images/dashboard-providers.png) | ![Threads Manager Tab](./docs/images/dashboard-threads.png) |

---

## What's New in `v0.8.0`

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
Running two agents should **reduce**, not double, combined token/credit usage. Enabled by default (`quotaSaverMode: true`):
1. **Prompt-Cache Reuse (`reusedSession`)**: Warm workspace threads keep system + repo context cached on Codex side (`cacheHitRate%` and `estimatedTokensSaved` shown live in the `Quota Efficiency` KPI card).
2. **Tiered Fast-Ask Routing (`fastModel`)**: Lightweight `codex_ask` checks route automatically to your cheaper `fastModel` when set, saving flagship quota for coding and deep reviews.
3. **4 KB Compact Handoffs (`COMPACT_HANDOFF_CHARS = 4000`)**: Caps verbose intermediate logs returned into Antigravity's context window.
4. **Zero-Token App-Only Polling**: UI refreshes and quota gauges use `visibility: ["app"]` tools (`codex_ui_*`), consuming **0 LLM context tokens**.

### Official Protocol & Account Safety Guarantee
- **Official CLI Only**: Executes exclusively official `codex` CLI subcommands (`codex exec`, `codex app-server --stdio`) and user-configured OpenAI-compatible API endpoints.
- **Zero Ban Risk / Zero Scraping**: Never touches browser cookies, unofficial web endpoints, private tokens, or session hijacking.
- **Zero Credential Exfiltration**: API keys (`sk-***xxxx`) stay masked in local `<dataDir>/providers.json` (`0o600`), never leaked to LLM prompts, audited in `Settings & Health` and `npm run doctor`.

---

## Comparison: Why Codex Conductor `v0.8.0`?

| Capability | **Codex Conductor `v0.8.0`** | [`agy-whip-codex`](https://github.com/kingrichsound/agy-whip-codex) | Direct Codex CLI | Single-Worker MCP Wrappers |
| :--- | :--- | :--- | :--- | :--- |
| **Native Antigravity Plugin** | Built-in `plugin.json`, `hooks.json` & skills — auto-discovered, zero manual config | Antigravity plugin with supervisor workflow & stealth option | N/A | Manual `mcp_config.json` & rule copy |
| **Quota-Saver Architecture** | Warm-thread cache reuse + tiered `fastModel` + `4 KB` compact handoffs + `0-token` app-only UI polling + live `Quota Efficiency` KPI | Focuses on task brief & review oversight | Manual flags | Full context re-sent every turn |
| **Shared Session & Coordination** | Persistent per-workspace goal/decisions/constraints brief + warm thread auto-resume | Collaborative blackboard with pinned contracts & async notes | Separate history | Stateless single prompt per call |
| **Acceptance Rework Loop** | `codex_rework` + `codex_ui_rework` + editable UI drawer from review findings + persisted round history | 1-click "whip" rework feedback loop | Manual `codex exec resume` | Manual re-prompt |
| **Speed Tiers (`service_tier`)** | Model-aware local validation (`fast` → `priority`, `ultrafast`, `flex`), explicit global degradation warning & UI selector | Native `service_tier` speed tier selector | `-c service_tier=...` flag | Rarely exposed |
| **Execution Engine & Runner** | Dual engine: persistent `codex app-server --stdio` **+** isolated `codex exec` (`--worktree` parallel + per-repo write locks) | Hot-reload-resilient detached runner + local CLI/app-server integration | Manual CLI calls | `app-server` only or `exec` only |
| **Multi-Provider & External Routing** | `~/.codex/config.toml` channel switcher (Magpie / CC Switch) + external `codex_ask` router (DeepSeek / OpenRouter / Ollama) + TCP `ms` ping | Official local Codex CLI / Desktop app integration | Manual flags | Primarily official login |
| **Structured Cross-Model Review** | Built-in `codex_review` (`--output-schema`) + severity/line findings table + pre/post Git Delta audit | Multi-round markdown evaluations & diff inspection | Manual prompt | Free-text ask only |
| **Silent Update Check** | 6h-cached non-blocking GitHub Releases check + banner + `--doctor` comparison (`CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK=1`) | Built-in silent update check | Manual `codex update` | Rarely included |
| **Packaging & Dependencies** | **0 npm dependencies** (`Node >= 18`), npm `npx`, Official MCP Registry & Glama Grade A (33 tools) | GitHub plugin install | Native binary | Often requires build step |

---

## Dual-Engine Architecture

```mermaid
flowchart LR
  U[User] --> AGY[Antigravity Conductor]
  AGY -->|MCP stdio · 33 Tools| MCP[Codex Conductor MCP Server]
  MCP <-->|Shared Goal + Warm Threads| SESS[SharedSessionStore]
  MCP <-->|Persistent JSON-RPC| APP[codex app-server --stdio]
  APP -->|5h/7d Quota · Models · Threads| UI[Sidebar + 5-Tab Console]
  MCP -->|Write Lock or --worktree| EXEC[codex exec --json Workers]
  MCP -->|Fast Ask / provider/model| EXT[DeepSeek / OpenRouter / Ollama]
  EXEC -->|Git Delta + Schema Review| AUD[Scoped Diff + Quota Efficiency]
```

---

## Quick Start

### Prerequisites
1. **Node.js `>= 18`**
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

## MCP Tools & UI Reference (33 Tools)

### Model-Visible Tools (19)
| Tool | Purpose |
| :--- | :--- |
| `codex_doctor` | Inspect Codex binary resolution, dual-engine capabilities, `safetyAudit`, cached version update comparison, Git, auth, relay latency, collaboration mode & settings |
| `codex_set_collab_mode` | Turn Antigravity × Codex Collaboration Mode `ON` or `OFF` (`OFF` = Antigravity Solo Mode) |
| `codex_set_provider` | Switch persistent default Codex `model_provider` (`magpie`, `custom`, or `auto` for CC Switch / `config.toml`) |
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
| `codex_cancel` | Terminate a running Codex worker process tree |
| `codex_manage_threads` | List `app-server` threads + local sessions, `archive` a thread, `clear_project` history, or `reset_app_server` |
| `codex_open_status` | Open minimalist right-pane **Codex Status** sidebar (`ui://codex-conductor/sidebar.html`) |
| `codex_open_console` | Open full 5-tab **Codex Conductor** Dashboard (`ui://codex-conductor/console.html`) |

### App-Only UI Tools (14, `visibility: ["app"]`, 0 LLM Tokens)
- `codex_ui_snapshot`, `codex_ui_cancel_task`, `codex_ui_clear_finished`, `codex_ui_set_provider`, `codex_ui_set_collab_mode`, `codex_ui_set_model`, `codex_ui_rework`, `codex_ui_session`, `codex_ui_update_settings`, `codex_ui_clear_telemetry`, `codex_ui_quota`, `codex_ui_models`, `codex_ui_providers`, `codex_ui_threads`

---

## Configuration & Environment Variables

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `CODEX_PATH` | Auto-resolved | Explicit path to `codex` / `codex.exe` / `.cmd` shim |
| `CODEX_IDLE_TIMEOUT_MS` | `300000` (5 min) | Activity-based idle timeout per worker; resets on every output chunk (`0` disables) |
| `CODEX_EPHEMERAL` | `0` | Set `1` to pass `--ephemeral` to `codex exec` by default |
| `CODEX_TELEMETRY` | `1` | Set `0` to disable writing `<dataDir>/telemetry.jsonl` (`PLUGIN_DATA/telemetry.jsonl`) |
| `CODEX_TELEMETRY_CONTENT` | `1` | Set `0` to scrub task titles from local telemetry records |
| `CODEX_OPEN_WORLD_HINT` | `1` | Networked tools (11 tools) declare `openWorldHint: true` by default; set `0`, `false`, or `no` to force `false` across all tools for strict sandbox clients |
| `CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK` | `0` | Set `1` (or `true`/`yes`) to completely disable the 6-hour cached GitHub Releases update check |

---

## FAQ

**How is this different from using Codex CLI directly?**

Codex Conductor is a native Antigravity MCP plugin with 33 tools, a collaboration toggle in `hooks.json`, and an MCP App Sidebar plus a five-tab Console. It adds a shared per-workspace goal, decisions, and constraints brief through `SharedSessionStore` with warm-thread auto-resume, parallel `--worktree` workers with per-repository write locks for in-place writable tasks, pre/post Git Delta audits, structured cross-model `codex_review`, 1-click acceptance rework (`codex_rework` + `codex_ui_rework`), model-aware `service_tier` speed tiers, one-click UI model/provider switching, and Quota-Saver mode with `fastModel`, warm-cache reuse, 4,000-character compact handoffs, and zero-token `visibility: ["app"]` UI polling.

**What account or subscription do I need?**

You can use any of these supported paths.

- Official `codex login` with an OpenAI/ChatGPT Codex account. This supports the official five-hour and weekly quota readout through `codex app-server`.
- `OPENAI_API_KEY` or `~/.codex/auth.json` with a direct OpenAI API key.
- A third-party relay or custom `model_provider` in `~/.codex/config.toml`, such as Magpie, CC Switch, or another OpenAI-compatible relay. These do not require an official Codex account. Official quota gauges require official authentication. If a relay does not support `--output-schema`, use `codex_review(mode="uncommitted")` or `codex_dispatch(role="reviewer")`. Optional external OpenAI-compatible endpoints such as DeepSeek, OpenRouter, and Ollama can also be configured in the UI for `codex_ask`.

**How well is Windows supported?**

Windows is a first-class CI-tested target alongside `ubuntu-latest` and `macos-latest`, across Node 20 and 22. Built-in handling resolves Codex across `PATH`, npm `.cmd` shims, and WindowsApps Store installs, unwraps `.exe` targets when possible to avoid shell fallback, and recognizes `~/.codex/.sandbox-bin/codex.exe`. It cancels process trees with `taskkill /PID ... /T /F`, normalizes project paths case-insensitively on `win32`, adds automatic loopback `NO_PROXY` entries for local relays, and supports safe in-place plugin upgrades with `node scripts/install.mjs` while Antigravity is running. Codex worker execution inside Windows sandboxes remains subject to Codex CLI's own OS sandbox rules.

**Does my data leave my machine? How are API keys stored?**

The plugin has zero runtime dependencies, no cloud backend of its own, and sends no telemetry to the author or any third-party server. Tasks, settings, shared briefs, update-check cache (`update-check.json`), and optional local telemetry (`telemetry.jsonl`, disabled with `CODEX_TELEMETRY=0`) stay locally in `PLUGIN_DATA`, which defaults to `~/.gemini/codex-conductor-data`.

The **only** outbound network request initiated by Conductor itself (outside the model/provider requests you explicitly run) is a single optional, non-blocking `GET` to the public GitHub Releases API (`https://api.github.com/repos/xiangsi-max/antigravity-codex-conductor/releases/latest`) cached for 6 hours to detect newer versions. It sends no user data or workspace identifiers, fails silently when offline or rate-limited, and can be completely disabled by setting `CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK=1`.

Model traffic, including prompts, diffs, and code snippets, is sent only to the Codex CLI backend, relay, or external provider you configure. Local Ollama stays local, while cloud endpoints receive the model requests sent to them. Codex CLI credentials remain in `~/.codex/auth.json`, `~/.codex/config.toml`, or environment variables and are never echoed into prompts. Optional external provider API keys entered in the Conductor UI are stored locally in `<dataDir>/providers.json`, written with `0o600` on POSIX (on Windows it inherits the user profile directory's default filesystem permissions). They are masked as `sk-***xxxx` in UI and tool outputs and are never sent to LLM prompts.

**Who is this for — and who should skip it?**

This is for developers using both Antigravity and OpenAI Codex CLI through an official account, an API key, or relays such as Magpie and CC Switch who want shared workspace context, multi-worker `--worktree` delegation, independent cross-model reviews, and an in-IDE status and console UI.

Skip it if you only want Antigravity solo or prefer to keep Collaboration Mode `OFF`, if you prefer running standalone Codex CLI directly in a terminal without MCP orchestration, or if your environment cannot install Node.js `>= 18` or Codex CLI.

---

## Verification & Project Docs

```bash
npm test
npm run smoke
npm run doctor
```

- [Contributing Guide](./CONTRIBUTING.md) · [Changelog](./CHANGELOG.md) · [v0.7.0 Release Draft](./docs/release-v0.7.0.md) · [60s Demo Script](./docs/demo-script.md) · [MIT License](./LICENSE)
