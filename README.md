[English](./README.md) | [简体中文](./README.zh-CN.md)

# Antigravity × Codex Conductor

[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](./LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/Node-%3E%3D%2018-339933.svg?logo=node.js&logoColor=white)](./package.json)
[![MCP](https://img.shields.io/badge/Protocol-MCP%20%2B%20MCP%20App-6366f1.svg)](./mcp_config.json)
[![GitHub Stars](https://img.shields.io/github/stars/xiangsi-max/antigravity-codex-conductor?style=flat&color=38bdf8)](https://github.com/xiangsi-max/antigravity-codex-conductor/stargazers)
[![CI](https://github.com/xiangsi-max/antigravity-codex-conductor/actions/workflows/ci.yml/badge.svg)](https://github.com/xiangsi-max/antigravity-codex-conductor/actions/workflows/ci.yml)

**Antigravity conducts, Codex works.** Zero-dependency MCP orchestration plugin, dual-view interactive dashboard & live sidecar status bar connecting Google Antigravity with OpenAI Codex CLI workers.  
**Install in 1 command**: `git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git ~/.gemini/config/plugins/codex-conductor`  
**See it in action**: [Interface Preview & 60s Recording Script →](#demo)

---

## Demo

![Antigravity × Codex Conductor Overview](./docs/social-preview.png)

<!-- Replace with recorded GIF once captured:
![Antigravity × Codex Conductor Demo](./docs/demo.gif)
-->

> **Demo GIF placeholder**: `docs/demo.gif` is reserved for the 60-second walkthrough recording (parallel `--worktree` dispatch → live sidecar console progress → cross-model code review). Follow [docs/demo-script.md](./docs/demo-script.md) to record and drop `docs/demo.gif` in place, then uncomment the GIF line above.

---

## Interface Preview

| Codex Status Sidebar (`codex_open_status`) | Global Analytics Dashboard (`codex_open_console`) |
| :---: | :---: |
| ![Codex Status Sidebar](./docs/images/sidebar-dark.png) | ![Dashboard Overview Dark](./docs/images/dashboard-dark.png) |

| Crisp Light Theme (`Overview` Tab) | Workers, Git Delta & Cross-Model Review (`Workers & Diff` Tab) |
| :---: | :---: |
| ![Dashboard Overview Light](./docs/images/dashboard-light.png) | ![Workers and Review Findings](./docs/images/dashboard-review.png) |

<details>
<summary><strong>Providers, Magpie / CC Switch & Local Privacy Settings (`Providers & Settings` Tab)</strong></summary>

![Providers and Settings Tab](./docs/images/dashboard-providers.png)

</details>

---

## Who Is This For?

- **Developers using both Antigravity and Codex CLI**: Stop copy-pasting prompts between two separate agents — let Antigravity plan, research, and verify while Codex executes in isolated sandboxes or answers quick inline queries (`codex_ask`).
- **Multi-agent parallel builders**: Dispatch multiple Codex workers concurrently in isolated Git `--worktree`s (or let automatic per-Git-root write locks serialize in-place edits safely), track exact pre/post **Git Delta** file changes, and flip one switch between Solo and Collaboration modes.
- **Engineers who want cross-model code reviews & metrics**: Pair Gemini-family architectural reasoning with OpenAI-family adversarial reviews (`codex_review` & `second_opinion`), backed by local 7-day token/duration analytics.

---

## Why Antigravity + Codex Together?

Instead of treating Antigravity and Codex as redundant coding assistants, **Codex Conductor** assigns each agent what it does best:

| Capability | Antigravity (Conductor) | OpenAI Codex CLI (Worker / Reviewer) |
| :--- | :--- | :--- |
| **Role** | Planning, broad research, tool/MCP & browser E2E verification, final acceptance | Scoped implementation, heavy refactoring, root-cause debugging, independent review |
| **Workspace** | Full IDE/Desktop context, browser control, MCP ecosystem | OS-level sandbox (`read-only` / `workspace-write`) + isolated Git `--worktree` + write-lock safety |
| **Continuity** | Multi-agent conversation & artifact management | Persistent thread IDs (`codex exec resume` & `codex exec fork`) + optional `--ephemeral` |
| **Blind-Spot Check** | Gemini-family architectural reasoning & live UI testing | OpenAI-family second opinion & strict `--output-schema` JSON code review |

```mermaid
flowchart LR
  U[User] --> AGY[Antigravity Conductor]
  AGY -->|MCP: codex_ask / codex_dispatch| MCP[Codex Conductor MCP Server]
  MCP -->|Per-Repo Write Lock or --worktree| WT[Worktree / Sandbox]
  MCP -->|stdin UTF-8 + --json + idleTimeout| CDX[Codex CLI Workers]
  CDX -->|JSONL Events & Thread ID| MCP
  MCP -->|Pre/Post Git Delta & Telemetry| AUD[Scoped Diff + 7d JSONL Analytics]
  AGY -->|Verify & Feed Errors Back| R[codex_resume / codex_fork]
  AGY -->|Cross-Model Audit| REV[codex_review --output-schema]
  MCP -->|Dual SEP-1865 UI Resources| UI[Sidebar Status + 4-Tab Dashboard]
```

---

## Key Features (`v0.5.0`)

- **Zero Runtime Dependencies**: Pure Node.js (`>= 18`) CommonJS — clone or copy straight into `~/.gemini/config/plugins/codex-conductor` with **no `npm install` or build step**.
- **Hybrid Quick Sync + Async Fan-Out (`codex_ask` & `codex_dispatch`)**: Use `codex_ask` with configurable `syncWaitMs` (default `45000ms` / up to `150000ms`) for quick inline answers that seamlessly hand back a `taskId` if still running; use `codex_dispatch` + `codex_wait` (`all` or `any`) for multi-worker pipelines.
- **Pre/Post Git Delta Audit & Write Locks**: Captures workspace file fingerprints before launch and diffs against completion so diffs and `filesChanged` reflect **only** what that worker touched — excluding pre-existing dirty files. Concurrent in-place `workspace-write` tasks serialize automatically via per-Git-root FIFO locks, while `--worktree` tasks run in full parallel.
- **Dual-View Animated UI (`codex_open_status` & `codex_open_console`)**:
  - **Minimalist Right-Pane Sidebar (`codex_open_status`)**: 7-state `<canvas>` Particle Orb, Collaboration switch, provider switcher, 1-click Thread ID copy, color-coded SVG live step stream, clickable Git Delta files, and review verdict card.
  - **4-Tab Frosted Graphite Dashboard (`codex_open_console`)**: `Overview` (4 KPI cards, 7-day SVG chart with `Runs`/`Tokens` toggle, role & project tables), `Workers & Diff`, `Providers & Settings`, and `Health` matrix (Dark + Light themes, EN/中文).
- **Activity-Based Idle Timeout & Ephemeral Option**: `idleTimeoutMs` resets whenever Codex emits `stdout`/`stderr` activity (never kills an active long refactor mid-stream), and `--ephemeral` can be toggled globally or per task.
- **One-Click Collaboration Mode Toggle & Explicit Tool Annotations**: Default to Antigravity Solo Mode (`OFF`) or flip to dual-agent Collaboration (`ON`) via console/sidebar or `codex_set_collab_mode` (enforced by `hooks.json` + server guard). All 21 MCP tools declare explicit `annotations` with `openWorldHint: false` by default (`CODEX_OPEN_WORLD_HINT=1` to opt in).
- **Local Privacy Telemetry & Zero-Config CLI Doctor**: Tracks run counts, success rates, durations, and tokens locally in `~/.gemini/antigravity/plugin_data/codex-conductor/telemetry.jsonl` (or `<dataDir>/telemetry.jsonl`, with `CODEX_TELEMETRY=0` or `CODEX_TELEMETRY_CONTENT=0` / privacy toggle supported). Diagnose anytime from terminal with `npm run doctor` or `node src/server.js --doctor [--json]`.
- **Windows-First & Custom Relay Hardened**: Resolves underlying `codex.exe` through `.cmd` shims and `CODEX_CLI_PATH`, pipes UTF-8 `stdin`, kills trees via `taskkill /T /F`, and auto-probes **Magpie** / **CC Switch** / custom loopback endpoints.

---

## Quick Start

### Prerequisites
1. **Node.js `>= 18`**
2. **OpenAI Codex CLI** installed (`codex --version`) and configured via **any** supported auth method:
   - Official `codex login`, **or**
   - `OPENAI_API_KEY` / `~/.codex/auth.json`, **or**
   - Custom `model_provider` in `~/.codex/config.toml` (such as **Magpie**, **CC Switch**, or other third-party relays — no official Codex account required)
3. **Git** (recommended for `--worktree` isolation and Git Delta audit)

### Option A: One-Command Plugin Install (Recommended for Antigravity)
Clone directly into Antigravity's plugins folder:
```bash
git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git ~/.gemini/config/plugins/codex-conductor
```

Or clone anywhere and run the installer script (copies in-place, safe on Windows even if Antigravity is running):
```bash
git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git
cd antigravity-codex-conductor
node scripts/install.mjs
```
Antigravity auto-discovers plugins under `~/.gemini/config/plugins/` without modifying `config.json`.

### Option B: Standalone MCP Registration & Terminal Diagnostics
```bash
node scripts/install.mjs --print-mcp-config
node src/server.js --doctor
```
Paste the printed snippet into your `mcp_config.json`. Use `--doctor --json` for scriptable health checks.

---

## MCP Tools & UI Reference (21 Tools)

### Model-Visible Tools (14)
| Tool | Purpose |
| :--- | :--- |
| `codex_doctor` | Inspect local Codex binary/shim resolution, capabilities, Git, auth, collaboration mode, settings, and local relay readiness |
| `codex_set_collab_mode` | Turn Antigravity × Codex Collaboration Mode `ON` or `OFF` (persisted; `OFF` = Antigravity Solo Mode) |
| `codex_set_provider` | Switch persistent default `model_provider` (e.g. `magpie`, `custom`, or `auto` for CC Switch / `config.toml`) |
| `codex_ask` | Quick hybrid sync/async question or scoped task (`syncWaitMs` default `45000ms`; seamlessly falls back to `taskId` if still running) |
| `codex_dispatch` | Launch an async `codex exec` worker with role preset (`implementer`, `refactorer`, `reviewer`, `debugger`, `second_opinion`, `custom`), `worktree`, `idleTimeoutMs`, and `ephemeral` |
| `codex_wait` | Event-driven wait on `taskIds` (`mode: "all" \| "any"`) |
| `codex_resume` | Continue a previous worker thread (`codex exec resume`) with new feedback/logs |
| `codex_fork` | Branch an existing thread (`codex exec fork`) for A/B exploration |
| `codex_review` | Run cross-model code review (`structured` JSON Schema or native `uncommitted` / `base` / `commit`) |
| `codex_status` | Get detailed status, live `phase`, thread ID, `gitDelta`, timeline events, handoff summary, and scoped git diff |
| `codex_list_tasks` | List active and historical Conductor tasks |
| `codex_cancel` | Terminate a running Codex worker process tree |
| `codex_open_status` | Open the minimalist right-pane **Codex Status** sidebar UI (`ui://codex-conductor/sidebar.html`) |
| `codex_open_console` | Open the full 4-tab **Codex Conductor** Dashboard (`ui://codex-conductor/console.html`) |

### App-Only UI Tools (7, `visibility: ["app"]`)
- `codex_ui_snapshot`, `codex_ui_cancel_task`, `codex_ui_clear_finished`, `codex_ui_set_provider`, `codex_ui_set_collab_mode`, `codex_ui_update_settings`, `codex_ui_clear_telemetry`

---

## Configuration & Environment Variables

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `CODEX_PATH` | Auto-resolved | Explicit path to `codex` / `codex.exe` / `.cmd` shim |
| `CODEX_IDLE_TIMEOUT_MS` | `900000` (15 min) | Activity-based idle timeout per worker; resets on every `stdout`/`stderr` chunk (`0` disables) |
| `CODEX_EPHEMERAL` | `0` | Set `1` or `true` to pass `--ephemeral` to `codex exec` by default |
| `CODEX_TELEMETRY` | `1` | Set `0` or `false` to disable writing `<dataDir>/telemetry.jsonl` (`PLUGIN_DATA/telemetry.jsonl`) |
| `CODEX_TELEMETRY_CONTENT` | `1` | Set `0` or `false` to scrub task titles/labels from local telemetry records (metadata-only mode) |
| `CODEX_OPEN_WORLD_HINT` | `0` | Set `1` or `true` to advertise `openWorldHint: true` in MCP tool annotations (defaults to `false`) |

---

## Collaboration Mode Toggle (Solo vs. Dual-Agent)

- **One-click Console/Sidebar Switch & MCP Tool**: Toggle between **Solo Mode (Antigravity Only)** (`OFF`, default) and **Collaboration ON (Antigravity × Codex)** from the switch bar in `codex_open_status` / `codex_open_console` or via `codex_set_collab_mode`.
- **Automatic `PreInvocation` Hook Sync**: `hooks.json` + `hooks/collab-mode-hook.js` automatically informs Antigravity whenever the mode changes — no repeated prompt reminders needed.
- **Hard Server Guard**: When `OFF`, `codex_ask`, `codex_dispatch`, `codex_resume`, `codex_fork`, and `codex_review` are blocked cleanly at the MCP server layer.

---

## Example Prompts in Antigravity

- *"Run `codex_doctor` and open the Codex Status sidebar."*
- *"Turn Collaboration Mode ON, then ask Codex via `codex_ask` whether our rate limiter has any subtle race conditions."*
- *"Dispatch Codex (`refactorer` role in a `--worktree`) to extract the auth middleware into a clean module while you prepare E2E tests, then inspect the scoped Git Delta diff."*
- *"Run a structured cross-model Codex review on our uncommitted changes and open the Conductor console to inspect findings and 7-day metrics."*

---

## Security & Sandbox Model

- **Least Privilege by Default**: `reviewer`, `debugger`, and `second_opinion` roles default to `sandbox: "read-only"` (`autoApprove: false`). `--approve-for-me` is only passed when `sandbox === "workspace-write"` and `autoApprove === true`.
- **Concurrency Safety**: Concurrent `workspace-write` tasks without `worktree: true` automatically queue behind per-Git-root FIFO locks; `--worktree` workers run in parallel without blocking.
- **Zero Secret Leakage**: `codex_doctor` and `telemetry.jsonl` never record API keys, bearer tokens, private headers, or prompts.

---

## Custom Relay, Magpie & CC Switch Support

No official OpenAI Codex account is required — **Codex Conductor** supports **Magpie**, **CC Switch**, and custom API relays side-by-side:
- Every worker process naturally loads `~/.codex/config.toml` (custom `model_provider`, `base_url`, `experimental_bearer_token`, `http_headers`) and `~/.codex/auth.json`.
- **Switch freely without touching `config.toml`**: use the **Provider Switcher** in either the Sidebar, Console (`Providers & Settings` tab), or `codex_set_provider` (`"magpie"`, `"custom"`, or `"auto"` to follow CC Switch / `config.toml`).
- **Local relay readiness**: `codex_doctor` and the UI automatically probe loopback relay ports (`127.0.0.1:*` / `localhost:*`) and warn if a local provider (such as Magpie) is offline, while setting `NO_PROXY` for loopback hosts so system proxies don't hijack local relays.
- **Fallback for relays without JSON Schema support**: If your relay rejects `--output-schema` during `codex_review(mode="structured")`, use `mode="uncommitted"` or `codex_dispatch(role="reviewer")`.

---

## FAQ

<details>
<summary><strong>1. How is this different from using Codex CLI directly or standalone wrappers?</strong></summary>

Using Codex CLI directly means manually copy-pasting context and managing diffs by hand. **Codex Conductor** turns **Antigravity into an active orchestrator**: Antigravity keeps architectural control and browser E2E testing while dispatching parallel `--worktree` workers, running hybrid `codex_ask` queries, tracking pre/post **Git Delta** diffs without pre-existing dirty file noise, showing live **Sidebar** + **4-Tab Analytics Console** UIs, performing structured cross-model reviews, and supporting a 1-click Solo/Collaboration toggle.
</details>

<details>
<summary><strong>2. What account or subscription do I need?</strong></summary>

You do **not** need an official OpenAI Codex account. Codex Conductor works with **any** setup supported by your local Codex CLI:
- Official `codex login` (ChatGPT / Codex subscription),
- `OPENAI_API_KEY` or `~/.codex/auth.json`, or
- Third-party API relays and switchers like **Magpie** or **CC Switch** configured as custom `model_provider` entries in `~/.codex/config.toml`.
</details>

<details>
<summary><strong>3. How well does it support Windows?</strong></summary>

Windows is a first-class target (alongside macOS and Linux, all verified on GitHub Actions CI):
- Automatically resolves underlying `codex.exe` through Windows `.cmd` shims and `CODEX_CLI_PATH` in `~/.codex/config.toml` so `child_process.spawn` never fails with `EINVAL`.
- Pipes all prompts via UTF-8 `stdin` (`"-"`) to avoid PowerShell/CMD quoting and length limits.
- Automatically sets loopback `NO_PROXY` (`127.0.0.1,localhost,::1`) so local proxies don't hijack local relays.
- Terminates worker process trees cleanly with `taskkill /T /F`.
</details>

<details>
<summary><strong>4. Does any data leave my machine?</strong></summary>

**Codex Conductor itself runs 100% locally** as a stdio MCP server with zero external cloud telemetry and zero third-party npm dependencies. Task state lives under `~/.gemini/antigravity/plugin_data/codex-conductor` (or `PLUGIN_DATA`), and optional local usage stats live in `PLUGIN_DATA/telemetry.jsonl` (`~/.gemini/antigravity/plugin_data/codex-conductor/telemetry.jsonl` or `~/.gemini/codex-conductor-data/telemetry.jsonl`; can be disabled with `CODEX_TELEMETRY=0` or cleared in one click). Your code/prompts are only sent by your local Codex CLI binary to whichever model provider or relay you configured in `~/.codex/config.toml`.
</details>

---

## Troubleshooting & Local Verification

```bash
npm test
npm run smoke
npm run doctor
```

- **`No Codex authentication detected`**: Configure a custom `model_provider` in `~/.codex/config.toml` (e.g. via CC Switch or Magpie), set `OPENAI_API_KEY` / `~/.codex/auth.json`, or run `codex login`, then re-run `npm run doctor` or `codex_doctor`.
- **Windows `.cmd` shim `EINVAL`**: Codex Conductor automatically resolves the underlying `codex.exe` from `.cmd` shims and `CODEX_CLI_PATH`. You can also set `CODEX_PATH=C:\path\to\codex.exe` explicitly.

---

## Contributing & Project Docs

- [Contributing Guide](./CONTRIBUTING.md) · [Changelog](./CHANGELOG.md) · [v0.5.0 Release Draft](./docs/release-v0.5.0.md) · [60s Demo Script](./docs/demo-script.md) · [MIT License](./LICENSE)
