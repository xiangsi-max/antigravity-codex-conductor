# Release Draft: `v0.1.0`

> **Status**: Draft ready for review — verify notes below before publishing on GitHub Releases.

**Tag**: `v0.1.0`  
**Title**: `v0.1.0 — Antigravity × Codex Conductor (Initial Release)`

---

## Highlights

**Antigravity conducts, Codex works.**  
`antigravity-codex-conductor` is a zero-runtime-dependency native Antigravity plugin, Stdio MCP server, and interactive MCP App sidecar console for orchestrating OpenAI Codex CLI workers from Google Antigravity.

### What's New in `v0.1.0`
- **Complementary Dual-Agent Orchestration**:
  - **12 model-visible MCP tools**: `codex_doctor`, `codex_set_collab_mode`, `codex_set_provider`, `codex_dispatch`, `codex_wait`, `codex_resume`, `codex_fork`, `codex_review`, `codex_status`, `codex_list_tasks`, `codex_cancel`, `codex_open_console`.
  - **5 app-only console tools**: `codex_ui_snapshot`, `codex_ui_cancel_task`, `codex_ui_clear_finished`, `codex_ui_set_provider`, `codex_ui_set_collab_mode`.
- **Parallel Worktree Workers & Event-Driven Fan-In**:
  - Dispatch scoped role presets (`implementer`, `refactorer`, `reviewer`, `debugger`, `second_opinion`, `custom`) with `--worktree` isolation and await `all` or `any` via `codex_wait`.
- **Persistent Thread Continuity (`resume` & `fork`)**:
  - Capture `codexThreadId` automatically so Antigravity can feed failing test/browser logs back into warm Codex sessions or fork A/B branches.
- **Independent Cross-Model Code Review**:
  - Run `codex_review` in `structured` mode (`--output-schema` JSON findings) or native `codex exec review` (`uncommitted`, `base`, `commit`).
- **One-Click Collaboration Mode Toggle**:
  - Sidecar console switch + `codex_set_collab_mode` + native Antigravity `PreInvocation` hook (`hooks.json`) + hard server guard so Solo mode (`OFF`) and Collaboration mode (`ON`) stay strictly synchronized.
- **Interactive MCP App Sidecar Console (`aux_pane` & `global`)**:
  - Inspect worker queues, live event timelines, clickable touched files, git diffs, and structured review tables inside Antigravity.
- **First-Class Custom Relay, Magpie, CC Switch & Windows Support**:
  - Zero external npm dependencies (pure Node.js >= 18 CommonJS).
  - Resolves underlying `codex.exe` through Windows `.cmd` shims and `CODEX_CLI_PATH` to prevent `EINVAL`.
  - Detects custom `model_provider` configs and `auth.json` without exposing secrets, probes local loopback ports (`127.0.0.1:*`), sets `NO_PROXY` for loopback hosts, and supports hot-switching providers from the console.

---

## Quick Install

### Antigravity Native Plugin
```bash
git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git
cd antigravity-codex-conductor
node scripts/install.mjs
```
Or clone directly into `~/.gemini/config/plugins/codex-conductor`:
```bash
git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git ~/.gemini/config/plugins/codex-conductor
```

### Standalone MCP Snippet
```bash
node scripts/install.mjs --print-mcp-config
```

---

## Verification & CI

- **Unit & Integration Suite**: 27/27 tests passing (`npm test`)
- **End-to-End Stdio Smoke Test**: passing (`npm run smoke`)
- **Cross-Platform CI Matrix**: verified on `ubuntu-latest`, `macos-latest`, and `windows-latest` across Node.js 20 and 22.

---

## Known Limitations

1. **Third-Party Relay Compatibility with `--output-schema`**: Some custom API relays do not support OpenAI Responses JSON Schema (`--output-schema`) required by `codex_review(mode="structured")`. If rejected by your relay, use `codex_review(mode="uncommitted")` or `codex_dispatch(role="reviewer")` instead.
2. **Local Prerequisites**: Requires **Node.js `>= 18`**, **OpenAI Codex CLI** installed and authenticated (via `codex login`, `OPENAI_API_KEY` / `~/.codex/auth.json`, or custom `model_provider` such as Magpie / CC Switch), and **Git** for `--worktree` isolation and diff inspection.
3. **Hook & Console Live Updates**: Changing the Collaboration Mode switch updates Antigravity on the next turn via `PreInvocation`; if a conversation already has Codex tools mid-flight, finish or cancel active tasks before switching back to Solo mode.
