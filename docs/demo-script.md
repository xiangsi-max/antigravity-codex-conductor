# 60-Second Demo Recording Script (`docs/demo.gif`, `v0.10.1`)

This script outlines a crisp **60-second** walkthrough showcasing the core value proposition of **Antigravity × Codex Conductor `v0.10.1`**:
**Shared Session Brief & Speed Tiers → parallel isolated `--worktree` workers → strict schema-validated review & 1-click rework → Live/Snapshot diff inspection**.

---

## Recording Setup

- **Window Layout**: Antigravity Chat on the left (~60% width), **Codex Conductor** sidecar Console or Sidebar open on the right (~40% width).
- **Resolution & Frame Rate**: `1280×800` crop exported to `1000×625` GIF (keep under ~2 MB for fast GitHub README loading).
- **Theme**: Dark theme primary (optionally flash the Crisp Light Theme on the Overview tab).
- **Pre-condition**: Run `codex_doctor` beforehand to verify Codex CLI, `safetyAudit`, and `safetyPolicy` are green, and clear old finished tasks (`Clear Finished`) so the queue starts clean.

---

## Shot-by-Shot Storyboard (60s)

### Shot 1 (`00:00 – 00:08`) — Turn ON Collaboration Mode, Speed Tier & Shared Brief
- **On-Screen Action**:
  1. Show the **Codex Conductor** console header (`v0.10.1`), toggle **Collaboration ON**, confirm active `Channel` (e.g. `magpie`), `Model`, and select `Speed: Fast (priority)`.
  2. Briefly highlight the **Overview** KPI cards showing separated **Provider Usage** vs. **Cache & Compaction** and the synced **Shared Antigravity × Codex Session Brief**.
- **Voiceover**:
  - **EN**: *"One click activates Antigravity × Codex orchestration with shared workspace briefs, speed tiers, and transparent Quota-Saver metrics."*
  - **ZH**: *"一键点亮协同开关，同步共享工作区简报、速度档位与拆分透明的省额统计。"*

### Shot 2 (`00:08 – 00:22`) — Parallel Isolated `--worktree` Dispatch
- **On-Screen Action**:
  1. Dispatch two concurrent workers in isolated `--worktree` sandboxes while same-repo writers serialize automatically via cross-instance write locks.
  2. Show both cards updating live in **Workers & History** with `worktree`, `priority` / `ultrafast`, and `Reused Session` badges.
- **Voiceover**:
  - **EN**: *"Antigravity dispatches parallel Codex workers in isolated Git worktrees while protecting shared working trees with cross-instance write locks."*
  - **ZH**: *"Antigravity 并行派发多个独立 Git Worktree 沙箱 Worker，同时用跨实例写锁保护共享工作区不冲突。"*

### Shot 3 (`00:22 – 00:38`) — Strict Cross-Model Review & 1-Click Rework Drawer
- **On-Screen Action**:
  1. Select the completed **Cross-Model Reviewer** task showing `Thread Selection`, `Git Delta Verified`, and the schema-validated **Structured Review Findings** table (`request_changes`, `HIGH` / `MEDIUM` findings with exact `file:line` and suggestions).
  2. Click **Rework Findings** to open the pre-filled **Send Acceptance Rework** drawer targeting the original implementer thread.
- **Voiceover**:
  - **EN**: *"Independent cross-model review enforces strict schema and diff coverage gates—then closes the loop in one click via acceptance rework."*
  - **ZH**: *"独立跨模型审查带严格 Schema 与覆盖率门禁，发现问题可一键打开返工抽屉在原线程闭环修复。"*

### Shot 4 (`00:38 – 00:52`) — Completion Diff Snapshot, Speed Tiers & Official Safety
- **On-Screen Action**:
  1. Scroll to **Scoped Git Status & Diff** and toggle between `Current Workspace` (`live`) and `Task Snapshot` (`snapshot`, 32 KiB completion diff).
  2. Briefly flash **Providers & Models** (`Speed Tiers` column + `✓ Default` / `⚡ Fast Ask` + local relay ping) and **Settings & Health** (`OFFICIAL PROTOCOL` measured `safetyAudit` vs. declared `safetyPolicy`).
- **Voiceover**:
  - **EN**: *"Inspect live diffs or saved completion snapshots, switch models and speed tiers in one click, and verify official CLI safety."*
  - **ZH**: *"支持实时与完工快照双 Diff 视图、一键切换模型与速度档位，并可核验官方协议安全边界。"*

### Shot 5 (`00:52 – 01:00`) — Closing Tagline
- **Voiceover**:
  - **EN**: *"Antigravity conducts, Codex executes. Zero runtime dependencies — 163 tests across Windows, macOS, and Linux."*
  - **ZH**: *"Antigravity 总控验收，Codex 沙箱执行。零运行时依赖，三平台 CI 全覆盖。"*
