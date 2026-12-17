---
name: codex-cross-review
description: >-
  Run independent cross-model code reviews and architectural second opinions using
  OpenAI Codex (`codex_review` and `codex_dispatch` with role=`second_opinion`).
  Use after implementing non-trivial changes, before commits/PRs, or when validating
  an architectural design from a second model family. Use read-only codex_ask
  for non-Git audits and explicit re-checks of standalone, unchanged, or untracked deliverables.
---

# Codex Cross-Model Review Playbook

Pair Antigravity's design & runtime verification with Codex's independent model perspective to catch blind spots early.

## Workflow 1: Structured Diff Review (Recommended Default)
Structured `codex_review` covers only tracked text Git diffs up to its patch budget. Always inspect `reviewCoverage.complete` and `reviewAcceptance.eligible` before treating a structured review as sufficient; for standalone, unchanged, untracked, binary, or truncated deliverables even inside Git, use read-only `codex_ask` with explicit `files` as in Workflow 4 (omitting `skipGitRepoCheck` inside Git).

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

## Workflow 4: Non-Git Deliverable & Document Audit (Outside a Project)
For document suites, scripts, or standalone folders outside Git, use read-only `codex_ask` with explicit `files` for independent audits and re-checks.
1. Outside Git, pass the trusted target folder as `cwd` and `skipGitRepoCheck: true` to `codex_ask`, `codex_dispatch`, and `codex_resume`. List paths relative to `cwd` and specify what to verify.
2. Call `codex_ask(cwd="<dir>", role="reviewer", skipGitRepoCheck=true, files=["brief.md", "report.md", "build.ps1"], prompt="Check the report and build script against the brief. Cite each mismatch by file and section or line. Do not edit.")`.
3. **Coverage check for large or binary deliverables**: Every direct external `provider/model` route in `codex_ask` (whether via `fastModel`, `preferredModel`, or explicit `model`, even when `allowCodexCli` is enabled) reads at most 12 text paths within a shared 64 KiB snippet budget. For >12 files, oversized texts, or binary documents (`.docx`/`.xlsx`/`.pptx`/`.pdf`), pass `model="auto"` or a native Codex CLI model ID (one that does not resolve to an enabled external provider) to force CLI-backed read-only inspection in `cwd`, or split/extract text into independently verified batches before claiming full coverage.
4. If still running, use `codex_wait`. Verify findings against the files.
5. For fixes outside Git, edit serially and set `worktree: false` explicitly on `codex_dispatch` to override the `refactorer` default of `true`. Use `worktree: true` only for parallel Git edits. Re-check fixes before reporting completion.

## Triage Rules (Crucial)
- **Never apply review suggestions blindly.** Read the cited file/lines in Antigravity first to confirm each finding is real and not a false positive.
- If a fix is needed and Codex originally authored the change, feed the confirmed findings back via `codex_resume` (passing `skipGitRepoCheck: true` when outside Git) or fix directly in Antigravity and re-run tests.
