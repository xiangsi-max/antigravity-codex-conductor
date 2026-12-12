# 60-Second Demo Recording Script (`docs/demo.gif`)

This script is designed for a crisp **60-second** demo showcasing the core value proposition of **Antigravity × Codex Conductor**:
**parallel isolated `--worktree` workers → live sidecar console monitoring → cross-model code review**.

---

## Recording Setup

- **Window Layout**: Antigravity Chat on the left (~60% width), **Codex Conductor** sidecar console open on the right (~40% width).
- **Resolution & Frame Rate**: `1280×720` or `1440×900` window crop, `15–20 fps` GIF (e.g. ScreenToGif on Windows, Kap on macOS, or OBS + `ffmpeg` palettegen).
- **Theme**: Dark theme recommended for maximum contrast.
- **Pre-condition**: Run `codex_doctor` beforehand to verify your Codex CLI & relay/auth are green, and clear old finished tasks (`Clear Finished` button) so the task queue starts clean.

---

## Shot-by-Shot Storyboard (60s)

### Shot 1 (`00:00 – 00:08`) — Turn ON Collaboration Mode
- **On-Screen Action**:
  1. Show the **Codex Conductor** side pane with the **Solo Mode (`OFF`)** switch visible at the top.
  2. Click the toggle switch so it turns emerald green (**Collaboration ON**), and confirm the provider dropdown shows your active provider (e.g. `magpie` or `Auto`).
- **Expected Screen State**:
  - Top bar turns green: `Collaboration ON · Defaulting to Antigravity × Codex collaboration`.
- **Subtitle / Voiceover**:
  - **EN**: *"One click turns Antigravity from Solo mode into a dual-agent team with OpenAI Codex."*
  - **ZH**: *"一键点亮协同开关，Antigravity 立刻进入与 OpenAI Codex 的双 Agent 协同模式。"*

### Shot 2 (`00:08 – 00:22`) — Parallel Worker Fan-Out (`--worktree`)
- **On-Screen Action**:
  1. Click into Antigravity Chat and paste this prompt:
     ```text
     Let's run two Codex workers in parallel using separate --worktree sandboxes:
     1) Worker A (implementer): add input validation and unit tests for src/utils.
     2) Worker B (refactorer): extract retry/backoff helper cleanly without changing public APIs.
     Wait for both to finish, then summarize what each changed.
     ```
- **Expected Screen State**:
  - Antigravity calls `codex_dispatch` twice (`worktree: true`) and then `codex_wait(mode="all")`.
  - In the right-hand **Codex Conductor** console, two task cards appear immediately with pulsing blue dots and `worktree` badges.
- **Subtitle / Voiceover**:
  - **EN**: *"Antigravity dispatches two Codex workers concurrently—each isolated in its own Git worktree."*
  - **ZH**: *"Antigravity 一次派发两个 Codex Worker 并行开工，各自运行在独立的 Git Worktree 沙箱中互不干扰。"*

### Shot 3 (`00:22 – 00:38`) — Live Sidecar Console Inspection
- **On-Screen Action**:
  1. Click between Worker A and Worker B in the sidecar task list while they run/finish.
  2. Briefly hover or click one of the **Files Touched** pills to show it opens directly in Antigravity, and point out the captured `Codex Thread ID` and token usage.
- **Expected Screen State**:
  - Live Event Timeline updates (`thread_started` → `command_execution` → `file_change` → `agent_message`).
  - Both cards transition from pulsing blue `running` to green `completed`.
- **Subtitle / Voiceover**:
  - **EN**: *"Watch live commands, file edits, and persistent thread IDs right inside Antigravity's side pane."*
  - **ZH**: *"在侧边控制台实时查看执行命令、改动文件和持久化的 Thread ID，点击文件即可直接跳转审阅。"*

### Shot 4 (`00:38 – 00:52`) — Cross-Model Code Review
- **On-Screen Action**:
  1. Send the follow-up prompt in Antigravity Chat:
     ```text
     Now run an independent cross-model Codex review (`codex_review`) on our uncommitted changes and highlight any risks.
     ```
- **Expected Screen State**:
  - A third task (`Structured Review` / `Review (uncommitted)`) appears in the console and completes.
  - Clicking it shows the structured **Review Findings** table (`verdict`, `riskLevel`, severity badges `high`/`medium`/`low`, file:line, and suggestions) while Antigravity verifies the findings in chat.
- **Subtitle / Voiceover**:
  - **EN**: *"Finish with an independent OpenAI-family cross-model review—Antigravity verifies every finding before merging."*
  - **ZH**: *"最后让 Codex 做一轮独立跨模型代码审查，结构化输出风险等级与行级建议，由 Antigravity 核实后拍板合并。"*

### Shot 5 (`00:52 – 01:00`) — Closing Tagline
- **On-Screen Action**:
  1. Hold 3–4 seconds showing the final clean Antigravity summary + completed review table in the sidecar console.
- **Subtitle / Voiceover**:
  - **EN**: *"Antigravity conducts, Codex works. Zero runtime dependencies — clone and run in 30 seconds."*
  - **ZH**: *"Antigravity 总控验收，Codex 沙箱执行。零外部依赖，一行命令即可安装。"*

---

## After Recording

1. Export the recording to `./docs/demo.gif` (keep under ~8–10 MB for fast GitHub README rendering; speed up waiting sections 2×–3× if needed).
2. In [README.md](../README.md) and [docs/README.zh-CN.md](./README.zh-CN.md), under `## Demo`, uncomment the `docs/demo.gif` image block (and optionally remove the social-preview banner inside the Demo section).
