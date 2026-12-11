# Release v0.6.0 — Dual-Engine Control Plane, Multi-Provider Router, Official Quota & Animated Demo

**Zero runtime npm dependencies. Native Antigravity Plugin. Windows, macOS & Linux verified.**

`v0.6.0` completes **Antigravity × Codex Conductor** as a true Dual-Engine orchestrator (`codex app-server --stdio` + isolated `codex exec --worktree`), matching official subscription monitoring features while pushing far ahead with multi-worktree parallelism, structured cross-model reviews, Magpie/CC Switch multi-channel switching, and direct DeepSeek/OpenRouter/Ollama `codex_ask` routing.

---

## Highlights

- **Dual-Engine (`codex app-server --stdio` + `codex exec`)** (`src/app-server-client.js`):
  - Persistent lazy JSON-RPC 2.0 client for `model/list`, official `account/rateLimits/read`, `thread/list`, `thread/archive`, and clean reset.
  - `codex exec` continues powering `--worktree` isolation, `codex_fork`, `--output-schema` structured reviews, and pre/post Git Delta diffs.
- **External OpenAI-Compatible Multi-Provider Router** (`src/external-providers.js`):
  - One-click presets for **DeepSeek**, **OpenRouter**, **Ollama**, and custom relays in the **Providers & Models** tab.
  - Live `GET /models` latency benchmarking (`ms`) + automatic model population + `codex_ask(model="deepseek/deepseek-reasoner")` routing with read-only file snippets.
  - API keys stored with `0o600` permissions in `<dataDir>/providers.json`, masked as `sk-***xxxx`, and never passed into prompts.
- **5-Tab Frosted Graphite Dashboard & Upgraded 7-State Particle Orb**:
  - **Overview**: 28px SVG Ring Micro-Gauges for Official **5-Hour & Weekly Quotas** (`PLUS`/`PRO`/`TEAM`) or live **Relay Latency & Multi-Engine Strip** (e.g., `magpie :3425 2ms`), plus 4 KPI cards and interactive 7-day SVG chart.
  - **Workers & History**: Instant search, status pills (`All`/`Running`/`Completed`/`Failed`), syntax-colored scoped Git Delta diffs (`+`/`-`/`@@`), and structured review findings.
  - **Providers & Models**: Codex `~/.codex/config.toml` channels with live TCP `ms` ping, external provider cards, and merged **Model Matrix**.
  - **Threads**: Inspect, copy, archive `app-server` threads, clear finished project history, and reset `app-server`.
  - **Settings & Health**: Banner, `--ephemeral`, and local privacy toggles + dual-engine capabilities matrix.
- **Live Animated `docs/demo.gif` + 6 High-Res UI Screenshots** embedded across both English & Chinese READMEs.

---

## Install / Upgrade

```bash
# Fresh Antigravity plugin install
git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git ~/.gemini/config/plugins/codex-conductor

# Upgrade an existing install (safe on Windows even while Antigravity is running)
git pull
node scripts/install.mjs
```

---

## Known Limitations

- `account/rateLimits/read` requires an official logged-in Codex account; relay / API-key setups automatically fall back to displaying local relay TCP latency (`ms`) and configured external routes.
- Custom relays without OpenAI Responses `text.format` schema support should use `codex_review(mode="uncommitted")` or `codex_dispatch(role="reviewer")` instead of `mode="structured"`.
