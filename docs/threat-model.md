# Threat Model — Antigravity × Codex Conductor (`v0.10.4`)

This document records the concrete security boundaries of `antigravity-codex-conductor` verified directly against the `v0.10.4` source tree.

---

## 1. Assets

| Asset | Location | Sensitivity |
| :--- | :--- | :--- |
| User source repositories & Git worktrees | Task `cwd` / `--worktree` paths | High (source code & uncommitted edits) |
| Codex CLI config & auth files | `~/.codex/config.toml`, `~/.codex/auth.json`, `OPENAI_API_KEY` | High (provider endpoints & credentials) |
| Optional external provider API keys | `<dataDir>/providers.json` | High (user-entered Bearer keys) |
| Local Conductor data directory | `~/.gemini/codex-conductor-data` (or `--data-dir`) | Medium (task history, summaries, telemetry, update cache) |

---

## 2. Write Boundaries

1. **Conductor Data Directory (`src/store.js`, `src/telemetry.js`, `src/shared-session.js`, `src/external-providers.js`, `src/update-checker.js`, `src/file-lock.js`)**:
   - Default root: `~/.gemini/codex-conductor-data` (overridable via `--data-dir=<path>`).
   - Files written by this Node process:
     - `state.json` (compact JSON via atomic temp file + `renameSync` with Windows `EPERM`/`EBUSY`/`EACCES` `copyFileSync` fallback, guaranteed temp-file cleanup on write/rename failures, cross-process `state.json.lock` re-read + field/task merge + deletion tombstones, and fast-path `state.rev` generation nonce).
     - `state.json.lock`, `state.rev`, `sessions.json.lock`, `providers.json.lock`, and `telemetry.jsonl.lock` (atomic `wx` lockfiles recording `lockId`, `pid`, `hostname`, timestamps; stale recovery only when same-host PID is confirmed dead; live holder locks are never stolen).
     - `tasks/<taskId>/events.jsonl`, `events.jsonl.1`, `stderr.log`, `stderr.log.1` (size-bounded rotating logs, default 2 MB via `_appendRotating`).
     - `tasks/<taskId>/last-message.txt`, `output-schema.json`, `review-schema.json` (per-task artifacts).
     - `tasks/<taskId>/diff-snapshot.json` (**opt-in only**, disabled by default; enabled via `saveDiffSnapshots: true` or `CODEX_CONDUCTOR_SAVE_DIFF_SNAPSHOTS=1`; capped at 32 KiB, stored outside `state.json` and never written to `telemetry.jsonl`, automatically deleted when finished tasks are cleared or pruned).
     - `telemetry.jsonl` (local usage stats protected by `telemetry.jsonl.lock` with thresholded atomic pruning via `atomicWriteFileSync`; disable via `CODEX_TELEMETRY=0`, scrub titles via `CODEX_TELEMETRY_CONTENT=0`).
     - `sessions.json` (shared workspace briefs, per-lane warm thread bindings, and deletion tombstones, protected by `sessions.json.lock`).
     - `providers.json` (protected by `providers.json.lock` and atomic writes; written with `0o600` on POSIX; inherits user-profile ACLs on Windows).
     - `update-check.json` (cached GitHub Releases check metadata; TTL follows configurable `updateCheckIntervalHours`, default 6 hours).
2. **Cross-Instance Workspace Write Locks (`src/file-lock.js`, `src/task-manager.js`)**:
   - In-place writable tasks (`worktree: false`, non-`read-only`) acquire a per-worktree lockfile before spawning `codex exec`: `<git-dir>/codex-conductor.write.lock` for Git worktrees (so separate linked worktrees run in parallel while two Conductor instances targeting the same worktree serialize even with different `--data-dir` paths), or `<os.tmpdir()>/codex-conductor-locks/<sha256>.write.lock` outside Git repositories. Lockfiles carry `lockId` + PID heartbeat and are released only after confirmed child exit and finalization.
3. **PreInvocation Hook Scratch State (`hooks/collab-mode-hook.js:85-115`)**:
   - When Antigravity passes `artifactDirectoryPath` and `conversationId`, the hook writes a small debounce marker map (`<artifactDirectoryPath>/scratch/.codex_collab_hook_state.json`, capped at 50 conversations) recording only the non-secret collaboration mode signature (enabled flag, preferred provider/model/fastModel names, quotaSaver/autoShareSession flags). Write failures are non-fatal.
4. **Task Working Directories (`cwd` / `--worktree`)**:
   - The Conductor Node process does **not** directly modify user repository source files (beyond the per-worktree lockfile inside `.git/`). Workspace source edits are performed exclusively by spawned `codex exec` child processes under the requested sandbox (`read-only`, `workspace-write`, or `danger-full-access`) and optional `--worktree` isolation.
5. **Plugin Install / Uninstall Target (`scripts/install.mjs:12-26, 77-177`)**:
   - `npm run install:plugin` (`node scripts/install.mjs`) defaults to `~/.gemini/config/plugins/codex-conductor` (overridable via `--target`).
   - Copies only: `package.json`, `plugin.json`, `mcp_config.json`, `hooks.json`, `LICENSE`, `README.md`, `docs/README.zh-CN.md`, `assets/`, `hooks/`, `rules/`, `skills/`, `src/`, and `ui/`.
   - `--uninstall` validates both CLI args (`parseArgs`, `scripts/install.mjs:151-173`, rejects missing/empty/flag-like `--target`) and target directory (`validateUninstallTarget`, `scripts/install.mjs:77-149`): refuses filesystem roots, user home directory, repository root, **any ancestor directory containing them** (using canonical `realpathSync` component-aware comparison; fails closed on canonicalization errors), missing `<target>/plugin.json`, or mismatched `plugin.json` `name !== "codex-conductor"`, exiting non-zero without removing files.
6. **Optional Explicit DSH Auto-Configuration (`src/dsh-setup.js`, app-only `codex_ui_dsh_setup`)**:
   - Triggered from the Antigravity Console's **Use with DSH** tab (`visibility: ["app"]`; `tools/call` also gates execution on the MCP Apps UI capability `io.modelcontextprotocol/ui` as protocol-level protection against standard non-UI clients such as DSH, though MCP stdio does not cryptographically authenticate host identity).
   - Validates profile names (`/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/`, blocking `..`, slashes, and leading `-`) and forwarded environment variable identifiers (`/^[A-Za-z_][A-Za-z0-9_]{0,127}$/`, max 10 keys).
   - Refuses symlinks (`lstatSync` + canonical root containment inside `$DSH_HOME/profiles` or `~/.dsh/profiles`) and refuses to overwrite or duplicate hand-written `mcp-codex-conductor` entries or malformed marker blocks.
   - Edits only `<dshHome>/profiles/<profile>/cordis.patch.yml` inside a delimited managed comment block (`# >>> codex-conductor-managed-dsh-mcp ... >>>` / `# <<< ... <<<`) using an exclusive `.lock` file (`withFileLockSync`), sibling backup (`cordis.patch.yml.bak-codex-conductor`), and `atomicWriteFileSync`.
   - On `install`, may run `dsh plugin --profile <profile> add @deepseek-ai/dsh-mcp-client@<dsh-version>` (when missing or mismatched) and `dsh --profile <profile> --dump-config` (skipped for the Electron-managed `desktop` profile); on Windows `.cmd`/`.bat` shims, rejects `cmd.exe` metacharacters before invoking `ComSpec /d /s /c`. `uninstall` removes only the managed block without uninstalling `@deepseek-ai/dsh-mcp-client`.

---

## 3. Read Boundaries & Credential Handling

- Read-Only File Context (`src/task-manager.js`). `codex_ask` resolves referenced paths and rejects normal symlink escapes before reading. This is a path-level check and does not eliminate a race with a same-user local process that replaces path components between validation and open. Workspace file paths and contents are JSON-encoded and labeled as untrusted reference data before inclusion in the prompt.

- **`~/.codex/config.toml` (`src/codex-resolver.js:55-67, 97-185`)**:
  - Reads `CODEX_CLI_PATH`, top-level `model_provider` / `openai_base_url`, and `[model_providers.<name>]` structural metadata (`base_url`, `experimental_bearer_token`, `env_key`, and presence of `http_headers` / `env_http_headers` tables).
  - Secret/header values are converted into booleans (`hasBearerToken`, `hasAuthHeaders`) and **never** returned to MCP clients, logged, or transmitted externally.
- **`~/.codex/auth.json` & `OPENAI_API_KEY` (`src/codex-resolver.js:193-218, 577-717`)**:
  - Inspected solely for non-empty presence (`configured: boolean`); token and key strings are never extracted into responses or logs.
- **External Provider Keys (`src/external-providers.js`, `src/task-manager.js`, `src/process-control.js`)**:
  - Stored locally in `<dataDir>/providers.json` (`0o600` on POSIX), masked as `sk-***xxxx` in all tool/UI responses (`maskApiKey`), and sent only in `Authorization: Bearer` headers to that provider's own configured `baseUrl`. Provider HTTP error snippets, fetch errors, and echoed chat outputs are redacted (`redactProviderSecrets`) before being returned or persisted into `providers.json` (`lastError`), `state.json`, or `events.jsonl`.
  - **Origin binding & redirect blocking**: Updating an existing provider's `baseUrl` to a different origin without explicitly supplying a new `apiKey` clears the stored `apiKey`, preventing old-origin credentials from being forwarded to a different host. Both `pingProvider` and `chatCompletion` enforce `redirect: "manual"` via `_fetchSameOriginOnly`, following only `301`/`302`/`303`/`307`/`308` same-origin redirects and blocking any cross-origin redirect before credentials or `POST` prompt bodies can be replayed to an unsaved origin.
  - **Opt-in Codex CLI Execution (`allowCodexCli`, default `false`)**: When a user explicitly enables `allowCodexCli: true` on an external provider, Conductor injects a collision-free dynamic Responses-API provider (`-c model_provider="cc_ext_<slug>_<hash6>"` + `-c model_providers.<id>.*`) into spawned `codex exec` workers without modifying `~/.codex/config.toml`. The provider's API key is passed via the worker environment variable `CODEX_CONDUCTOR_PROVIDER_API_KEY`, never as a command-line argument or in Conductor-managed task state, telemetry, or logs. The Codex CLI process and any commands it launches may inherit this variable while the worker runs, so only enable this route for workspaces and commands you trust. The variable is explicitly deleted (case-insensitively on Windows via `stripEnvKey`) from `codex app-server`, keyless, and standard Codex CLI spawns. Warm-thread lanes are scoped by a non-reversible routing fingerprint (`ext:<providerId>@<sha256_16(baseUrl + NUL + apiKey)>`) so endpoint or credential changes never replay prior conversations onto a different host/account. Network requests from `codex exec` use Codex CLI's own HTTP client against the configured `baseUrl`.
  - Note: `pingProvider` (`codex_ui_providers` `action="ping"`) can probe any saved provider record (including `enabled: false`) so users can verify connectivity before enabling routing.
- **App-Server Diagnostic Stderr (`src/app-server-client.js:21-25, 157-325`)**:
  - Captured via UTF-8 `StringDecoder`, incrementally redacted (`Bearer ...` → `Bearer [REDACTED]`, `sk-...` → `sk-[REDACTED]`) **before** storage in the 8 KB ring buffer (preserving raw trailing token/cross-newline `Bearer` state across chunks and discarding continuations of oversized in-progress secrets); after ring eviction, leading partial lines are trimmed when another line follows while oversized (>8 KB) single records retain their redacted UTF-8-safe suffix.

---

## 4. Network Egress Inventory

Every outbound network call in `src/` (cross-checked against `grep -n "fetch(\|https\?://" src/` and `net.createConnection`):

| # | Destination | Trigger | Source Location | Opt-out / Control |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `GET https://api.github.com/repos/xiangsi-max/antigravity-codex-conductor/releases/latest` (and same-origin `HEAD https://github.com/xiangsi-max/antigravity-codex-conductor/releases/latest` with `redirect: "manual"` fallback on API rate-limit `403`/`429`) | Non-blocking startup / configurable periodic background refresh (`updateCheckIntervalHours`, 0–168h, default 6h) / `--doctor` / explicit app-only manual check (`codex_ui_check_updates`); `User-Agent: antigravity-codex-conductor/<version>`, 4s timeout, zero user/workspace payload | `src/update-checker.js:8-24, 248-475` | Set `updateCheckIntervalHours` to `0` to disable automatic background checks, or set `CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK` to `1`, `true`, `yes`, or `on` to disable all update checks |
| 2 | `GET <baseUrl>/models` and `POST <baseUrl>/chat/completions` on user-configured external providers | Only when user explicitly pings a saved provider (`codex_ui_providers` `ping`, allowed even while `enabled: false`) or routes `codex_ask` to an enabled `<providerId>/<modelId>`. Built-in preset URLs (`https://api.deepseek.com/v1`, `https://openrouter.ai/api/v1`, `http://127.0.0.1:11434/v1`, `https://api.openai.com/v1`) are inert until explicitly saved by the user. Cross-origin redirects (`301`/`302`/`303`/`307`/`308`) are blocked (`redirect: "manual"`) | `src/external-providers.js:10-39, 92-109, 262-392, 452-502` | Only targets saved provider origins |
| 3 | Local loopback TCP connect (`127.0.0.1` / `localhost` / `::1`) | Doctor & `ping_local` readiness/latency probe for local relays declared in `config.toml`; raw TCP connect/destroy with zero HTTP payload or credentials | `src/codex-resolver.js:20-47`, `src/external-providers.js:62-90` | Loopback only |
| 4 | OpenAI / user-configured `model_provider` endpoints via spawned Codex CLI | Outbound traffic initiated by `codex exec` and `codex app-server --stdio` child processes | External to Conductor (Codex CLI binary) | Controlled by user's `~/.codex/config.toml` and Collaboration Mode toggle |
| 5 | npm registry via `dsh plugin --profile <profile> add @deepseek-ai/dsh-mcp-client@<ver>` | Only when the user explicitly clicks **Auto-Configure** in Console's **Use with DSH** tab (`codex_ui_dsh_setup`, `action="install"`) and the target profile lacks the matching client package | `src/dsh-setup.js` (invokes user's local `dsh` CLI) | Explicit user button click only; `skipPluginInstall: true` skips network install |

---

## 5. Process Execution & Injection Controls

- **MCP Client Compatibility**: Antigravity and DSH start independent local stdio server processes from the same package. Antigravity declares the MCP Apps UI extension and receives all 35 tools plus the Console and Sidebar resources. DSH connects as a standard MCP client and receives the 19 model-visible core tools by default. Both instances share settings and task state only when configured with the same data directory. DSH's Cordis configuration, one-click auto-setup (`codex_ui_dsh_setup`), and server-qualified tool names (`mcp__codex_conductor__*`) are documented in the bilingual READMEs and Antigravity Console's DSH setup tab.

- **Binary Resolution (`src/codex-resolver.js`)**: Resolves only the local Codex CLI executable (checking `CODEX_PATH` override, `config.toml` `CODEX_CLI_PATH`, `PATH`, npm shims, and WindowsApps). On Windows, `.cmd` shims are unwrapped to their underlying `codex.exe` whenever possible so `needsShellFallback` stays `false`.
- **Direct Execution by Default (`src/process-control.js`, `src/task-manager.js`, `src/app-server-client.js`)**: Child processes are spawned directly without a shell (`shell: false`; on POSIX, workers spawn in their own detached process group so cancellation and shutdown terminate descendant subtrees via `-pid` `SIGTERM` → `SIGKILL`; when Windows `.cmd`/`.bat` shims use `cmd.exe /d /s /c`, `app-server-client` avoids double-wrapping `shell: true`). Prompts are streamed over `stdin` (`-`), never placed on `argv` (covered by >100 KB UTF-8 regression test).
- **Shell Fallback Guards (`src/validate.js`, `src/app-server-client.js`, `src/task-manager.js`, `src/store.js`)**: Provider names are validated against `/^[A-Za-z0-9_.-]+$/` (`assertProviderName`) and CLI model IDs against `/^[A-Za-z0-9][A-Za-z0-9_./:-]{0,199}$/` (`assertSafeModelId`, blocking leading `-` flag injection) before spawning or persisting. Whenever `binary.needsShellFallback` is true, `assertSafeShellFallbackArgs` strictly allowlists `-c` assignments (`model_provider`, `service_tier`, `model_reasoning_effort`, and opt-in dynamic `model_providers.cc_ext_<id>.{name,base_url,env_key,wire_api,requires_openai_auth}` with shell-safe URLs/constants only, rejecting query/fragment/unquoted/unknown keys and trailing `-c`) and rejects `cmd.exe` metacharacters (`&`, `|`, `<`, `>`, `^`, `%`, `!`, `;`, `` ` ``, `"`, `\r`, `\n`) across all other dynamic worker/app-server arguments (permitting ordinary paths with spaces). Doctor visibly reports `Shell fallback: ACTIVE (binary=..., reason=...)` and `safetyAudit.shellFallback: true`.
- **Schema Validation & Argument Projection (`src/validate.js`, `src/tool-definitions.js`, `src/tool-handlers.js`, `src/server.js`)**: Tool arguments are validated against declared `inputSchema` types, required fields, enums, and numeric bounds, and projected onto `schema.properties` (`projectToolArguments`) so undeclared keys are ignored without reaching handlers.
- **No Silent Stdio Failures (`src/server.js`)**: Unexpected `handleMessage` and stdio dispatch exceptions are logged to `stderr` and return JSON-RPC `-32603` errors for requests carrying an `id`; unknown pre-init methods (e.g. `server/discover`) return `-32601`. On `stdin` EOF, the server drains accepted in-flight handlers (bounded by each tool's own timeout), closes server state (`server.close()`), awaits queued `stdout` write callbacks (or broken-stream `error`/`close`), and then exits.

---

## 6. Meaning of "Official CLI Only"

- Conductor executes exclusively documented `codex exec` and `codex app-server --stdio` subcommands and flags.
- It never reads browser cookies, scrapes web UIs, hijacks OAuth sessions, or performs UI automation.
- Since `v0.9.0`, `codex_doctor` and `--doctor` strictly separate **measured diagnostics** (`safetyAudit`: `officialCliOnly`, `binaryProvenance`, `provenanceVerified`, `shellFallback`) from **declared policy commitments** (`safetyPolicy`: `noCookieOrSessionAccess`, `noCredentialExfiltration`, `localOnlyStorage`). The deprecated legacy policy aliases in `safetyAudit` have been removed; canonical policy flags live exclusively under `safetyPolicy`.

---

## 7. Known Unmitigated Risks (`v0.10.4`)

1. **Cross-host / network-filesystem lock limits**: Local multi-instance coordination (`src/file-lock.js`, `src/store.js`, `src/shared-session.js`, `src/external-providers.js`, `src/telemetry.js`, `src/task-manager.js`) uses atomic `wx` lockfiles, same-host PID liveness verification, and lock-protected re-read/merge with deletion tombstones. Stale lock recovery and mutual exclusion assume processes run on the same host against a local filesystem and are not guaranteed across remote NFS/SMB mounts shared by multiple hosts.
2. **Unverified OS binary signature**: `binaryProvenance` distinguishes `discovered-unverified` vs `custom-override` (with `overridePathKind` diagnostic classification), but OS code-signing / publisher signatures on the resolved `codex` binary are not cryptographically verified (`provenanceVerified: false`).
3. **Release signing**: The npm publish workflow uses OIDC Trusted Publishing with `npm publish --provenance` to attach npm provenance attestations. Git tags are not cryptographically signed, and a separate Sigstore signature is not attached to the npm tarball.
4. **Coalesced persistence window (≤400 ms)**: Non-terminal streaming updates within the active coalescing window could be lost on an uncatchable `SIGKILL` or sudden power loss. Terminal commits (`commitTask`), settings changes, and clean `stdin` close / `SIGINT` / `SIGTERM` / `exit` hooks flush synchronously. Users requiring strict per-event durability can set `CODEX_CONDUCTOR_SAVE_DELAY_MS=0`.
5. **Windows file permissions**: On Windows, `<dataDir>/providers.json` relies on standard user-profile NTFS ACLs rather than POSIX `0o600` mode bits.
6. **Standalone `--doctor` scope**: CLI `--doctor` inspects local files in a fresh process (`store.scope="standalone"`, `appServer.scope="standalone"`); live in-memory persistence errors and running `app-server` stderr tails are reported via the active MCP server's `codex_doctor` tool.
