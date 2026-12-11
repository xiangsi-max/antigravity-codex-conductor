[English](./README.md) | [简体中文](./README.zh-CN.md)

# Antigravity × Codex Conductor

[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](./LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/Node-%3E%3D%2018-339933.svg?logo=node.js&logoColor=white)](./package.json)
[![MCP](https://img.shields.io/badge/Protocol-MCP%20%2B%20MCP%20App-6366f1.svg)](./mcp_config.json)
[![Dual Engine](https://img.shields.io/badge/Engine-app--server%20%2B%20exec-0ea5e9.svg)](#dual-engine-architecture)
[![GitHub Stars](https://img.shields.io/github/stars/xiangsi-max/antigravity-codex-conductor?style=flat&color=38bdf8)](https://github.com/xiangsi-max/antigravity-codex-conductor/stargazers)
[![CI](https://github.com/xiangsi-max/antigravity-codex-conductor/actions/workflows/ci.yml/badge.svg)](https://github.com/xiangsi-max/antigravity-codex-conductor/actions/workflows/ci.yml)

**Antigravity conducts, Codex works.** Zero-dependency native Antigravity plugin, dual-engine MCP orchestrator (`codex app-server --stdio` + `codex exec`), multi-provider router (Magpie / CC Switch / DeepSeek / OpenRouter / Ollama), official quota monitor, and 5-tab Frosted Graphite console + 7-state particle orb sidebar.  
**Install in 1 command**: `git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git ~/.gemini/config/plugins/codex-conductor`  
**See it in action**: [Live Animated Walkthrough & Interface Preview →](#demo)

---

## Demo

![Antigravity × Codex Conductor Live Walkthrough](./docs/demo.gif)

---

## Interface Preview

| Codex Status Sidebar (`codex_open_status` · 7-State Orb) | Global Console (`Overview` · 5h/7d Official Quota Gauges) |
| :---: | :---: |
| ![Codex Status Sidebar](./docs/images/sidebar-dark.png) | ![Dashboard Overview Dark](./docs/images/dashboard-dark.png) |

| Crisp Light Theme (`Overview` · Relay Latency & Tokens) | Workers, Git Delta & Cross-Model Review (`Workers & History`) |
| :---: | :---: |
| ![Dashboard Overview Light](./docs/images/dashboard-light.png) | ![Workers and Review Findings](./docs/images/dashboard-review.png) |

| Providers, Live Ping & Model Matrix (`Providers & Models`) | Persistent Threads & Lifecycle Control (`Threads`) |
| :---: | :---: |
| ![Providers and Models Tab](./docs/images/dashboard-providers.png) | ![Threads Manager Tab](./docs/images/dashboard-threads.png) |

---

## Comparison: Why Codex Conductor `v0.6.0`?

| Capability | **Codex Conductor `v0.6.0`** | Direct Codex CLI | Single-Worker MCP Wrappers |
| :--- | :--- | :--- | :--- |
| **Native Antigravity Plugin** | Built-in `plugin.json`, `hooks.json` & skills — auto-discovered, zero manual `mcp_config.json` | N/A | Manual `mcp_config.json` & rule copy |
| **Dual Execution Engine** | Persistent `codex app-server --stdio` (quota, models, threads) **+** isolated `codex exec` workers | Manual CLI calls | `app-server` only or `exec` only |
| **Parallel `--worktree` Workers** | True parallel `--worktree` fan-out (`codex_wait` `all`/`any`) **+** per-repo write locks when in-place | Manual terminals | Single-repo serialized only |
| **Thread `resume` & `fork`** | Warm `resume` **+** explicit A/B `fork` + archive/reset controls | CLI subcommands | Often missing `fork` |
| **Structured Cross-Model Review** | Built-in `codex_review` (`--output-schema`) + severity/line findings table | Manual prompt | Free-text ask only |
| **Pre/Post Git Delta Audit** | Fingerprints repo before/after tasks — excludes pre-existing dirty files from diffs | Full repo `git diff` | Diff stat / audit varies |
| **Magpie / CC Switch / Custom Relays** | Native `~/.codex/config.toml` channel switcher + TCP `ms` ping + loopback `NO_PROXY` | Manual flags | Primarily official login |
| **External Multi-Provider Router** | In-UI DeepSeek / OpenRouter / Ollama / OpenAI-compat CRUD, latency test, & `<provider>/<model>` `codex_ask` routing | Unsupported | Some DeepSeek routing |
| **Official 5h & Weekly Quota UI** | 28px SVG Ring Micro-Gauges via `account/rateLimits/read` + relay latency fallback | CLI only | Ring gauges on official auth |
| **Solo vs Dual-Agent Toggle** | 1-click UI/tool toggle backed by `PreInvocation` Hook & hard server guard | N/A | Always on |
| **Runtime Dependencies** | **0 npm dependencies**, zero frontend build step (`Node >= 18`) | N/A | Often requires Node UI build |

---

## Dual-Engine Architecture

```mermaid
flowchart LR
  U[User] --> AGY[Antigravity Conductor]
  AGY -->|MCP stdio · 27 Tools| MCP[Codex Conductor MCP Server]
  MCP <-->|Persistent JSON-RPC| APP[codex app-server --stdio]
  APP -->|5h/7d Quota · Models · Threads| UI[Sidebar + 5-Tab Console]
  MCP -->|Write Lock or --worktree| EXEC[codex exec --json Workers]
  MCP -->|provider/model Route| EXT[DeepSeek / OpenRouter / Ollama]
  EXEC -->|Git Delta + Schema Review| AUD[Scoped Diff + 7d Telemetry]
```

---

## Key Features (`v0.6.0`)

- **Zero Runtime Dependencies**: Pure Node.js (`>= 18`) CommonJS backend & vanilla HTML/CSS/JS frontend — clone straight into `~/.gemini/config/plugins/codex-conductor` with **no `npm install` or build step**.
- **Dual-Engine (`codex app-server --stdio` + `codex exec`)**: Reuses a persistent lazy `app-server` process for instant `model/list`, official `account/rateLimits/read` 5h/7d quotas, and `thread/list` + `thread/archive`, while running code edits & structured reviews inside clean, `--worktree`-capable `exec` workers.
- **External OpenAI-Compatible Multi-Provider Router**: Add, edit, enable/disable, benchmark (`GET /models` latency in `ms`), and route `codex_ask(model="deepseek/deepseek-reasoner")` to **DeepSeek**, **OpenRouter**, **Ollama**, or any OpenAI-compatible relay right from `Providers & Models` (keys stay masked in `<dataDir>/providers.json` and are never exposed to the LLM).
- **7-State Physics Particle Orb & Dual-View UI**:
  - **Sidebar (`codex_open_status`)**: Right-pane status card with 7 distinct canvas orb animations (`idle`, `connecting`/`queued` sonar ripples, `thinking` 3D constellation, `coding` dual-helix stream, `executing` kinetic turbine, `completed` `✓`, `failed` `×`), clickable Git Delta files, syntax-colored diff snippet, and live SVG steps.
  - **5-Tab Dashboard (`codex_open_console`)**: `Overview` (Official 5h/7d Quota Ring Gauges or Relay Latency Strip + KPI cards + 7-day interactive chart), `Workers & History` (search/status filters + colored scoped diff + structured review table), `Providers & Models` (Codex channels + External CRUD + Model Matrix), `Threads` (app-server threads + Archive/Reset/Clear Project), and `Settings & Health`.
- **Pre/Post Git Delta Audit & Per-Git-Root Write Locks**: Snapshots workspace file fingerprints before launch and diffs against completion so diffs strictly reflect what that worker touched — excluding pre-existing dirty files. Unisolated `workspace-write` tasks serialize automatically; `--worktree` workers execute concurrently.
- **Hybrid `codex_ask`, Activity `idleTimeoutMs`, `--ephemeral` & `openWorldHint: false`**: Quick inline waits (`syncWaitMs` default `45000ms`), non-disruptive idle timeout resetting on every output chunk, ephemeral mode, explicit `annotations` across all **27 tools**, local JSONL telemetry with privacy switches, and terminal diagnostics (`npm run doctor`).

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

Or clone anywhere and run the installer (copies in-place safely on Windows even while Antigravity is running):
```bash
git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git
cd antigravity-codex-conductor
node scripts/install.mjs
```

### Option B: Standalone MCP Registration & Terminal Diagnostics
```bash
node scripts/install.mjs --print-mcp-config
node src/server.js --doctor
```

---

## MCP Tools & UI Reference (27 Tools)

### Model-Visible Tools (16)
| Tool | Purpose |
| :--- | :--- |
| `codex_doctor` | Inspect Codex binary resolution, dual-engine capabilities, Git, auth, relay latency, collaboration mode, and settings |
| `codex_set_collab_mode` | Turn Antigravity × Codex Collaboration Mode `ON` or `OFF` (`OFF` = Antigravity Solo Mode) |
| `codex_set_provider` | Switch persistent default Codex `model_provider` (`magpie`, `custom`, or `auto` for CC Switch / `config.toml`) |
| `codex_list_models` | Discover merged Codex `app-server` models + enabled external models (`deepseek/deepseek-reasoner`, etc.) |
| `codex_ask` | Fast read-only consultation / second opinion (`syncWaitMs` default `45s`, auto-routes `<provider>/<model>` to external APIs or runs Codex read-only) |
| `codex_dispatch` | Launch an async `codex exec` worker with role preset, `--worktree` isolation, `idleTimeoutMs`, and `ephemeral` |
| `codex_wait` | Event-driven wait on `taskIds` (`mode: "all" \| "any"`) |
| `codex_resume` | Continue a warm Codex thread (`codex exec resume`) with new feedback/logs |
| `codex_fork` | Branch an existing Codex thread (`codex exec fork`) for A/B exploration |
| `codex_review` | Cross-model code review (`structured` JSON Schema or native `uncommitted` / `base` / `commit`) |
| `codex_status` | Get detailed status, live `phase`, thread ID, `gitDelta`, timeline events, summary, and scoped git diff |
| `codex_list_tasks` | List active and historical Conductor tasks |
| `codex_cancel` | Terminate a running Codex worker process tree |
| `codex_manage_threads` | List `app-server` threads + local sessions, `archive` a thread, `clear_project` history, or `reset_app_server` |
| `codex_open_status` | Open minimalist right-pane **Codex Status** sidebar (`ui://codex-conductor/sidebar.html`) |
| `codex_open_console` | Open full 5-tab **Codex Conductor** Dashboard (`ui://codex-conductor/console.html`) |

### App-Only UI Tools (11, `visibility: ["app"]`)
- `codex_ui_snapshot`, `codex_ui_cancel_task`, `codex_ui_clear_finished`, `codex_ui_set_provider`, `codex_ui_set_collab_mode`, `codex_ui_update_settings`, `codex_ui_clear_telemetry`, `codex_ui_quota`, `codex_ui_models`, `codex_ui_providers`, `codex_ui_threads`

---

## Configuration & Environment Variables

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `CODEX_PATH` | Auto-resolved | Explicit path to `codex` / `codex.exe` / `.cmd` shim |
| `CODEX_IDLE_TIMEOUT_MS` | `300000` (5 min) | Activity-based idle timeout per worker; resets on every output chunk (`0` disables) |
| `CODEX_EPHEMERAL` | `0` | Set `1` or `true` to pass `--ephemeral` to `codex exec` by default |
| `CODEX_TELEMETRY` | `1` | Set `0` or `false` to disable writing `<dataDir>/telemetry.jsonl` (`PLUGIN_DATA/telemetry.jsonl`) |
| `CODEX_TELEMETRY_CONTENT` | `1` | Set `0` or `false` to scrub task titles from local telemetry records |
| `CODEX_OPEN_WORLD_HINT` | `0` | Set `1` or `true` to declare `openWorldHint: true` in MCP tool annotations (defaults to `false`) |

---

## Security & Local Data Hygiene

- **Least Privilege & Write Locks**: `reviewer`, `debugger`, and `second_opinion` run `sandbox: "read-only"`; concurrent non-worktree edits serialize per Git root automatically.
- **Zero Credential Exposure**: `codex_doctor`, `telemetry.jsonl`, and `ExternalProviderStore.listSanitized()` never return raw API keys (`sk-***xxxx` masked preview only, saved with `0o600` permissions in `<dataDir>/providers.json`).
- **100% Local Server**: Zero external telemetry servers. Your code only reaches the model provider/relay you explicitly configure.

---

## Verification & Project Docs

```bash
npm test
npm run smoke
npm run doctor
```

- [Contributing Guide](./CONTRIBUTING.md) · [Changelog](./CHANGELOG.md) · [v0.6.0 Release Draft](./docs/release-v0.6.0.md) · [60s Demo Script](./docs/demo-script.md) · [MIT License](./LICENSE)
