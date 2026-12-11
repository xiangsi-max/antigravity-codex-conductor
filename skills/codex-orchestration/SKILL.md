---
name: codex-orchestration
description: >-
  Orchestrate OpenAI Codex CLI workers from Antigravity using MCP tools
  (`codex_doctor`, `codex_dispatch`, `codex_wait`, `codex_resume`, `codex_fork`,
  `codex_status`, `codex_open_console`). Use when delegating coding, refactoring,
  debugging, or parallel A/B exploration to Codex, or running verify-then-fix loops.
---

# Codex Orchestration Playbook

Use this skill whenever Antigravity delegates implementation, refactoring, or debugging work to OpenAI Codex CLI while keeping architectural ownership and end-to-end verification in Antigravity.

## Preflight
If this is the first Codex call in a session or an invocation fails:
1. Call `codex_doctor` to verify local binary resolution, Git availability, and authentication (`codex login` or `OPENAI_API_KEY`).
2. Optionally call `codex_open_console` so the user can watch live Codex worker events in Antigravity's side pane.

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
