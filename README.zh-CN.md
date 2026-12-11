[English](./README.md) | [简体中文](./README.zh-CN.md)

# Antigravity × Codex Conductor

**让 Google Antigravity 与 OpenAI Codex CLI 深度协同的开源控制面** —— 原生打包为**零运行时依赖**的 Antigravity Plugin、Stdio MCP Server 与实时交互式侧边栏控制台（MCP App）。

它不是让两个 AI 重复干同样的活，而是精准发挥各自优势：
**Antigravity 负责“总控规划 + 文档/浏览器/多模态联调 + 最终验收合并”**，**OpenAI Codex CLI 负责“隔离 Worktree 沙箱执行 + 多轮持久化线程开发/修 Bug + 跨模型独立代码评审”**。

---

## 为什么 Antigravity + Codex 协同更强？

| 维度 | Antigravity（总控 / 架构 / 验收） | OpenAI Codex CLI（沙箱执行 / 独立评审） |
| :--- | :--- | :--- |
| **核心定位** | 拆解架构与需求、查文档/MCP/浏览器端到端联调、审校 Diff 与最终拍板 | 专注模块实现与重构、根因定位、不同模型家族的交叉审查 |
| **运行隔离** | 完整 IDE / 桌面上下文与浏览器自动化能力 | 原生 OS 沙箱（`read-only` / `workspace-write`）+ 独立 Git `--worktree` |
| **上下文连续性** | 多 Agent 对话、Artifact 与验收闭环 | 持久化 `codexThreadId`（支持 `codex exec resume` 与 `codex exec fork`） |
| **去盲区机制** | Gemini 家族架构推理 + 真实浏览器/测试运行验证 | OpenAI 家族“第二意见”+ 严格 `--output-schema` 结构化评审 |

```mermaid
flowchart LR
  U[用户] --> AGY[Antigravity 总控]
  AGY -->|MCP: codex_dispatch / worktree| MCP[Codex Conductor MCP Server]
  MCP -->|UTF-8 stdin + --json| CDX[Codex CLI Worker]
  CDX -->|独立 Git Worktree| WT[隔离工作树 / 沙箱]
  CDX -->|JSONL 事件流 & Thread ID| MCP
  MCP -->|codex_wait / codex_status| AGY
  AGY -->|跑测试发现报错并喂回| R[codex_resume / codex_fork]
  AGY -->|跨模型独立审校| REV[codex_review --output-schema]
  MCP -->|SEP-1865 UI 资源| UI[实时侧边栏控制台]
```

---

## 核心特性

- **零外部运行时依赖**：纯 Node.js（`>= 18`）CommonJS 实现，克隆或安装到 `~/.gemini/config/plugins/codex-conductor` 即可直接运行，**无需 `npm install` 或编译步骤**。
- **异步派单 & 事件驱动 Fan-In**：通过 `codex_dispatch` 并发拉起多个 Codex Worker（支持 `--worktree` 防冲突），用 `codex_wait`（支持 `all` / `any`）事件驱动等待完成，不轮询、不卡死。
- **持久化线程接力（Resume & Fork）**：自动记录每次任务的 `codexThreadId`。Antigravity 跑测试或浏览器检查出问题后，直接调 `codex_resume` 把报错日志喂回原线程让 Codex 热修复；或用 `codex_fork` 分叉探索 A/B 方案。
- **结构化跨模型评审（Cross-Model Review）**：`codex_review` 支持原生 `codex exec review`（`uncommitted` / `base` / `commit`）以及 `structured` 模式（通过 `--output-schema` 强制输出 `verdict`、`riskLevel` 和精确到行号的 `findings[]`）。
- **实时 MCP App 侧边栏控制台（`codex_open_console`）**：直观查看 Worker 队列、Thread ID、实时事件时间线、改动文件（支持一键在 Antigravity 侧边栏打开）、Git Diff 与结构化评审表格。
- **Windows 与跨平台深度加固**：自动穿透 `.cmd` shim 与 `~/.codex/config.toml`（仅读取 `CODEX_CLI_PATH`）定位底层 `codex.exe`，彻底避免 Windows 下直接 spawn `.cmd` 报 `EINVAL`；所有长提示词一律走 UTF-8 `stdin` 管道避免引号/编码截断；取消任务时通过 `taskkill /T /F` 干净清理进程树。

---

## 快速安装

### 环境要求
1. **Node.js `>= 18`**
2. 已安装 **OpenAI Codex CLI**（`codex --version`）并完成认证（`codex login` 或配置 `OPENAI_API_KEY`）
3. **Git**（用于 `--worktree` 隔离和 diff 查看）

### 方式一：一键安装为 Antigravity 原生插件（推荐）
```bash
git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git
cd antigravity-codex-conductor
node scripts/install.mjs
```
脚本会将插件安装到 `~/.gemini/config/plugins/codex-conductor`（Antigravity 自动发现并加载，无需手动修改 `config.json`）。

也可以直接克隆到插件目录：
```bash
git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git ~/.gemini/config/plugins/codex-conductor
```

### 方式二：导出独立 `mcp_config.json`（兼容其他 MCP 客户端）
```bash
node scripts/install.mjs --print-mcp-config
```

---

## MCP 工具与控制台一览

### 模型可调用工具（12 个）
| 工具名 | 作用 |
| :--- | :--- |
| `codex_doctor` | 检查本地 Codex 二进制/shim 解析、子命令能力、Git、鉴权、协作模式与本地中转端口连通状态 |
| `codex_set_collab_mode` | 开启或关闭「双 Agent 协作模式」（持久化保存；关闭时 Antigravity 单兵工作） |
| `codex_set_provider` | 切换持久化的默认 `model_provider`（如 `magpie`、`custom` 或 `auto` 跟随 CC Switch / `config.toml`） |
| `codex_dispatch` | 异步派发 `codex exec` 任务，内置角色预设（`implementer` / `refactorer` / `reviewer` / `debugger` / `second_opinion` / `custom`） |
| `codex_wait` | 事件驱动等待一个或多个 `taskIds`（支持 `all` 或 `any`） |
| `codex_resume` | 续跑已有 Codex 线程（`codex exec resume`），适合“验证 -> 反馈报错 -> 修复”闭环 |
| `codex_fork` | 分叉已有线程（`codex exec fork`），适合 A/B 方案探索 |
| `codex_review` | 跨模型独立代码评审（`structured` 结构化 JSON 或原生 `uncommitted` / `base` / `commit`） |
| `codex_status` | 查询任务详情、Thread ID、实时事件流、交接摘要与 Git Diff |
| `codex_list_tasks` | 查看当前与历史任务队列 |
| `codex_cancel` | 终止正在运行的 Codex Worker 进程树 |
| `codex_open_console` | 打开实时交互式侧边栏 / 全屏控制台 |

### 控制台专用工具（5 个，`visibility: ["app"]`）
- `codex_ui_snapshot`、`codex_ui_cancel_task`、`codex_ui_clear_finished`、`codex_ui_set_provider`、`codex_ui_set_collab_mode`

---

## 协同开关（单兵模式 vs. 双 Agent 默认协作）

- **控制台一键开关 & 对话工具**：在侧边栏控制台顶部开关（或通过 `codex_set_collab_mode`）一键切换 **单兵模式（默认关闭）** 与 **双 Agent 协作（开启）**。
- **原生 `PreInvocation` Hook 自动同步**：插件内置 `hooks.json` + `hooks/collab-mode-hook.js`，开关状态变化后会在下一轮自动通知 Antigravity，开启后默认协同干活、无需每次重复叮嘱。
- **服务端硬拦截保护**：关闭状态下，服务端会直接拦截 `codex_dispatch` / `codex_resume` / `codex_fork` / `codex_review`，确保 Antigravity 完全独立工作。

---

## 在 Antigravity 中的典型用法

- *“先跑一下 `codex_doctor` 检查环境，并打开 Codex Conductor 控制台。”*
- *“让 Codex 用 `refactorer` 角色在独立 `--worktree` 里重构鉴权模块，你同步准备集成测试，完成后验收它的 diff。”*
- *“让 Codex 对当前未提交改动做一次结构化交叉评审（`codex_review`），然后逐条核实再修。”*
- *“测试跑出了这个报错日志，用 `codex_resume` 接着刚才的线程让 Codex 修好。”*

---

## 安全与沙箱机制

- **最小权限原则**：`reviewer`、`debugger`、`second_opinion` 默认采用 `sandbox: "read-only"`（不传 `--approve-for-me`）；只有 `workspace-write` 配合显式 `autoApprove: true` 时才启用自动审批。
- **防并发踩踏**：内置 `rules/AGENTS.md` 与 `codex-orchestration` 技能规范，要求并发开发必须开启 `worktree: true`。
- **零密钥泄露**：`codex_doctor` 绝不读取或输出任何 Token、API Key 或私有请求头，仅检查 `~/.codex/config.toml` 与 `~/.codex/auth.json` 中的结构化就绪状态。

---

## 第三方中转、Magpie 与 CC Switch 共存支持

无需官方 Codex 账号，**Codex Conductor** 支持 **Magpie**、**CC Switch** 与其他自定义中转**同时配置、随时切换**：
- 每个 Codex 子进程都会直接加载 `~/.codex/config.toml` 中的自定义 `model_provider`（如 `base_url`、`experimental_bearer_token`、`http_headers`）以及 `~/.codex/auth.json`。
- **无需改配置文件即可秒切通道**：直接在侧边栏控制台顶部的**通道下拉框**切换，或让 Antigravity 调用 `codex_set_provider`（传入 `"magpie"`、`"custom"` 或 `"auto"` 跟随 `config.toml` / CC Switch）。
- **本地端口在线探测 & 防代理劫持**：`codex_doctor` 与控制台会自动探测本机回环中转端口（如 `127.0.0.1:3425`）是否正在监听并给出提示，同时自动为回环地址配置 `NO_PROXY`，避免系统代理劫持本地中转。
- **中转兼容提示**：若你的中转通道不支持 Responses API 的 `--output-schema`，请将 `codex_review` 切为 `mode: "uncommitted"` 或改用 `codex_dispatch(role="reviewer")`。

---

## 本地测试与排查

```bash
npm test
npm run smoke
```

- **提示未检测到鉴权配置**：通过 CC Switch 配置自定义 `model_provider`、设置 `OPENAI_API_KEY` / `~/.codex/auth.json`，或执行 `codex login` 后再次运行 `codex_doctor`。
- **手动指定 Codex 路径**：可设置环境变量 `CODEX_PATH` 指向具体的 `codex.exe` 或 `codex` 可执行文件。

---

## 开源协议

[MIT](./LICENSE)
