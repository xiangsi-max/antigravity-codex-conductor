---
name: codex-cross-review
description: >-
  Run independent cross-model code reviews and architectural second opinions using
  OpenAI Codex (`codex_review` and `codex_dispatch` with role=`second_opinion`).
  Use after implementing non-trivial changes, before commits/PRs, or when validating
  an architectural design from a second model family.
---

# Codex Cross-Model Review Playbook

Pair Antigravity's design & runtime verification with Codex's independent model perspective to catch blind spots early.

## Workflow 1: Structured Diff Review (Recommended Default)
1. Call `codex_review(cwd="<repo>", mode="structured")` (optionally passing `baseBranch`, `commitSha`, and `prompt` for specific focus areas like concurrency, auth, or error handling).
2. Await completion with `codex_wait(taskIds=[taskId], mode="all")`.
3. Inspect `structuredContent.tasks[0].reviewResult`:
   - `verdict`: `"approve" | "request_changes" | "comment"`
   - `riskLevel`: `"low" | "medium" | "high" | "critical"`
   - `findings[]`: each item cites `severity`, `file`, `line`, `title`, `detail`, and `suggestion`.

> **Third-Party Relay Note**: If you are using a third-party API relay (such as CC Switch custom providers) that does not support `--output-schema`, fall back to `codex_review(mode="uncommitted")` or `codex_dispatch(role="reviewer")`.

## Workflow 2: Native Codex CLI Review
When you want Codex CLI's native `codex exec review` flow (let Codex inspect repo files beyond the diff):
- `codex_review(cwd="<repo>", mode="uncommitted")`
- `codex_review(cwd="<repo>", mode="base", baseBranch="main")`
- `codex_review(cwd="<repo>", mode="commit", commitSha="<sha>")`

## Workflow 3: Pre-Implementation Second Opinion
Before writing major code, challenge your own plan:
1. Call `codex_dispatch(cwd="<repo>", role="second_opinion", prompt="<design & trade-offs to stress-test>")`.
2. Wait with `codex_wait` and weigh Codex's counter-arguments against your architecture.

## Triage Rules (Crucial)
- **Never apply review suggestions blindly.** Read the cited file/lines in Antigravity first to confirm each finding is real and not a false positive.
- If a fix is needed and Codex originally authored the change, feed the confirmed findings back via `codex_resume` or fix directly in Antigravity and re-run tests.
