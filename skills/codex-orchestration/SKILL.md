---
name: codex-orchestration
description: >-
  Orchestrate OpenAI Codex CLI workers from Antigravity using MCP tools
  (`codex_doctor`, `codex_ask`, `codex_dispatch`, `codex_wait`, `codex_resume`,
  `codex_fork`, `codex_status`, `codex_list_models`, `codex_set_model`,
  `codex_sync_context`, `codex_manage_threads`, `codex_open_status`, `codex_open_console`). Use when delegating coding,
  refactoring, debugging, or parallel A/B exploration to Codex, or running
  verify-then-fix loops. Include batch scripts, multi-document audits and fixes,
  and explicit deliverable re-checks even outside Git.
---

# Codex Orchestration Playbook

Use this skill whenever Antigravity delegates implementation, refactoring, or debugging work to OpenAI Codex CLI while keeping architectural ownership and end-to-end verification in Antigravity.

## Preflight
If this is the first Codex call in a session or an invocation fails:
1. Call `codex_doctor` to verify local binary resolution, Git availability, and authentication (`custom` / `magpie` provider, `OPENAI_API_KEY`, or `codex login`), plus whether any local loopback relay port is listening.
2. To switch between providers side-by-side (e.g. Magpie or CC Switch channels) without editing `~/.codex/config.toml`, call `codex_set_provider(provider="<name>")` (or `"auto"` to let Codex CLI use its normal configuration and authentication), or pass `provider` per call.
3. Optionally call `codex_open_status` (compact right-pane `Codex Status` card) for quick worker monitoring, or `codex_open_console` for the full Console with Analytics, Git Delta Diff, Providers, Threads, Health, and DSH setup tabs.

### Mandatory Collaboration Gates
When **Collaboration Mode is ON**, apply these gates even without an open project:
- **Planning & Delegation Gate**: Assign focused implementation or tests to `codex_dispatch` (`worktree: true` only for parallel Git edits, otherwise edit serially) and read-only audits to `codex_ask`. This applies to editing >= 2 files, adding modules/features, writing test suites, complex debugging, writing or iterating on >= 2 automation scripts, batch changes to multiple documents/deliverables, and multi-step audits and fixes, including outside Git.
- **Context Sync Gate**: Sync the workspace or task `goal`, `decisions`, and `constraints` via `codex_sync_context` or `sessionContext` so Codex shares requirements and reuses warm threads.
- **Pre-Completion / Verification Gate**: Verify non-trivial code, script, or multi-document changes before finishing, committing, or pushing. Always honor explicit re-checks ("double-check", "re-verify", "再检查一遍", "复查"). Use `codex_review` for tracked text Git diffs and check `reviewCoverage.complete` / `reviewAcceptance.eligible`. Use read-only `codex_ask` with explicit `files` outside Git and for standalone, unchanged, untracked, binary, or truncated deliverables even inside Git.
- **Non-Git / Outside-of-Project Rule**: Never skip collaboration because no project or Git repo is open. Outside Git, pass the trusted target folder as `cwd` with `skipGitRepoCheck: true` to `codex_ask`, `codex_dispatch`, and `codex_resume`. Edit serially and explicitly set `worktree: false` on `codex_dispatch` to override the `refactorer` default of `true`.
- **Fast-Path Exemption & Mandatory Skip Disclosure**: Pure Q&A, single-line typo edits, quick read-only file/status lookups, and routine OS/process checks may skip Codex. For Codex CLI self-repair (login, proxy, 502, timeout, or `~/.codex` issues), use read-only `codex_doctor` if safe and do not `codex_dispatch` until healthy. **Whenever ON and no `codex_*` tool ran this turn, state why in 1 brief line in your reply.** Never silently skip collaboration.

## Choosing `codex_ask` vs `codex_dispatch`
- **Quick single-turn / hybrid sync (`codex_ask`)**: Waits briefly inline via `syncWaitMs` (default `45000ms` / clamped `0..150000ms`). If Codex finishes within `syncWaitMs`, the result is returned directly without an extra `codex_wait` call; if still running, it returns cleanly with `taskId` so you continue via `codex_wait`. Pass `<providerId>/<modelId>` (discovered via `codex_list_models`, e.g. `deepseek/deepseek-reasoner`) to route a read-only second opinion to any enabled external provider.
- **Model & Quota-Saver Control (`codex_list_models`, `codex_set_model`)**: Query merged `codex app-server` + external models via `codex_list_models`, and switch persistent default `model`, `fastModel` (for lightweight `codex_ask`), `reasoningEffort`, and `quotaSaverMode` via `codex_set_model` or the UI Model Selector.
- **Shared Session Sync (`codex_sync_context` + `sessionContext`)**: Update the workspace's shared goal, decisions, and constraints so Codex shares Antigravity's requirements and automatically reuses warm cached threads across turns (`autoShareSession: true`), saving quota while preserving context.
- **Thread Lifecycle (`codex_manage_threads`)**: List/archive persistent `app-server` threads, clear per-project history, or reset the `app-server` child.
- **Long async / multi-file implementation (`codex_dispatch`)**: Immediately returns `taskId` in the background; supports `worktree: true` (isolated parallel Git edits) or automatic per-Git-root write locks when editing in place, plus `idleTimeoutMs` and `ephemeral`.

## Core Workflows

### 1. Architect + Isolated Worker
Best when Antigravity handles specs, API research, or UI/browser verification while Codex builds backend/module changes:
1. Define clear `files` and `acceptanceCriteria` in `codex_dispatch`:
   - Set `role: "implementer"` (or `"refactorer"`).
   - Set `worktree: true` only for parallel Git edits. Outside Git, set `worktree: false` and edit serially.
2. While Codex runs asynchronously, Antigravity can prepare test fixtures, read docs, or inspect browser state.
3. Call `codex_wait(taskIds=[taskId], mode="all", timeoutMs=60000)`.
4. Inspect the Git diff via `codex_status(taskId=taskId, includeDiff=true)` or check standalone files directly. Run relevant tests in Antigravity before integrating.

### 2. Verify -> Feedback -> Resume Loop
When Antigravity's tests, linter, or browser check catch a failure in Codex's output:
1. Do **not** start from scratch with `codex_dispatch`.
2. Call `codex_resume(taskId=previousTaskId, prompt="<exact failing test/browser logs and expected fix>")` (pass `skipGitRepoCheck: true` as well when resuming in a trusted non-Git folder).
3. Codex keeps its warm conversation context (`codexThreadId`) and fixes the issue directly.
4. Repeat `codex_wait` + verification until clean.

### 3. Parallel Fan-Out & Thread Forking
Use these parallel editing workflows only inside a Git repo:
- **Independent modules**: Dispatch multiple `codex_dispatch(..., worktree=true)` calls with disjoint scopes, then call `codex_wait(taskIds=[id1, id2], mode="all")`.
- **A/B exploration from shared context**: Run one analysis/design task, then call `codex_fork(taskId=baseId, worktree=true, prompt="Approach B: ...")` to branch cleanly without mutating the original thread.
- Use `mode: "any"` in `codex_wait` if racing two hypotheses and cancelling the slower one via `codex_cancel`.
