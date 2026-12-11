[English](./README.md) | [简体中文](./README.zh-CN.md)

# Antigravity × Codex Conductor

[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](./LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/Node-%3E%3D%2018-339933.svg?logo=node.js&logoColor=white)](./package.json)
[![MCP](https://img.shields.io/badge/Protocol-MCP%20%2B%20MCP%20App-6366f1.svg)](./mcp_config.json)
[![GitHub Stars](https://img.shields.io/github/stars/xiangsi-max/antigravity-codex-conductor?style=flat&color=38bdf8)](https://github.com/xiangsi-max/antigravity-codex-conductor/stargazers)
[![CI](https://github.com/xiangsi-max/antigravity-codex-conductor/actions/workflows/ci.yml/badge.svg)](https://github.com/xiangsi-max/antigravity-codex-conductor/actions/workflows/ci.yml)

**Antigravity conducts, Codex works.** Zero-dependency MCP orchestration plugin & live sidecar console connecting Google Antigravity with OpenAI Codex CLI workers.  
**Install in 1 command**: `git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git ~/.gemini/config/plugins/codex-conductor`  
**See it in action**: [Demo & 60s Recording Script →](#demo)

---

## Demo

![Antigravity × Codex Conductor Overview](./docs/social-preview.png)

<!-- Replace with recorded GIF once captured:
![Antigravity × Codex Conductor Demo](./docs/demo.gif)
-->

> **Demo GIF placeholder**: `docs/demo.gif` is reserved for the 60-second walkthrough recording (parallel `--worktree` dispatch → live sidecar console progress → cross-model code review). Follow [docs/demo-script.md](./docs/demo-script.md) to record and drop `docs/demo.gif` in place, then uncomment the GIF line above.

---

## Who Is This For?

- **Developers using both Antigravity and Codex CLI**: Stop copy-pasting prompts between two separate agents — let Antigravity plan, research, and verify while Codex executes in isolated sandboxes.
- **Multi-agent parallel builders**: Dispatch multiple Codex workers concurrently in isolated Git `--worktree`s, track live commands and touched files in the sidecar console, and flip a single switch between Solo and Collaboration modes.
- **Engineers who want cross-model code reviews**: Pair Gemini-family architectural reasoning with OpenAI-family adversarial reviews (`codex_review` & `second_opinion`) to catch blind spots before merging.

---

## Why Antigravity + Codex Together?

Instead of treating Antigravity and Codex as redundant coding assistants, **Codex Conductor** assigns each agent what it does best:

| Capability | Antigravity (Conductor) | OpenAI Codex CLI (Worker / Reviewer) |
| :--- | :--- | :--- |
| **Role** | Planning, broad research, tool/MCP & browser E2E verification, final acceptance | Scoped implementation, heavy refactoring, root-cause debugging, independent review |
| **Workspace** | Full IDE/Desktop context, browser control, MCP ecosystem | OS-level sandbox (`read-only` / `workspace-write`) + isolated Git `--worktree` |
| **Continuity** | Multi-agent conversation & artifact management | Persistent thread IDs (`codex exec resume` & `codex exec fork`) |
| **Blind-Spot Check** | Gemini-family architectural reasoning & live UI testing | OpenAI-family second opinion & strict `--output-schema` JSON code review |

```mermaid
flowchart LR
  U[User] --> AGY[Antigravity Conductor]
  AGY -->|MCP: codex_dispatch / worktree| MCP[Codex Conductor MCP Server]
  MCP -->|stdin UTF-8 + --json| CDX[Codex CLI Workers]
  CDX -->|Isolated Git Worktree| WT[Worktree / Sandbox]
  CDX -->|JSONL Events & Thread ID| MCP
  MCP -->|codex_wait / codex_status| AGY
  AGY -->|Verify & Feed Errors Back| R[codex_resume / codex_fork]
  AGY -->|Cross-Model Audit| REV[codex_review --output-schema]
  MCP -->|SEP-1865 UI Resource| UI[Live Sidecar Console]
```

---

## Key Features

- **Zero Runtime Dependencies**: Pure Node.js (`>= 18`) CommonJS — clone or copy straight into `~/.gemini/config/plugins/codex-conductor` with **no `npm install` or build step**.
- **Async Fan-Out & Event-Driven Fan-In**: Dispatch multiple Codex workers concurrently (each optionally in its own `--worktree`) via `codex_dispatch`, then await with `codex_wait` (`all` or `any`, zero busy polling).
- **Warm Multi-Turn Continuity**: Every worker captures its `codexThreadId` so Antigravity can run tests/browser checks and pass concrete failures back via `codex_resume`, or branch A/B ideas via `codex_fork`.
- **Structured Cross-Model Review**: `codex_review` supports both native `codex exec review` (`uncommitted` / `base` / `commit`) and `structured` mode using `--output-schema` to return typed `verdict`, `riskLevel`, and line-level `findings[]`.
- **Live MCP App Sidecar Console (`codex_open_console`)**: Inspect active workers, thread IDs, real-time event timelines, touched files (clickable to open directly in Antigravity's side pane), git diffs, and review findings tables.
- **One-Click Collaboration Mode Toggle**: Default to Antigravity Solo Mode (`OFF`) or flip to dual-agent Collaboration (`ON`) from the console switch or `codex_set_collab_mode` — backed by a `PreInvocation` hook and server-side guard.
- **Windows-First & Cross-Platform Hardened**: Resolves underlying `codex.exe` through Windows `.cmd` shims and `~/.codex/config.toml` (`CODEX_CLI_PATH`) to avoid `EINVAL` spawn issues, pipes prompts via UTF-8 `stdin`, and kills process trees cleanly via `taskkill /T /F`.

---

## Quick Start

### Prerequisites
1. **Node.js `>= 18`**
2. **OpenAI Codex CLI** installed (`codex --version`) and configured via **any** supported auth method:
   - Official `codex login`, **or**
   - `OPENAI_API_KEY` / `~/.codex/auth.json`, **or**
   - Custom `model_provider` in `~/.codex/config.toml` (such as **Magpie**, **CC Switch**, or other third-party relays — no official Codex account required)
3. **Git** (recommended for `--worktree` isolation and diff inspection)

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

### Option B: Standalone MCP Registration (Antigravity `mcp_config.json` / Other MCP Clients)
```bash
node scripts/install.mjs --print-mcp-config
```
Paste the printed snippet into your `mcp_config.json`.

---

## MCP Tools & Sidecar Reference

### Model-Visible Tools (12)
| Tool | Purpose |
| :--- | :--- |
| `codex_doctor` | Inspect local Codex binary/shim resolution, capabilities, Git, auth, collaboration mode, and local relay port readiness |
| `codex_set_collab_mode` | Turn Antigravity × Codex Collaboration Mode `ON` or `OFF` (persisted; `OFF` = Antigravity Solo Mode) |
| `codex_set_provider` | Switch persistent default `model_provider` (e.g. `magpie`, `custom`, or `auto` for CC Switch / `config.toml`) |
| `codex_dispatch` | Launch an async `codex exec` worker with role preset (`implementer`, `refactorer`, `reviewer`, `debugger`, `second_opinion`, `custom`) |
| `codex_wait` | Event-driven wait on `taskIds` (`mode: "all" \| "any"`) |
| `codex_resume` | Continue a previous worker thread (`codex exec resume`) with new feedback/logs |
| `codex_fork` | Branch an existing thread (`codex exec fork`) for A/B exploration |
| `codex_review` | Run cross-model code review (`structured` JSON Schema or native `uncommitted` / `base` / `commit`) |
| `codex_status` | Get detailed status, thread ID, timeline events, handoff summary, and optional git diff |
| `codex_list_tasks` | List active and historical Conductor tasks |
| `codex_cancel` | Terminate a running Codex worker process tree |
| `codex_open_console` | Open the interactive Sidecar / Full-Page MCP App Console |

### App-Only Console Tools (5)
- `codex_ui_snapshot`, `codex_ui_cancel_task`, `codex_ui_clear_finished`, `codex_ui_set_provider`, `codex_ui_set_collab_mode` (scoped with `visibility: ["app"]`).

---

## Collaboration Mode Toggle (Solo vs. Dual-Agent)

- **One-click Console Switch & MCP Tool**: Toggle between **Solo Mode (Antigravity Only)** (`OFF`, default) and **Collaboration ON (Antigravity × Codex)** from the switch bar in the Sidecar Console or via `codex_set_collab_mode`.
- **Automatic `PreInvocation` Hook Sync**: `hooks.json` + `hooks/collab-mode-hook.js` automatically informs Antigravity whenever the mode changes — no repeated prompt reminders needed.
- **Hard Server Guard**: When `OFF`, `codex_dispatch`, `codex_resume`, `codex_fork`, and `codex_review` are blocked cleanly at the MCP server layer.

---

## Example Prompts in Antigravity

- *"Run `codex_doctor` and open the Codex Conductor console."*
- *"Turn Collaboration Mode ON, then ask Codex (`refactorer` role in a `--worktree`) to extract the auth middleware into a clean module while you prepare E2E tests, then verify and summarize the diff."*
- *"Run a structured cross-model Codex review on our uncommitted changes and verify each high-severity finding against the codebase."*
- *"Test failed with this stack trace — resume the previous Codex thread so it fixes the bug and re-runs tests."*

---

## Security & Sandbox Model

- **Least Privilege by Default**: `reviewer`, `debugger`, and `second_opinion` roles default to `sandbox: "read-only"` (`autoApprove: false`). `--approve-for-me` is only passed when `sandbox === "workspace-write"` and `autoApprove === true`.
- **Conflict Prevention**: Built-in `rules/AGENTS.md` and `codex-orchestration` skill enforce `--worktree` isolation whenever Antigravity and Codex operate concurrently.
- **Zero Secret Leakage**: `codex_doctor` never exposes API keys, bearer tokens, or private headers; it only reads structural readiness flags from `~/.codex/config.toml` and `~/.codex/auth.json`.

---

## Custom Relay, Magpie & CC Switch Support

No official OpenAI Codex account is required — **Codex Conductor** supports **Magpie**, **CC Switch**, and custom API relays side-by-side:
- Every worker process naturally loads `~/.codex/config.toml` (custom `model_provider`, `base_url`, `experimental_bearer_token`, `http_headers`) and `~/.codex/auth.json`.
- **Switch freely without touching `config.toml`**: use the **Provider Switcher dropdown** in the Sidecar Console header or call `codex_set_provider` (`"magpie"`, `"custom"`, or `"auto"` to follow CC Switch / `config.toml`).
- **Local relay readiness**: `codex_doctor` and the Console automatically probe loopback relay ports (`127.0.0.1:*` / `localhost:*`) and warn if a local provider (such as Magpie) is offline, while setting `NO_PROXY` for loopback hosts so system proxies don't hijack local relays.
- **Fallback for relays without JSON Schema support**: If your relay rejects `--output-schema` during `codex_review(mode="structured")`, use `mode="uncommitted"` or `codex_dispatch(role="reviewer")`.

---

## FAQ

<details>
<summary><strong>1. How is this different from using Codex CLI directly?</strong></summary>

Using Codex CLI directly means you manually copy context, manage terminal windows, and verify changes by hand. **Codex Conductor** lets **Antigravity act as the orchestrator**: Antigravity keeps the high-level plan, docs/web/MCP context, and browser E2E testing, while dispatching parallel `--worktree` Codex workers, resuming/forking threads cleanly, showing live progress in an interactive sidecar console, and running structured cross-model reviews — plus a 1-click toggle between Solo and Collaboration modes.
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

**Codex Conductor itself runs 100% locally** as a stdio MCP server with zero telemetry, zero remote servers, and zero third-party npm dependencies. Task state and logs stay on disk under `~/.gemini/antigravity/plugin_data/codex-conductor` (or `PLUGIN_DATA`). Your code/prompts are only sent by your local Codex CLI binary to whichever model provider or relay you configured in `~/.codex/config.toml`.
</details>

---

## Troubleshooting

- **`No Codex authentication detected`**: Configure a custom `model_provider` in `~/.codex/config.toml` (e.g. via CC Switch or Magpie), set `OPENAI_API_KEY` / `~/.codex/auth.json`, or run `codex login`, then re-run `codex_doctor`.
- **Windows `.cmd` shim `EINVAL`**: Codex Conductor automatically resolves the underlying `codex.exe` from `.cmd` shims and `CODEX_CLI_PATH`. You can also set `CODEX_PATH=C:\path\to\codex.exe` explicitly.
- **Verify locally**:
  ```bash
  npm test
  npm run smoke
  ```

---

## Contributing & Project Docs

- [Contributing Guide](./CONTRIBUTING.md) · [Changelog](./CHANGELOG.md) · [v0.1.0 Release Draft](./docs/release-v0.1.0.md) · [60s Demo Script](./docs/demo-script.md) · [MIT License](./LICENSE)
