[English](./README.md) | [简体中文](./README.zh-CN.md)

# Antigravity × Codex Conductor

[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](./LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/Node-%3E%3D%2018-339933.svg?logo=node.js&logoColor=white)](./package.json)
[![MCP](https://img.shields.io/badge/Protocol-MCP%20%2B%20MCP%20App-6366f1.svg)](./mcp_config.json)
[![GitHub Stars](https://img.shields.io/github/stars/xiangsi-max/antigravity-codex-conductor?style=flat&color=38bdf8)](https://github.com/xiangsi-max/antigravity-codex-conductor/stargazers)
[![CI](https://github.com/xiangsi-max/antigravity-codex-conductor/actions/workflows/ci.yml/badge.svg)](https://github.com/xiangsi-max/antigravity-codex-conductor/actions/workflows/ci.yml)

**Antigravity 总控验收，Codex 沙箱干活（Antigravity conducts, Codex works）。** 零运行时依赖的 Antigravity 原生插件、双视图实时控制台与极简侧边状态栏，通过 MCP 编排 OpenAI Codex CLI 协同开发。  
**一行命令安装**：`git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git ~/.gemini/config/plugins/codex-conductor`  
**查看演示**：[界面预览与 60 秒录制脚本 →](#demo)

---

## Demo

![Antigravity × Codex Conductor 概览](./docs/social-preview.png)

<!-- 录好 GIF 后取消下方注释即可展示：
![Antigravity × Codex Conductor 演示](./docs/demo.gif)
-->

> **演示 GIF 占位说明**：已预留 `./docs/demo.gif` 路径用于展示完整 60 秒协同流程（多 `--worktree` Worker 并行派发 → 侧边栏控制台实时看进度 → 跨模型代码审查出结果）。可按 [docs/demo-script.md](./docs/demo-script.md) 录制后放入 `docs/demo.gif`，再取消上方 GIF 行注释。

---

## 界面预览

| 极简右侧实时状态栏 (`codex_open_status`) | 4 标签页全局分析控制台 (`codex_open_console`) |
| :---: | :---: |
| ![Codex 实时状态侧边栏](./docs/images/sidebar-dark.png) | ![全局分析控制台暗色主题](./docs/images/dashboard-dark.png) |

| 清爽亮色主题（`总览分析` 标签页） | 任务队列、Git Delta 精准Diff与评审（`任务与变更` 标签页） |
| :---: | :---: |
| ![全局分析控制台亮色主题](./docs/images/dashboard-light.png) | ![任务队列与结构化评审结果](./docs/images/dashboard-review.png) |

<details>
<summary><strong>Magpie / CC Switch 多通道切换与本地隐私控制（`通道与设置` 标签页）</strong></summary>

![通道切换与隐私设置页面](./docs/images/dashboard-providers.png)

</details>

---

## 适合谁

- **同时在用 Antigravity 和 Codex CLI 的开发者**：告别两个窗口来回复制粘贴，让 Antigravity 负责规划、检索与端到端验收，Codex 专注在隔离沙箱写代码，或通过 `codex_ask` 快速内联问答。
- **需要多 Agent 并行开发的团队/个人**：一次拉起多个 `--worktree` 隔离的 Codex Worker 并发执行（同仓写操作自动走 FIFO 写锁防踩踏），精准追踪 **Git Delta** 任务级文件改动，一键切换单兵与协同模式。
- **重视代码质量、跨模型评审与用量复盘的工程师**：用 Gemini 家族做架构与联调，同时调用 OpenAI 家族做独立 `codex_review`，并通过本地 7 天统计图表直观复盘 Token 与耗时。

---

## 为什么 Antigravity + Codex 协同更强？

它不是让两个 AI 重复干同样的活，而是精准发挥各自优势：

| 维度 | Antigravity（总控 / 架构 / 验收） | OpenAI Codex CLI（沙箱执行 / 独立评审） |
| :--- | :--- | :--- |
| **核心定位** | 拆解架构与需求、查文档/MCP/浏览器端到端联调、审校 Diff 与最终拍板 | 专注模块实现与重构、根因定位、不同模型家族的交叉审查 |
| **运行隔离** | 完整 IDE / 桌面上下文与浏览器自动化能力 | 原生 OS 沙箱（`read-only` / `workspace-write`）+ 独立 Git `--worktree` + 同仓写锁 |
| **上下文连续性** | 多 Agent 对话、Artifact 与验收闭环 | 持久化 `codexThreadId`（支持 `codex exec resume` 与 `codex exec fork`）+ 可选 `--ephemeral` |
| **去盲区机制** | Gemini 家族架构推理 + 真实浏览器/测试运行验证 | OpenAI 家族“第二意见”+ 严格 `--output-schema` 结构化评审 |

```mermaid
flowchart LR
  U[用户] --> AGY[Antigravity 总控]
  AGY -->|MCP: codex_ask / codex_dispatch| MCP[Codex Conductor MCP Server]
  MCP -->|同仓写锁 或 --worktree 并行| WT[隔离工作树 / 沙箱]
  MCP -->|UTF-8 stdin + --json + 活跃超时| CDX[Codex CLI Worker]
  CDX -->|JSONL 事件流 & Thread ID| MCP
  MCP -->|任务前后 Git Delta & 本地统计| AUD[精准 Diff + 7 天 JSONL 统计]
  AGY -->|跑测试发现报错并喂回| R[codex_resume / codex_fork]
  AGY -->|跨模型独立审校| REV[codex_review --output-schema]
  MCP -->|双 SEP-1865 UI 资源| UI[极简状态侧边栏 + 4 标签分析台]
```

---

## 核心特性（`v0.5.0`）

- **零外部运行时依赖**：纯 Node.js（`>= 18`）CommonJS 实现，克隆或安装到 `~/.gemini/config/plugins/codex-conductor` 即可直接运行，**无需 `npm install` 或编译步骤**。
- **快同步 + 异步平滑降级（`codex_ask` & `codex_dispatch`）**：轻量提问或审计可用 `codex_ask`（默认 `syncWaitMs: 45000`，最高 `150000ms`），超时自动交回 `taskId` 无缝转后台继续用 `codex_wait`；大改动用 `codex_dispatch` 并发派单。
- **任务前后 Git Delta 精准审计 & 同仓写锁**：启动与结束时抓取工作区文件快照与指纹对比，确保 `gitDelta` 和 Diff 严格只包含**本任务实际改动**的文件，绝不混入你手头原本未提交的脏文件；同仓库多个非 worktree `workspace-write` 任务自动按 Git 根目录加 FIFO 写锁串行保护，`worktree: true` 则完全并行。
- **双视图交互界面（`codex_open_status` & `codex_open_console`）**：
  - **极简右侧状态栏（`codex_open_status`）**：7 态 `<canvas>` 粒子状态球（待机 / 排队 / 连接 / 思考 / 改码 / 执行命令 / 完成失败）、协同开关、通道下拉切换、Thread ID 一键复制、彩色 SVG 步骤流、可点击 Git Delta 改动文件与评审结论卡片。
  - **4 标签页 Frosted Graphite 全局控制台（`codex_open_console`）**：支持 `总览分析`（4 个 KPI 卡片、近 7 天 `次数 / Token` 柱状图、按角色与项目统计）、`任务与变更`、`通道与设置` 和 `环境体检`（暗色/亮色主题自适应 + 中英双语切换）。
- **基于活跃度的空闲超时 & 临时会话开关**：`idleTimeoutMs` 每次收到 `stdout`/`stderr` 输出都会重置计时（不会误杀正在稳定重构的长任务）；支持全局或单任务开启 `--ephemeral`。
- **一键协同开关 & MCP Tool Annotations**：默认关闭（Antigravity 单兵模式），开启后由 `hooks.json` + `hooks/collab-mode-hook.js` 与服务端守卫联动放行；全部 21 个 MCP 工具均声明标准 `annotations`（默认 `openWorldHint: false`，可通过 `CODEX_OPEN_WORLD_HINT=1` 开启）。
- **本地隐私统计 & 终端一键体检**：在 `PLUGIN_DATA/telemetry.jsonl`（通常为 `~/.gemini/antigravity/plugin_data/codex-conductor/telemetry.jsonl` 或 `~/.gemini/codex-conductor-data/telemetry.jsonl`）本地记录调用趋势，支持 `CODEX_TELEMETRY=0` 关闭统计或 `CODEX_TELEMETRY_CONTENT=0` / 隐私开关脱敏标题文本；终端运行 `npm run doctor` 或 `node src/server.js --doctor [--json]` 即可随时排障。
- **Windows 与中转生态深度加固**：自动穿透 `.cmd` shim 与 `CODEX_CLI_PATH` 找到原生 `codex.exe`，UTF-8 `stdin` 传参，`taskkill /T /F` 杀进程树，并自动探测 **Magpie**、**CC Switch** 与回环端口在线状态。

---

## 快速安装

### 环境要求
1. **Node.js `>= 18`**
2. 已安装 **OpenAI Codex CLI**（`codex --version`）并完成任一方式的配置/认证：
   - 官方 `codex login`，**或**
   - `OPENAI_API_KEY` / `~/.codex/auth.json`，**或**
   - `~/.codex/config.toml` 中的自定义 `model_provider`（如 **Magpie**、**CC Switch** 等第三方中转，**无需官方 Codex 账户**）
3. **Git**（用于 `--worktree` 隔离和 Git Delta 审计）

### 方式一：一键安装为 Antigravity 原生插件（推荐）
直接克隆到插件目录：
```bash
git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git ~/.gemini/config/plugins/codex-conductor
```

或克隆到任意目录后执行安装脚本（原地覆盖拷贝，Windows 下即使 Antigravity 正在运行也能安全更新）：
```bash
git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git
cd antigravity-codex-conductor
node scripts/install.mjs
```
Antigravity 会自动发现 `~/.gemini/config/plugins/` 下的插件，无需手动修改 `config.json`。

### 方式二：导出独立 `mcp_config.json` 与终端体检
```bash
node scripts/install.mjs --print-mcp-config
node src/server.js --doctor
```
终端体检支持 `--json` 输出，便于脚本集成或排障截图。

---

## MCP 工具与界面一览（共 21 个工具）

### 模型可调用工具（14 个）
| 工具名 | 作用 |
| :--- | :--- |
| `codex_doctor` | 检查本地 Codex 二进制/shim 解析、子命令能力、Git、鉴权、协作模式、设置与本地中转端口连通状态 |
| `codex_set_collab_mode` | 开启或关闭「双 Agent 协作模式」（持久化保存；关闭时 Antigravity 单兵工作） |
| `codex_set_provider` | 切换持久化的默认 `model_provider`（如 `magpie`、`custom` 或 `auto` 跟随 CC Switch / `config.toml`） |
| `codex_ask` | 快同步 + 异步降级轻量问答/审计（`syncWaitMs` 默认 `45000ms`，超时自动返回 `taskId` 转后台） |
| `codex_dispatch` | 异步派发 `codex exec` 任务，内置角色预设（`implementer` / `refactorer` / `reviewer` / `debugger` / `second_opinion` / `custom`），支持 `worktree`、`idleTimeoutMs` 与 `ephemeral` |
| `codex_wait` | 事件驱动等待一个或多个 `taskIds`（支持 `all` 或 `any`） |
| `codex_resume` | 续跑已有 Codex 线程（`codex exec resume`），适合“验证 -> 反馈报错 -> 修复”闭环 |
| `codex_fork` | 分叉已有线程（`codex exec fork`），适合 A/B 方案探索 |
| `codex_review` | 跨模型独立代码评审（`structured` 结构化 JSON 或原生 `uncommitted` / `base` / `commit`） |
| `codex_status` | 查询任务详情、实时 `phase`、Thread ID、`gitDelta`、事件流、交接摘要与作用域 Git Diff |
| `codex_list_tasks` | 查看当前与历史任务队列 |
| `codex_cancel` | 终止正在运行的 Codex Worker 进程树 |
| `codex_open_status` | 打开极简右侧实时 **Codex 状态栏**（`ui://codex-conductor/sidebar.html`） |
| `codex_open_console` | 打开 4 标签页 **Codex Conductor 全局分析控制台**（`ui://codex-conductor/console.html`） |

### 控制台专用工具（7 个，`visibility: ["app"]`）
- `codex_ui_snapshot`、`codex_ui_cancel_task`、`codex_ui_clear_finished`、`codex_ui_set_provider`、`codex_ui_set_collab_mode`、`codex_ui_update_settings`、`codex_ui_clear_telemetry`

---

## 环境变量配置

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `CODEX_PATH` | 自动探测 | 显式指定 `codex` / `codex.exe` / `.cmd` shim 路径 |
| `CODEX_IDLE_TIMEOUT_MS` | `900000` (15 分钟) | 基于活跃度的空闲超时；每次有 `stdout`/`stderr` 输出都会重置计时（`0` 为不超时） |
| `CODEX_EPHEMERAL` | `0` | 设为 `1` / `true` 时默认给 `codex exec` 传入 `--ephemeral` |
| `CODEX_TELEMETRY` | `1` | 设为 `0` / `false` 时关闭 `<dataDir>/telemetry.jsonl` 本地统计 |
| `CODEX_TELEMETRY_CONTENT` | `1` | 设为 `0` / `false` 时从本地统计日志中彻底脱敏任务标题（仅保留元数据） |
| `CODEX_OPEN_WORLD_HINT` | `0` | 设为 `1` / `true` 时在 MCP tool annotations 中声明 `openWorldHint: true`（默认 `false`） |

---

## 协同开关（单兵模式 vs. 双 Agent 默认协作）

- **控制台/侧边栏一键开关 & 对话工具**：在 `codex_open_status` / `codex_open_console` 顶部开关（或通过 `codex_set_collab_mode`）一键切换 **单兵模式（默认关闭）** 与 **双 Agent 协作（开启）**。
- **原生 `PreInvocation` Hook 自动同步**：插件内置 `hooks.json` + `hooks/collab-mode-hook.js`，开关状态变化后会在下一轮自动通知 Antigravity，开启后默认协同干活、无需每次重复叮嘱。
- **服务端硬拦截保护**：关闭状态下，服务端会直接拦截 `codex_ask` / `codex_dispatch` / `codex_resume` / `codex_fork` / `codex_review`，确保 Antigravity 完全独立工作。

---

## 在 Antigravity 中的典型用法

- *“先跑一下 `codex_doctor` 检查环境，并打开 Codex 状态侧边栏。”*
- *“打开协同模式，然后用 `codex_ask` 让 Codex 快速帮我检查下限流模块有没有并发漏洞。”*
- *“让 Codex 用 `refactorer` 角色在独立 `--worktree` 里重构鉴权模块，你同步准备集成测试，完成后检查它的 Git Delta 改动。”*
- *“让 Codex 对当前未提交改动做一次结构化交叉评审（`codex_review`），再打开全局控制台看评审表格和 7 天用量趋势。”*

---

## 安全与沙箱机制

- **最小权限原则**：`reviewer`、`debugger`、`second_opinion` 默认采用 `sandbox: "read-only"`（不传 `--approve-for-me`）；只有 `workspace-write` 配合显式 `autoApprove: true` 时才启用自动审批。
- **防并发踩踏**：同仓库多个非 `worktree` 的 `workspace-write` 任务会自动排队等待 per-Git-root 写锁；开启 `worktree: true` 则享受真正并发执行。
- **零密钥泄露**：`codex_doctor` 与 `telemetry.jsonl` 绝不记录 Token、API Key、私有请求头或提示词原文。

---

## 第三方中转、Magpie 与 CC Switch 共存支持

无需官方 Codex 账号，**Codex Conductor** 支持 **Magpie**、**CC Switch** 与其他自定义中转**同时配置、随时切换**：
- 每个 Codex 子进程都会直接加载 `~/.codex/config.toml` 中的自定义 `model_provider`（如 `base_url`、`experimental_bearer_token`、`http_headers`）以及 `~/.codex/auth.json`。
- **无需改配置文件即可秒切通道**：直接在侧边栏或全局控制台顶部的**通道下拉框**切换，或让 Antigravity 调用 `codex_set_provider`（传入 `"magpie"`、`"custom"` 或 `"auto"` 跟随 `config.toml` / CC Switch）。
- **本地端口在线探测 & 防代理劫持**：`codex_doctor` 与控制台会自动探测本机回环中转端口（如 `127.0.0.1:3425`）是否正在监听并给出提示，同时自动为回环地址配置 `NO_PROXY`，避免系统代理劫持本地中转。
- **中转兼容提示**：若你的中转通道不支持 Responses API 的 `--output-schema`，请将 `codex_review` 切为 `mode: "uncommitted"` 或改用 `codex_dispatch(role="reviewer")`。

---

## 常见问题（FAQ）

<details>
<summary><strong>1. 和直接使用 Codex CLI 或普通 MCP 包装器有什么区别？</strong></summary>

直接用 Codex CLI 时需要自己来回贴上下文并人工核对改动；而普通的简单包装器往往缺乏工作树并行、多线程分叉和细粒度面板。**Codex Conductor** 把 **Antigravity 变成真正的总指挥**：支持 `codex_ask` 同步快问与多 `--worktree` 并发、任务前后 **Git Delta** 精准隔离脏文件、极简实时状态侧边栏 + 4 标签页 7 天统计控制台、结构化跨模型代码审查，以及一键单兵/协作开关。
</details>

<details>
<summary><strong>2. 需要什么账号或订阅？</strong></summary>

**不需要官方 Codex 账号。** 只要你本机的 Codex CLI 能跑通任意一种方式即可：
- 官方 `codex login` 账号，或
- `OPENAI_API_KEY` / `~/.codex/auth.json`，或
- 通过 **Magpie**、**CC Switch** 或其他第三方中转写入 `~/.codex/config.toml` 的自定义 `model_provider`。
</details>

<details>
<summary><strong>3. Windows 支持情况如何？</strong></summary>

对 **Windows 提供一等支持**（与 macOS、Linux 共同在 GitHub Actions CI 上实测通过）：
- 自动穿透 `.cmd` shim 与 `~/.codex/config.toml` 中的 `CODEX_CLI_PATH` 找到原生 `codex.exe`，彻底避免 Node `spawn` 报 `EINVAL`；
- 长提示词全部走 UTF-8 `stdin`（`"-"`），避开 PowerShell/CMD 引号与长度限制；
- 自动为回环地址注入 `NO_PROXY` 防止本地中转被系统代理劫持；
- 取消任务时通过 `taskkill /T /F` 完整清理子进程树。
</details>

<details>
<summary><strong>4. 数据会离开本机吗？</strong></summary>

**Codex Conductor 插件与 MCP Server 100% 运行在你的本机**，没有任何远端遥测、没有中间云服务器、也没有第三方 npm 包；任务状态保存在 `~/.gemini/antigravity/plugin_data/codex-conductor`（或 `PLUGIN_DATA`），本地可选统计保存在 `PLUGIN_DATA/telemetry.jsonl`（即 `~/.gemini/antigravity/plugin_data/codex-conductor/telemetry.jsonl` 或 `~/.gemini/codex-conductor-data/telemetry.jsonl`，可通过 `CODEX_TELEMETRY=0` 关闭或在界面一键清空）。只有当你真正派单执行任务时，本机 Codex CLI 才会将对应代码上下文发送给你在 `~/.codex/config.toml` 中自行配置的模型提供商或中转服务。
</details>

---

## 本地测试与排查

```bash
npm test
npm run smoke
npm run doctor
```

- **提示未检测到鉴权配置**：通过 CC Switch / Magpie 配置自定义 `model_provider`、设置 `OPENAI_API_KEY` / `~/.codex/auth.json`，或执行 `codex login` 后再次运行 `npm run doctor` 或 `codex_doctor`。
- **手动指定 Codex 路径**：可设置环境变量 `CODEX_PATH` 指向具体的 `codex.exe` 或 `codex` 可执行文件。

---

## 贡献与项目文档

- [贡献指南 (CONTRIBUTING)](./CONTRIBUTING.md) · [更新日志 (CHANGELOG)](./CHANGELOG.md) · [v0.5.0 发布草稿](./docs/release-v0.5.0.md) · [60 秒演示脚本](./docs/demo-script.md) · [MIT 开源协议](./LICENSE)
