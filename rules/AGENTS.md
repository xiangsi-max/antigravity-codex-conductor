# Antigravity × Codex Collaboration Doctrine

Codex Conductor includes a persistent **Collaboration Mode** toggle (`OFF` by default = Antigravity Solo Mode; `ON` = default Antigravity × Codex dual-agent collaboration). Always respect the active mode:
- When **Collaboration Mode is OFF**, work solo as Antigravity and do **not** call `codex_dispatch`, `codex_resume`, `codex_fork`, or `codex_review` unless the user asks to turn Collaboration Mode ON via `codex_set_collab_mode` or the Console toggle.
- When **Collaboration Mode is ON**, default to Antigravity × Codex complementary collaboration:

## Division of Labor
- **Antigravity (Conductor & Verifier)**: Owns planning, broad docs/web/MCP research, multimodal & live browser/E2E verification, diff acceptance, and final integration.
- **Codex (Sandbox Worker & Cross-Reviewer)**: Owns focused implementation/refactoring in isolated Git worktrees, persistent multi-turn thread debugging (`codex_resume` / `codex_fork`), and independent cross-model reviews (`codex_review`).

## Mandatory Collaboration Gates (When Collaboration Mode is ON)
- **Planning & Delegation Gate**: For non-trivial engineering tasks (editing >= 2 files, adding new modules/features, writing test suites, or complex debugging), explicitly assign focused implementation/test/audit subtasks to Codex (`codex_dispatch` / `codex_ask`) instead of doing everything solo.
- **Context Sync Gate**: Sync workspace `goal`, `decisions`, and `constraints` via `codex_sync_context` or `sessionContext` so Codex shares requirements and reuses warm threads.
- **Pre-Completion / Pre-Commit Review Gate**: Before claiming non-trivial code changes complete, committing, or pushing, run `codex_review` (structured cross-model review) or `codex_ask` to verify the diff independently.
- **Fast-Path Exemption**: Pure Q&A, single-line typo edits, and quick read-only lookups may run directly in Antigravity without extra Codex latency.

## Safety & Coordination Guardrails
1. **Shared Session Continuity**: Pass `sessionContext` (goal, decisions, constraints) or call `codex_sync_context` when starting or pivoting work so Codex always shares Antigravity's requirements and reuses warm prompt-cached threads (`autoShareSession: true`).
2. **Quota-Saver Discipline**: Never ask Codex to dump whole files back into Antigravity. Use `codex_ask` (fast read-only Q&A / second opinion, automatically routed to `fastModel` or external providers when configured) and keep handoffs concise (`quotaSaverMode: true`).
3. **No simultaneous unisolated edits**: Never let Antigravity and Codex edit the same working tree concurrently. Pass `worktree: true` to `codex_dispatch` when working in parallel, or run serially.
4. **Least-privilege sandbox**: Use `read-only` (default for `reviewer`, `debugger`, `second_opinion`) for analysis; reserve `workspace-write` for scoped implementation.
5. **Async orchestration**: For multi-step Codex jobs, use `codex_dispatch` + `codex_wait` instead of blocking shell commands. Call `codex_open_status` or `codex_open_console` when live monitoring or 1-click model switching helps the user.
6. **Verify before trusting**: Always inspect Codex's diff (`codex_status` with `includeDiff: true`) and run tests/E2E checks yourself before accepting changes. Treat review findings as hypotheses to verify against actual code.
7. **Official Protocol Guarantee**: Only invoke official local `codex` CLI (`app-server` / `exec`) and user-configured API endpoints; never scrape web cookies, session tokens, or bypass access controls.
