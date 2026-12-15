# Security Policy

## Supported Versions

Only the latest minor release receives security fixes:

| Version | Supported |
| ------- | --------- |
| `0.10.x` | Yes      |
| `< 0.10` | No       |

## Reporting a Vulnerability

**Do not open a public GitHub issue for security vulnerabilities.**

Please report security issues privately through **GitHub Private Vulnerability Reporting** on this repository (`Security` tab → `Advisories` → `Report a vulnerability`):

https://github.com/xiangsi-max/antigravity-codex-conductor/security/advisories/new

Please include:
- A clear description of the vulnerability and affected component/file path
- Reproduction steps or a minimal proof of concept
- Expected impact and any suggested mitigation

## Response Targets

- **Initial acknowledgement**: within **72 hours**
- **Fix or documented mitigation**: within **14 days** (coordinated disclosure prior to public advisory)

## Scope

### In Scope
- MCP server, stores, process orchestration, and validation (`src/`)
- Bundled MCP App Console and Sidebar UI (`ui/`)
- Antigravity lifecycle hooks (`hooks/`, `hooks.json`)
- Plugin installer and uninstaller (`scripts/install.mjs`)

### Out of Scope
- OpenAI Codex CLI itself (`codex exec`, `codex app-server`, and its OS sandbox behavior)
- Third-party model providers, relays, or local LLM servers configured by the user
- Antigravity host application and its extension sandbox

## Credential & Data Handling Summary

- Conductor reads `~/.codex/config.toml` and probes `~/.codex/auth.json` / `OPENAI_API_KEY` **only** to determine provider names, endpoint types, and whether authentication is configured. Credential values are never returned to MCP clients, never written to logs, and never sent to external services.
- Optional API keys for user-configured external `codex_ask` providers are stored locally in `<dataDir>/providers.json` (`0o600` on POSIX), masked as `sk-***xxxx` in all responses/UI, and transmitted only in `Authorization: Bearer` headers to that provider's own configured `baseUrl`.
- For full asset boundaries, network egress inventory, process execution rules, and known unmitigated risks, see [docs/threat-model.md](./docs/threat-model.md).
