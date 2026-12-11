# Changelog

All notable changes to **Antigravity × Codex Conductor** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
