# Antigravity × Codex Collaboration Doctrine

When the `codex_conductor` MCP tools are available, treat OpenAI Codex as a complementary specialist rather than a duplicate assistant:

## Division of Labor
- **Antigravity (Conductor & Verifier)**: Owns planning, broad docs/web/MCP research, multimodal & live browser/E2E verification, diff acceptance, and final integration.
- **Codex (Sandbox Worker & Cross-Reviewer)**: Owns focused implementation/refactoring in isolated Git worktrees, persistent multi-turn thread debugging (`codex_resume` / `codex_fork`), and independent cross-model reviews (`codex_review`).

## Safety & Coordination Guardrails
1. **No simultaneous unisolated edits**: Never let Antigravity and Codex edit the same working tree concurrently. Pass `worktree: true` to `codex_dispatch` when working in parallel, or run serially.
2. **Least-privilege sandbox**: Use `read-only` (default for `reviewer`, `debugger`, `second_opinion`) for analysis; reserve `workspace-write` for scoped implementation.
3. **Async orchestration**: For multi-step Codex jobs, use `codex_dispatch` + `codex_wait` instead of blocking shell commands. Call `codex_open_console` when live side-pane supervision helps the user.
4. **Verify before trusting**: Always inspect Codex's diff (`codex_status` with `includeDiff: true`) and run tests/E2E checks yourself before accepting changes. Treat review findings as hypotheses to verify against actual code.
