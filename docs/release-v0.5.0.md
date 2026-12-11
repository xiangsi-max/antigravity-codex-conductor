# Release v0.5.0 — Dual-View Control Plane, Git Delta Audit & Hybrid `codex_ask`

**Zero runtime dependencies. Native Antigravity Plugin. Windows, macOS & Linux verified.**

`v0.5.0` upgrades **Antigravity × Codex Conductor** from a single-pane worker runner into a full local control plane matching and surpassing standalone Codex MCP wrappers — while keeping our exclusive native plugin superpowers (**Collaboration Mode Toggle + `PreInvocation` Hook**, parallel `--worktree` fan-out, `codex_fork`, structured `--output-schema` reviews, and first-class **Magpie / CC Switch / custom relay** support).

---

## Highlights

- **Dual-View Animated UI (`codex_open_status` + `codex_open_console`)**:
  - **Minimalist Right-Pane Sidebar (`codex_open_status`)**: Compact live card with a zero-dep 7-state `<canvas>` Particle Orb, Collaboration switch, provider switcher, 1-click Thread ID copy, color-coded live SVG steps, clickable Git Delta files, and review verdict.
  - **4-Tab Frosted Graphite Dashboard (`codex_open_console`)**: `Overview` (KPI cards + 7-day SVG `Runs`/`Tokens` trend + role & project tables), `Workers & Diff`, `Providers & Settings`, and `Health` matrix (Dark + Light themes, EN/中文).
- **Pre/Post Git Delta Audit (`src/git-audit.js`)**: Snapshots repository state and file fingerprints before and after every worker so `filesChanged` and scoped diffs include **only** changes produced by that task — excluding pre-existing dirty files.
- **Concurrency Write Locks vs. Parallel Worktrees**: Concurrent non-worktree `workspace-write` tasks automatically queue behind per-Git-root FIFO locks to avoid stomping each other, while `worktree: true` tasks execute in full parallel.
- **Hybrid `codex_ask` (`syncWaitMs`)**: Ask quick questions or read-only audits that return inline within `syncWaitMs` (default `45s`) or hand back a `taskId` seamlessly if still running.
- **Activity-Based `idleTimeoutMs` & `--ephemeral`**: Idle timeouts reset on every `stdout`/`stderr` event (`CODEX_IDLE_TIMEOUT_MS`), and `--ephemeral` can be toggled per task or globally (`CODEX_EPHEMERAL`).
- **Local Privacy Telemetry & Terminal Diagnostics**: Opt-out local 7-day analytics (`<dataDir>/telemetry.jsonl` under `PLUGIN_DATA`, `CODEX_TELEMETRY=0`, `CODEX_TELEMETRY_CONTENT=0`), `openWorldHint: false` default annotations across all 21 MCP tools, and `npm run doctor` / `node src/server.js --doctor [--json]`.

---

## Install / Upgrade

```bash
# Fresh Antigravity plugin install
git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git ~/.gemini/config/plugins/codex-conductor

# Upgrade an existing install (safe in-place copy even on Windows)
git pull
node scripts/install.mjs
```

---

## Known Limitations

- Antigravity hosts that do not support `ui/message` hide the **Send Summary to Chat** button cleanly; **Copy Thread ID** remains available in all hosts.
- Custom relays without OpenAI Responses `text.format` schema support should use `codex_review(mode="uncommitted")` or `codex_dispatch(role="reviewer")` instead of `mode="structured"`.
- Full-repo live GIF recording (`docs/demo.gif`) is still reserved per [docs/demo-script.md](./demo-script.md); `docs/images/*.png` contains real rendered UI screenshots.
