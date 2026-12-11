# Release Notes Draft: v0.7.0

> Draft release notes for GitHub Release `v0.7.0`. Review before publishing.

## Highlights

- **Shared Session Continuity (`SharedSessionStore` + `codex_sync_context`)**: Antigravity and Codex automatically share workspace goals, architectural decisions, constraints, and compact handoffs, and reuse warm Codex threads (`codex exec resume`) on compatible turns so Codex always stays aligned with user requirements.
- **1-Click Model & Reasoning Switching (`codex_set_model`)**: Select and persist your default Codex model (`gpt-5.3-codex`, `o3`, `deepseek/deepseek-reasoner`, etc.), Fast Ask model, and reasoning effort right inside the Sidebar quick bar, Console Control Deck, or `Providers & Models` Interactive Model Switcher.
- **Quota-Saver Mode (Lower Combined Credit Consumption)**: Enabled by default (`quotaSaverMode: true`). Combines warm thread prompt-cache reuse, automatic Fast Ask model routing, 4 KB compact MCP handoff budgets, and zero-token `app`-only UI polling — tracked live via the **Quota Efficiency** KPI card (`cacheHitRate%`, `estimatedTokensSaved`, `reusedSessionRuns`).
- **Official Protocol & Account Safety Guarantee**: Orchestrates exclusively via official `codex` CLI subcommands (`codex exec`, `codex app-server --stdio`) and user-configured API endpoints — zero web scraping, zero cookie/session hijacking, and zero credential exfiltration, audited in `Settings & Health` and `--doctor --json`.
- **9 Hardened Git Audit & Worktree Edge-Case Fixes (`src/git-audit.js`)**: Unborn initial commits, `-z --no-renames` path quoting, symlink & large-file hashing, UTF-8 multi-byte safe diff truncation (`capUtf8`), canonical worktree root validation, and untracked diff previews.
- **Comfortable v0.7.0 UI + 31 MCP Tools**: Softer obsidian/light palettes, Shared Session Brief editor on Overview, 2-row Control Deck, and 31 MCP tools (18 model-visible + 13 app-only).

## Install / Upgrade

```bash
git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git ~/.gemini/config/plugins/codex-conductor
```

Or update an existing clone and copy cleanly into Antigravity's plugin folder:

```bash
git pull origin main
node scripts/install.mjs
npm test && npm run smoke && npm run doctor
```

## Known Notes & Limitations

- Local custom relays (such as Magpie or CC Switch) continue working seamlessly; external API providers (`DeepSeek`, `OpenRouter`, `Ollama`) remain optional add-ons stored with `0o600` permissions in `<dataDir>/providers.json`.
- Warm thread auto-resume skips `--ephemeral` for resumed turns (since resumed Codex CLI threads must persist); explicit `ephemeral: true` overrides start fresh isolated runs.
