---
name: codex-orchestration
description: >-
  Orchestrate OpenAI Codex CLI workers from Antigravity using MCP tools
  (`codex_doctor`, `codex_ask`, `codex_dispatch`, `codex_wait`, `codex_resume`,
  `codex_fork`, `codex_status`, `codex_list_models`, `codex_set_model`,
  `codex_sync_context`, `codex_manage_threads`, `codex_open_status`, `codex_open_console`). Use when delegating coding,
  refactoring, debugging, or parallel A/B exploration to Codex, or running
  verify-then-fix loops.
---

# Codex Orchestration Playbook

Use this skill whenever Antigravity delegates implementation, refactoring, or debugging work to OpenAI Codex CLI while keeping architectural ownership and end-to-end verification in Antigravity.

## Preflight
If this is the first Codex call in a session or an invocation fails:
1. Call `codex_doctor` to verify local binary resolution, Git availability, and authentication (`custom` / `magpie` provider, `OPENAI_API_KEY`, or `codex login`), plus whether any local loopback relay port is listening.
2. To switch between providers side-by-side (e.g. Magpie or CC Switch channels) without editing `~/.codex/config.toml`, call `codex_set_provider(provider="<name>")` (or `"auto"` to let Codex CLI use its normal configuration and authentication), or pass `provider` per call.
3. Optionally call `codex_open_status` (compact right-pane `Codex Status` card) for quick worker monitoring, or `codex_open_console` for the full Console with Analytics, Git Delta Diff, Providers, Threads, Health, and DSH setup tabs.

### Mandatory Collaboration Gates
When **Collaboration Mode is ON**, enforce three checkpoints so Antigravity never silently falls back to solo execution:
1. **Delegation Gate**: For multi-file feature work (>= 2 files), new modules, test suites, or complex debugging, plan and invoke `codex_dispatch` (with `worktree: true` when working in parallel) instead of implementing everything single-handedly.
2. **Context Sync Gate**: Call `codex_sync_context` or pass `sessionContext` when goals/constraints change so Codex reuses warm prompt-cached threads with current requirements.
3. **Pre-Commit Review Gate**: Run `codex_review` (structured cross-model review) or `codex_ask` before claiming non-trivial changes done or committing. Pure Q&A and 1-line typo fixes are exempt.

## Choosing `codex_ask` vs `codex_dispatch`
- **Quick single-turn / hybrid sync (`codex_ask`)**: Waits briefly inline via `syncWaitMs` (default `45000ms` / clamped `0..150000ms`). If Codex finishes within `syncWaitMs`, the result is returned directly without an extra `codex_wait` call; if still running, it returns cleanly with `taskId` so you continue via `codex_wait`. Pass `<providerId>/<modelId>` (discovered via `codex_list_models`, e.g. `deepseek/deepseek-reasoner`) to route a read-only second opinion to any enabled external provider.
- **Model & Quota-Saver Control (`codex_list_models`, `codex_set_model`)**: Query merged `codex app-server` + external models via `codex_list_models`, and switch persistent default `model`, `fastModel` (for lightweight `codex_ask`), `reasoningEffort`, and `quotaSaverMode` via `codex_set_model` or the UI Model Selector.
- **Shared Session Sync (`codex_sync_context` + `sessionContext`)**: Update the workspace's shared goal, decisions, and constraints so Codex shares Antigravity's requirements and automatically reuses warm cached threads across turns (`autoShareSession: true`), saving quota while preserving context.
- **Thread Lifecycle (`codex_manage_threads`)**: List/archive persistent `app-server` threads, clear per-project history, or reset the `app-server` child.
- **Long async / multi-file implementation (`codex_dispatch`)**: Immediately returns `taskId` in the background; supports `worktree: true` (isolated parallel branch) or automatic per-Git-root write locks when editing in place, plus `idleTimeoutMs` and `ephemeral`.

## Core Workflows

### 1. Architect + Isolated Worker
Best when Antigravity handles specs, API research, or UI/browser verification while Codex builds backend/module changes:
1. Define clear `files` and `acceptanceCriteria` in `codex_dispatch`:
   - Set `role: "implementer"` (or `"refactorer"`).
   - Set `worktree: true` if Antigravity will edit files or run tests concurrently in the main workspace.
2. While Codex runs asynchronously, Antigravity can prepare test fixtures, read docs, or inspect browser state.
3. Call `codex_wait(taskIds=[taskId], mode="all", timeoutMs=60000)`.
4. Call `codex_status(taskId=taskId, includeDiff=true)` and run real tests/checks in Antigravity before integrating.

### 2. Verify -> Feedback -> Resume Loop
When Antigravity's tests, linter, or browser check catch a failure in Codex's output:
1. Do **not** start from scratch with `codex_dispatch`.
2. Call `codex_resume(taskId=previousTaskId, prompt="<exact failing test/browser logs and expected fix>")`.
3. Codex keeps its warm conversation context (`codexThreadId`) and fixes the issue directly.
4. Repeat `codex_wait` + verification until clean.

### 3. Parallel Fan-Out & Thread Forking
Best for exploring competing approaches or splitting independent modules:
- **Independent modules**: Dispatch multiple `codex_dispatch(..., worktree=true)` calls with disjoint scopes, then call `codex_wait(taskIds=[id1, id2], mode="all")`.
- **A/B exploration from shared context**: Run one analysis/design task, then call `codex_fork(taskId=baseId, worktree=true, prompt="Approach B: ...")` to branch cleanly without mutating the original thread.
- Use `mode: "any"` in `codex_wait` if racing two hypotheses and cancelling the slower one via `codex_cancel`.
