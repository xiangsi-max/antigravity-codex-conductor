[English](./README.md) | [简体中文](https://github.com/xiangsi-max/antigravity-codex-conductor/blob/main/docs/README.zh-CN.md)

# Antigravity × Codex Conductor

[![GitHub release](https://img.shields.io/github/v/release/xiangsi-max/antigravity-codex-conductor?color=0e9181)](https://github.com/xiangsi-max/antigravity-codex-conductor/releases/latest)
[![CI](https://github.com/xiangsi-max/antigravity-codex-conductor/actions/workflows/ci.yml/badge.svg)](https://github.com/xiangsi-max/antigravity-codex-conductor/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/antigravity-codex-conductor?color=cb3837&logo=npm)](https://www.npmjs.com/package/antigravity-codex-conductor)
[![Official MCP Registry](https://img.shields.io/badge/MCP%20Registry-latest-6366f1.svg)](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.xiangsi-max%2Fantigravity-codex-conductor/versions/latest)
[![Node.js >= 20](https://img.shields.io/badge/Node-%3E%3D%2020-339933.svg?logo=node.js&logoColor=white)](./package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](./LICENSE)
[![GitHub Stars](https://img.shields.io/github/stars/xiangsi-max/antigravity-codex-conductor?style=flat&color=38bdf8)](https://github.com/xiangsi-max/antigravity-codex-conductor/stargazers)

**Delegate a task to OpenAI Codex CLI from Antigravity, review the diff, and send feedback to the same thread.** Inspect the prompt Codex received, verify which files changed, and save a redacted transcript as Markdown or JSON.

Conductor runs locally as an Antigravity plugin and MCP server with no npm runtime dependencies. Standard MCP clients get **19 core tools**. MCP Apps clients get **17 additional UI tools**, for **36 in total**.

[Quick start](#quick-start) · [Interface preview](#interface-preview) · [Tools](#tools) · [Use with DSH](#use-with-dsh) · [Changelog](./CHANGELOG.md)

## Demo

![A one-minute walkthrough of a search ranking fix, from shared brief and prompt inspection to review, rework and transcript export](./docs/demo.gif)

An exact title match lands on page two because the search service limits results before ranking them. Follow the review back to the original worker, check the fix in a saved diff, and export the conversation. This 60-second walkthrough uses the v0.11.1 interface with sample tasks, models and usage data.

## What's new in v0.11.2

- **Stronger Collaboration Mode triggers.** Collaboration gates now explicitly cover batch scripts, multi-document or deliverable audits and fixes, and explicit re-check requests—not just Git code changes—and require a 1-line explanation whenever Collaboration Mode is ON and a turn skips Codex.
- **Outside-Git and deliverable audits.** `rules/AGENTS.md`, both skills, and `codex_ask` now document the non-Git route (`cwd` + `skipGitRepoCheck: true`, with serial `worktree: false` edits on `codex_dispatch`) plus read-only `codex_ask` verification for standalone, unchanged, or untracked deliverables even inside Git.
- **Safer PreInvocation hook.** Subsequent-turn ON heartbeats retain all mandatory gates, and corrupt or unreadable `state.json` files emit a debounced `codex_doctor` warning instead of silently falling back to Solo Mode.

[Release notes](https://github.com/xiangsi-max/antigravity-codex-conductor/releases/tag/v0.11.2) · [Earlier releases](./CHANGELOG.md)

## Quick Start

Install **Node.js 20 or later** (22 or 24 recommended), Git and **Codex CLI**. Check `codex --version` and configure your login or provider.

### Install in Antigravity

Run this in PowerShell or a macOS or Linux terminal.

```bash
git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git "$HOME/.gemini/config/plugins/codex-conductor"
```

In Windows Command Prompt (`cmd.exe`), use `%USERPROFILE%` in place of `$HOME`. If you already have a clone elsewhere, run `node scripts/install.mjs` from its root.

1. Reload Antigravity and open your project. Ask it to run `codex_doctor` and open the Console with `codex_open_console`.
2. **Collaboration is off by default.** Turn it on in the Console or call `codex_set_collab_mode` with `{"enabled": true}`.
3. Start with a read-only request. Try “Use `codex_ask` to find where search results are paginated. List the relevant files and tests without editing them.”

To update a direct clone, run `git -C "$HOME/.gemini/config/plugins/codex-conductor" pull --ff-only` and reload Antigravity. The version check only shows a notification.

<details>
<summary>Standalone MCP clients and terminal diagnostics</summary>

### Run from npm

Check the local environment before configuring a standalone MCP client.

```bash
npx -y antigravity-codex-conductor --doctor
```

Add this entry to your MCP client configuration.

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

### Use a local clone

```bash
node scripts/install.mjs --print-mcp-config
node src/server.js --doctor
```

Run these commands from the cloned repository root. Merge the JSON printed by `--print-mcp-config` into your MCP client's config file.

In a standalone client, call `codex_set_collab_mode` with `{"enabled": true}` before starting workers.

</details>

## Interface Preview

| Inspect prompts and acceptance criteria | Review findings and send feedback |
| :---: | :---: |
| ![Inspect prompts and acceptance criteria](./docs/images/dashboard-invocation.png) | ![Review findings and send feedback](./docs/images/dashboard-review.png) |

<details>
<summary>View both themes, models, session exports, diagnostics and DSH setup</summary>

| Shared goal and quota | Local provider and token trend |
| :---: | :---: |
| ![Shared goal and quota](./docs/images/dashboard-dark.png) | ![Local provider and token trend](./docs/images/dashboard-light.png) |

| Default and Fast Ask models | Threads and session export |
| :---: | :---: |
| ![Default and Fast Ask models](./docs/images/dashboard-providers.png) | ![Threads and session export](./docs/images/dashboard-threads.png) |

| Unlisted model warning and update checks | DeepSeek Harness profiles |
| :---: | :---: |
| ![Unlisted model warning and update checks](./docs/images/dashboard-health.png) | ![DeepSeek Harness profiles](./docs/images/dashboard-dsh.png) |

</details>

<details>
<summary>View the status sidebar, rework diff and Markdown export (<code>codex_open_status</code>)</summary>

<img src="./docs/images/sidebar-dark.png" width="460" alt="Status sidebar with shared goal, invocation summary, changed files and transcript controls">

</details>

## From a brief to a verified change

| Step | What to do |
| --- | --- |
| Share the goal | Edit the workspace brief in **Overview** or call `codex_sync_context` with the goal, decisions and constraints. `briefShared` indicates that Codex received the brief. `reusedSession` and `threadDecision` explain whether an existing thread was resumed. |
| Dispatch | Use `codex_dispatch` with `worktree: true` for an isolated Git checkout. The refactorer preset requests one by default. In-place writers to the same worktree run one at a time, even across instances. Each instance allows four concurrent workers by default. |
| Inspect | In **Workers & History**, select the task and choose **Load Full Invocation Prompt**. Compare the original request, referenced files, acceptance criteria and assembled prompt. |
| Review | Run `codex_review` in the checkout containing the change. Structured mode validates the response against a JSON schema and reports diff coverage. Review the severity, file, line and suggested fix for each finding. |
| Request changes | Select **Rework Findings**, confirm the original implementation task, edit the feedback and choose **Send Rework**. The MCP equivalent is `codex_rework` with `taskId` and `reviewTaskId` or `feedback`. A completed task with a resumable thread is required. |
| Verify | Check the tests and `gitDelta`. The live diff shows the workspace at read time. Enable `saveDiffSnapshots` before dispatch to keep a completion diff of up to 32 KiB. Select `diffSource: "snapshot"` with `includeDiff: true` in `codex_status` to retrieve it. |

**When does a review count as approved?** `reviewAcceptance.eligible` requires a valid result and complete coverage. `reviewAcceptance.approved` additionally requires `verdict: "approve"`. Check `reviewCoverage.status` for `full`, `truncated`, `binary_only`, `partial_binary`, `partial_untracked`, `empty` or `untracked_only`. Investigate missing or truncated changes before accepting a review.

## Dual-Engine Architecture

```mermaid
flowchart LR
  A[Antigravity] -->|MCP stdio| C[Conductor]
  D[DeepSeek Harness] -->|Optional MCP client| C
  C <-->|Models, quotas and threads| S[codex app-server --stdio]
  C -->|Tasks, reviews and rework| E[codex exec]
  C <-->|Shared briefs and history| L[Local data directory]
  C -->|Optional read-only requests| P[External providers]
```

**Quota-Saver** is on by default. It reuses compatible threads by sandbox and provider, routes read-only questions to `fastModel` when configured, and limits compact handoffs to 4,000 characters. The Console reports provider cache usage separately from local estimates of characters saved. Actual savings depend on the provider and task. The UI refreshes through app-only calls without adding snapshots to model context.

**Model selection** follows your Codex CLI configuration in Auto mode. The model catalog determines which reasoning levels and speed tiers are available. Choose a default in the Console or override `reasoningEffort` and `serviceTier` per task. External providers start in Ask-only mode. Enable `allowCodexCli` only for a trusted provider that supports the Responses API.

## Tools

**36 MCP tools** are available to MCP Apps clients. Standard clients such as DSH see the 19 core tools by default. The Console and Sidebar require a host with MCP Apps support.

### Model-Visible Tools (19)
| Tool | Purpose |
| :--- | :--- |
| `codex_doctor` | Inspect Codex binary resolution, dual-engine capabilities, `safetyAudit`, cached version update comparison, Git, auth, relay latency, collaboration mode & settings |
| `codex_set_collab_mode` | Turn Antigravity × Codex Collaboration Mode `ON` or `OFF` (`OFF` = Antigravity Solo Mode) |
| `codex_set_provider` | Switch persistent default Codex `model_provider` (`openai`, a configured profile, or `auto` to use Codex CLI settings) |
| `codex_set_model` | Set and persist default Codex `model`, `fastModel` (used by Quota-Saver `codex_ask`), `reasoningEffort`, and `serviceTier` |
| `codex_sync_context` | Sync shared workspace `goal`, architectural `decisions`, and `constraints` between Antigravity and Codex |
| `codex_list_models` | Discover merged Codex `app-server` models (with `serviceTiers`) + enabled external models (`deepseek/deepseek-reasoner`, etc.) |
| `codex_ask` | Fast read-only consultation / second opinion (`syncWaitMs` default `45s`, supports Quota-Saver `fastModel`, `serviceTier`, and warm session) |
| `codex_dispatch` | Launch an async `codex exec` worker with role preset, optional `--worktree` isolation, `serviceTier`, `idleTimeoutMs`, `ephemeral`, and session sync |
| `codex_wait` | Event-driven wait on `taskIds` (`mode: "all" \| "any"`) |
| `codex_resume` | Continue a warm Codex thread (`codex exec resume`) with new feedback/logs and optional `serviceTier` |
| `codex_fork` | Branch an existing Codex thread (`codex exec fork`) for A/B exploration with optional `serviceTier` |
| `codex_review` | Cross-model code review (`structured` JSON Schema or native `uncommitted` / `base` / `commit`) with optional `serviceTier` |
| `codex_rework` | Reject a completed Codex task and resume its original thread with structured acceptance findings/feedback, persisting `reworkRound` & `reworkHistory` |
| `codex_status` | Get detailed status, live `phase`, thread ID, `serviceTier`, `reworkRound`, `gitDelta`, timeline events, summary, and scoped git diff |
| `codex_list_tasks` | List active and historical Conductor tasks |
| `codex_cancel` | Cancel queued or running work in the instance that started it |
| `codex_manage_threads` | List `app-server` threads + local sessions, `archive` a thread, `clear_project` history, or `reset_app_server` |
| `codex_open_status` | Open minimalist right-pane **Codex Status** sidebar (`ui://codex-conductor/sidebar.html`) |
| `codex_open_console` | Open full 6-tab **Codex Conductor** Dashboard (`ui://codex-conductor/console.html`) |

### App-only UI tools (17)

Clients declaring `io.modelcontextprotocol/ui` receive the full list (77,853 bytes). Other clients receive the core list (45,797 bytes). Run `npm run measure:tools` to check the current build. `CODEX_CONDUCTOR_EXPOSE_ALL_TOOLS=1` lists all tools for inspectors. Saving transcripts still requires an MCP Apps client.

- `codex_ui_snapshot`, `codex_ui_cancel_task`, `codex_ui_clear_finished`, `codex_ui_set_provider`, `codex_ui_set_collab_mode`, `codex_ui_set_model`, `codex_ui_rework`, `codex_ui_session`, `codex_ui_update_settings`, `codex_ui_check_updates`, `codex_ui_clear_telemetry`, `codex_ui_quota`, `codex_ui_models`, `codex_ui_providers`, `codex_ui_threads`, `codex_ui_dsh_setup`, `codex_ui_export_transcript`

## Internal Invocation Inspector & Transcript Export

Search **Workers & History** by tool or keyword. Select **Load Full Invocation Prompt** to compare the original request with the assembled prompt. Save a task as Markdown or JSON, or use **Copy MD** and **Save MD** in the Sidebar. **Threads** exports a workspace session as Markdown. Task details also support exporting the thread and its rework history.

- **Scope.** Export up to 50 tasks at a time. **Include events** is on by default and shared between tabs. If a save exceeds 16 MiB, select **Retry without events**.
- **Invocation records.** `state.json` holds the source tool, up to 12 file references and a redacted summary of up to 300 characters. Details live in `<dataDir>/tasks/<taskId>/invocation.json`. Older tasks and failed captures fall back to the summary.
- **Saved files.** The app-only `codex_ui_export_transcript` supports `inspect`, `export` and `save`. The first two responses are capped at 512 KiB. Saves go to `<dataDir>/exports/` and survive task cleanup. Check the contents before sharing because automatic redaction can miss secrets in free text.

## Configuration & Environment Variables

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `CODEX_PATH` | Auto-resolved | Explicit path to `codex` / `codex.exe` / `.cmd` shim |
| `CODEX_IDLE_TIMEOUT_MS` | `300000` (5 min) | Activity-based idle timeout per worker; resets on every output chunk (`0` disables) |
| `CODEX_EPHEMERAL` | `0` | Set `1` to pass `--ephemeral` to `codex exec` by default |
| `CODEX_TELEMETRY` | `1` | Set `0` to disable writing `<dataDir>/telemetry.jsonl` (`PLUGIN_DATA/telemetry.jsonl`) |
| `CODEX_TELEMETRY_CONTENT` | `1` | Set `0` to scrub task titles from local telemetry records |
| `CODEX_OPEN_WORLD_HINT` | `1` | Networked tools (13 tools) declare `openWorldHint: true` by default; set `0`, `false`, or `no` to force `false` across all tools for strict sandbox clients |
| `CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK` | `0` | Set `1`, `true`, `yes`, or `on` to disable all update checks. In Settings & Health, choose an interval of 1–168 hours (default 6) or 0 for manual checks only. |
| `CODEX_CONDUCTOR_EXPOSE_ALL_TOOLS` | `0` | Set `1` (or `true`/`yes`) to list all 36 tools even to clients without the MCP Apps UI extension (for registries/inspectors such as Glama). By default non-UI clients get the 19 core tools |
| `CODEX_CONDUCTOR_SAVE_DELAY_MS` | `400` | Fixed coalescing window (ms) for non-terminal `state.json` writes; terminal transitions always flush immediately. Set `0` to write synchronously on every `putTask` |
| `CODEX_CONDUCTOR_LOG_MAX_BYTES` | `2097152` (2 MB) | Maximum byte size per task log (`events.jsonl` / `stderr.log`) before rotating to `.1` |
| `CODEX_CONDUCTOR_SAVE_DIFF_SNAPSHOTS` | `0` | Opt-in (`1`/`true`/`yes`/`on`) to capture a 32 KiB completion diff snapshot (`tasks/<taskId>/diff-snapshot.json`) before releasing the task write lock; overrides `settings.saveDiffSnapshots` |

---

## Sharing a data directory

Instances started with the same `--data-dir=<path>` pick up saved tasks, settings, session briefs and providers on the next read. Running tasks may take up to the configured save interval (400 ms by default) to appear. The Console and Sidebar keep your selected live or saved diff across refreshes.

- **Wait and cancel.** After a task appears, `codex_wait` can follow it from another instance. It watches the shared directory and checks again at timeout if file notifications are unavailable. Use the instance that started the task to cancel it.
- **Resolve an edit conflict.** The Console keeps your brief draft if saving fails. Copy your edits, close the editor, refresh and reopen the latest brief before merging your changes. For a settings conflict, refresh and retry the affected setting.
- **Recover unreadable data.** Check `codex_doctor` or **Settings & Health** for warnings about `state.json`, `sessions.json` or `providers.json`. Writes to an unreadable file are blocked. Stop the instances, back up the affected file and repair it or restore a known good copy. Move it aside only if you want to start that file from scratch.

## FAQ

**Why does Doctor report a working login while a saved model fails?**

After Codex returns its model list, the Console and MCP Doctor flag saved models missing from the current Codex login's catalog. Check the selected provider first. **Clear unlisted models** removes only the flagged overrides and preserves reasoning effort and speed. With no Fast Ask override, quick questions use the default model. Registered external models are checked separately.

**Why did an edit fail even though Codex finished its turn?**

If all patch attempts failed and Git confirms there were no changes, Conductor marks the task as failed. Check the final message for a rejected approval or a patch mismatch. Successful retries and edits made through other tools still count.

**What account or subscription do I need?**

You can use any of these supported paths.

- Official `codex login` with an OpenAI/ChatGPT Codex account. This supports the official five-hour and weekly quota readout through `codex app-server`.
- `OPENAI_API_KEY` or `~/.codex/auth.json` with a direct OpenAI API key.
- A third-party relay or custom `model_provider` in `~/.codex/config.toml`, such as Magpie, CC Switch, or another OpenAI-compatible relay. These do not require an official Codex account. Official quota gauges require official authentication. If a relay does not support `--output-schema`, use `codex_review(mode="uncommitted")` or `codex_dispatch(role="reviewer")`. Optional external OpenAI-compatible endpoints such as DeepSeek, OpenRouter, and Ollama can also be configured in the UI for `codex_ask`.

The Console shows Auto as the provider Codex CLI actually resolves, for example `Auto → openai` when no custom `model_provider` is configured. If an older `config.toml` still selects a custom relay, choose **OpenAI (official)** in the Console or Sidebar to override it for Conductor launches without editing that file.

**How well is Windows supported?**

Windows is a first-class CI-tested target alongside `ubuntu-latest` and `macos-latest`, across Node 20, 22, and 24. Built-in handling resolves Codex across `PATH`, npm `.cmd` shims, and WindowsApps Store installs, unwraps `.exe` targets when possible to avoid shell fallback, and recognizes `~/.codex/.sandbox-bin/codex.exe`. It cancels process trees with `taskkill /PID ... /T /F`, normalizes project paths case-insensitively on `win32`, adds automatic loopback `NO_PROXY` entries for local relays, rotates `.1` logs cleanly on Windows, and supports safe in-place plugin upgrades and guarded `--uninstall` checks with `node scripts/install.mjs`. Codex worker execution inside Windows sandboxes remains subject to Codex CLI's own OS sandbox rules.

**Does my data leave my machine? How are API keys stored?**

Conductor stores tasks, settings, briefs and exports locally. The [Antigravity plugin](./mcp_config.json) uses the host's `PLUGIN_DATA` directory. A standalone server defaults to `~/.gemini/codex-conductor-data` unless you pass `--data-dir`. Set `CODEX_TELEMETRY=0` to disable local usage records. `codex_doctor` reports measured diagnostics in `safetyAudit` and declared policies in `safetyPolicy`.

Codex CLI and your chosen providers receive the content needed to handle requests. External provider keys are stored locally in `providers.json`. When you enable an external CLI channel, worker subprocesses may inherit its key. Conductor also probes local relay ports, checks GitHub Releases according to your settings and may contact npm to install a missing client when you choose DSH auto-setup. See the [threat model](./docs/threat-model.md).

## Use with DSH

On Windows, Conductor checks `DSH_CLI_PATH` and `PATH` first. When neither provides a CLI, it checks the registered DeepSeek Harness desktop installation for its bundled `dsh.cmd`. An invalid explicit override is reported so you can correct it.

This project is primarily designed for Antigravity, including its native Console, Sidebar, collaboration switch, and MCP App UI. DSH can also use the same Codex Conductor package through the official `@deepseek-ai/dsh-mcp-client`. DSH starts its own local MCP server process, sharing the Codex CLI installation and login under the same operating-system user.

In **Use with DSH**, select the profiles to configure and choose **Auto-Configure Selected**. Conductor prefers the local plugin and also supports `npx`. It installs the matching MCP client, backs up and updates the managed block in `cordis.patch.yml`, and verifies non-desktop profiles with `dsh --dump-config`. Restart the selected profiles. Removing the integration removes only the managed block.

<details>
<summary>Manual setup, data directory and environment variables</summary>

Check `dsh --version`. Replace the profile and version in this example with your local values.

```bash
dsh --version
dsh plugin --profile <profile> add @deepseek-ai/dsh-mcp-client@0.2.2-rc.5
```

Replace `0.2.2-rc.5` when your DSH runtime reports another version. That exact pairing is verified on Windows. An unpinned install resolves the npm `latest` tag, which may not match the installed DSH runtime.

Add this entry to that profile's `cordis.patch.yml`. Without `DSH_HOME`, profiles live under `~/.dsh/profiles/<profile>`. With `DSH_HOME` set, use `$DSH_HOME/profiles/<profile>`:

```yaml
- insert:
    - id: mcp-codex-conductor
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: codex_conductor
        transport: stdio
        command: npx
        args: [-y, antigravity-codex-conductor]
        cwd: .
        toolCallTimeoutMs: 600000
        startupTimeoutMs: 120000
```

The `cwd: .` setting uses the directory DSH was started from. Start DSH from the project workspace, or replace `.` with the absolute workspace path. This also sets the MCP server's default working directory for Codex tools.

After restarting the DSH profile, tools use the `mcp__codex_conductor__` prefix. Call `mcp__codex_conductor__codex_set_collab_mode` with `enabled: true` once before using worker tools. Settings, collaboration mode, and task history are shared when both instances use the same data directory. The Console's DSH setup tab reads the current Conductor data directory and inserts it into the copied configuration automatically, quoting Windows paths and spaces as one YAML argument. If you configure DSH manually, add the actual Antigravity data path, for example `args: [-y, antigravity-codex-conductor, "--data-dir=C:/Users/name/App Data/codex-conductor-data"]`, and keep the whole `--data-dir=...` value as one argument. If you omit the argument, DSH uses the default `~/.gemini/codex-conductor-data` directory.

DSH scrubs credential-like environment variables before spawning MCP servers, including `OPENAI_API_KEY` and custom provider `env_key` names. File-based Codex CLI login (`~/.codex/auth.json` and `~/.codex/config.toml`) remains shared between clients. If your Codex setup depends on an environment variable, forward only that variable explicitly in the MCP entry:

```yaml
        env:
          OPENAI_API_KEY: !!js process.env.OPENAI_API_KEY
```

For a custom provider, replace `OPENAI_API_KEY` with its configured `env_key` name. The `startupTimeoutMs: 120000` field is supported by the verified `0.2.2-rc.5` client. Remove that field if you pair the profile with an older client whose schema rejects it.

Codex CLI treats a custom provider's `env_key` as authoritative. If that variable is missing, Doctor reports the provider as unconfigured even when a global ChatGPT login exists, because Codex execution itself will reject the request.

On Windows, keep `npx` on `PATH`. If DSH cannot resolve it, set `command` to the absolute path of `npx.cmd` instead.

When testing from a checkout of this repository, launch DSH from your target project or configure `node` with the absolute path to this checkout's `src/server.js`. In the plugin repository root, npm can resolve the checkout's own package name instead of fetching the published CLI.

DSH receives the core MCP tools. The Antigravity Console and Sidebar remain Antigravity-specific. Use Antigravity to access the visual dashboard, quota panels, model settings, and DSH setup guide.

The DSH MCP client follows DSH's Cordis YAML integration documented in the [official DSH MCP client guide](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/README.md).

</details>

## Verification & Project Docs

```bash
npm run check:version
npm run measure:tools
npm test
npm run smoke
npm run doctor
npm run bench
```

- [Security Policy](./SECURITY.md) · [Threat Model](./docs/threat-model.md) · [Contributing Guide](./CONTRIBUTING.md) · [Changelog](./CHANGELOG.md) · [60s Demo Script](./docs/demo-script.md) · [MIT License](./LICENSE)

[![Glama MCP Server](https://glama.ai/mcp/servers/xiangsi-max/antigravity-codex-conductor/badges/score.svg)](https://glama.ai/mcp/servers/xiangsi-max/antigravity-codex-conductor)
[![M8ven Score](https://m8ven.ai/badge/mcp/xiangsi-max-antigravity-codex-conductor-8dyczx)](https://m8ven.ai/mcp/xiangsi-max-antigravity-codex-conductor-8dyczx?s=readme)
