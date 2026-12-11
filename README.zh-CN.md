[English](./README.md) | [简体中文](./README.zh-CN.md)

# Antigravity × Codex Conductor

[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](./LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/Node-%3E%3D%2018-339933.svg?logo=node.js&logoColor=white)](./package.json)
[![MCP](https://img.shields.io/badge/Protocol-MCP%20%2B%20MCP%20App-6366f1.svg)](./mcp_config.json)
[![Dual Engine](https://img.shields.io/badge/Engine-app--server%20%2B%20exec-0ea5e9.svg)](#双引擎架构)
[![Official CLI Safe](https://img.shields.io/badge/安全合规-官方协议零封号风险-10b981.svg)](#官方协议支持与零封号保障)
[![GitHub Stars](https://img.shields.io/github/stars/xiangsi-max/antigravity-codex-conductor?style=flat&color=38bdf8)](https://github.com/xiangsi-max/antigravity-codex-conductor/stargazers)
[![CI](https://github.com/xiangsi-max/antigravity-codex-conductor/actions/workflows/ci.yml/badge.svg)](https://github.com/xiangsi-max/antigravity-codex-conductor/actions/workflows/ci.yml)

**Antigravity 总控验收，Codex 沙箱干活（Antigravity conducts, Codex works）—— 支持双方会话需求自动共享、插件内一键切换模型与省额缓存复用。** 零运行时依赖的 Antigravity 原生插件、双引擎 MCP 编排器（`codex app-server --stdio` + `codex exec`）、多模型源路由器（Magpie / CC Switch / DeepSeek / OpenRouter / Ollama）、官方额度监控以及全新 `v0.7.0` 舒适双端控制台。  
**一行命令安装**：`git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git ~/.gemini/config/plugins/codex-conductor`  
**查看演示**：[实时动态演示与界面预览 →](#demo)

---

## Demo

![Antigravity × Codex Conductor 实时演示](./docs/demo.gif)

---

## 界面预览

| 极简右侧实时状态栏（`codex_open_status` · 模型快切 & 共享目标） | 全局控制台（`总览分析` · 省额效率与共享会话简报） |
| :---: | :---: |
| ![Codex 实时状态侧边栏](./docs/images/sidebar-dark.png) | ![全局分析控制台暗色主题](./docs/images/dashboard-dark.png) |

| 清爽亮色主题（`总览分析` · 本地通道、当前模型与共享上下文） | 任务历史、热线程复用与交叉评审（`任务与历史`） |
| :---: | :---: |
| ![全局分析控制台亮色主题](./docs/images/dashboard-light.png) | ![任务队列与结构化评审结果](./docs/images/dashboard-review.png) |

| 一键模型切换矩阵与通道测速（`模型与通道`） | 共享工作区上下文与持久化线程管控（`线程与会话`） |
| :---: | :---: |
| ![模型源与通道页面](./docs/images/dashboard-providers.png) | ![线程管控页面](./docs/images/dashboard-threads.png) |

---

## `v0.7.0` 核心升级亮点

### 共享会话连续性 & 插件内一键模型切换
- **需求与共识自动共享（`SharedSessionStore` + `codex_sync_context`）**：Antigravity 自动同步工作区目标、已达成架构决策与约束，在调起 Codex 时自动注入 `[Shared Antigravity × Codex Session Context]`，也可在总览页「共享会话简报」卡片内直接编辑，确保 Codex 始终清楚最新要求。
- **热线程自动接力（`reusedSession`）**：同工作区且兼容的续跑任务自动复用已有 `codexThreadId`（`codex exec resume`），避免每次重新冷启动读全仓。
- **插件内直选模型与推理深度（`codex_set_model`）**：无需改配置文件，直接在侧边栏顶部、全局控制台双层操控栏或「模型与通道」交互矩阵（`✓ 当前默认` / `⚡ 设为快问`）一键切换默认模型、快问模型与推理深度。

### 为什么双引擎协作反而更省额度？（省额模式 Quota-Saver）
默认开启 `quotaSaverMode: true`，从机制上降低 Antigravity 与 Codex 的综合额度消耗：
1. **热线程 Prompt Cache 复用**：复用工作区线程让相同前缀触发缓存命中，总览页「省额与缓存效率」KPI 卡片实时统计缓存命中率与估算节省 Token。
2. **分层模型路由（`fastModel`）**：轻量只读检查（`codex_ask`）自动路由至更省的快问模型（如 DeepSeek 或 mini 系列），把高配模型额度留给重构与代码审查。
3. **4 KB 精简交接摘要（`COMPACT_HANDOFF_CHARS = 4000`）**：自动压缩回传 Antigravity 对话上下文的交接长度，降低主控上下文膨胀。
4. **0 Token 控制台刷新**：所有侧边栏与控制台轮询均走 `visibility: ["app"]` 专用通道（`codex_ui_*`），不消耗任何大模型 Token。

### 官方协议支持与零封号保障
- **100% 官方协议**：仅调用官方 Codex CLI 子命令（`codex exec`、`codex app-server --stdio`）及用户显式配置的 API 地址。
- **绝不抓包或劫持登录态**：不读取浏览器 Cookie，不逆向私有接口，不存在官方封号风险。
- **零密钥外泄与本地闭环**：外部 API Key 仅以 `0o600` 权限存在本地 `providers.json` 并脱敏展示；「设置与合规体检」顶部自带绿色合规核验面板。

---

## 能力对比：为什么选择 Codex Conductor `v0.7.0`？

| 维度 | **Codex Conductor `v0.7.0`** | 直接使用 Codex CLI | 普通单 Worker MCP 包装器 |
| :--- | :--- | :--- | :--- |
| **Antigravity 原生插件** | 内置 `plugin.json`、`hooks.json` 与 Skills，零配置自动发现 | 无 | 需手动改 `mcp_config.json` 并复制规则 |
| **Antigravity × Codex 会话共享** | 按工作区持久化目标/决策/约束简报 + 自动热线程接力 | 各自隔离上下文 | 单次提示词无状态 |
| **插件内一键切换模型** | 侧边栏 + 控制台双端下拉直选 + `✓ 当前默认` / `⚡ 快问` + `codex_set_model` | 需改 config 或传参 | 普遍不支持界面切换 |
| **省额协同机制** | 热缓存复用 + 快问分层路由 + 4 KB 交接压缩 + 实时省额效率 KPI | 需手工控制 | 每次全量重复发上下文 |
| **官方协议安全核验** | 严格官方 CLI 驱动 + 界面与 `--doctor` 显式审计状态 | 官方 CLI | 实现参差不齐 |
| **双引擎混合驱动** | 常驻 `codex app-server --stdio`（查额度/模型/线程）**+** 隔离 `codex exec` 执行 | 纯命令行调用 | 仅 `app-server` 或仅 `exec` |
| **`--worktree` 真并发** | 原生支持多 `--worktree` 并发派单与 `codex_wait` (`all`/`any`) **+** 同仓写锁 | 需人工开多个终端 | 同仓库普遍只支持串行 |
| **线程 `resume` & `fork`** | 原生线程接力 + 分叉 A/B 探索 + 线程归档/重置面板 | CLI 子命令 | 多数缺少 `fork` 编排 |
| **结构化跨模型代码审查** | 专属 `codex_review`（`--output-schema`）+ 面板行级漏洞表 | 人工写提示词 | 仅通用只读问答文本 |
| **任务前后 Git Delta 审计** | 指纹前后对比（支持 `-z --no-renames`、空仓首提交与 UTF-8 截断修复） | 看全仓 `git diff` | 各自实现不一 |
| **Magpie / CC Switch / 自定义中转** | 原生读 `~/.codex/config.toml` 多通道 + 本地端口 `ms` 测速 + 自动补 `NO_PROXY` | 手动传参 | 偏重官方客户端登录 |
| **运行时依赖与构建** | **0 个 npm 依赖**，前后端免安装免编译直接运行（`Node >= 18`） | 无 | 前端通常需 `npm run build` |

---

## 双引擎架构

```mermaid
flowchart LR
  U[用户] --> AGY[Antigravity 总控]
  AGY -->|MCP stdio · 31 个工具| MCP[Codex Conductor MCP Server]
  MCP <-->|共享需求简报 + 热线程| SESS[SharedSessionStore]
  MCP <-->|常驻 JSON-RPC| APP[codex app-server --stdio]
  APP -->|5h/周额度 · 模型矩阵 · 线程管控| UI[状态侧边栏 + 5 标签控制台]
  MCP -->|同仓写锁 或 --worktree 并行| EXEC[codex exec --json Worker]
  MCP -->|快问分层路由 / provider/model| EXT[DeepSeek / OpenRouter / Ollama]
  EXEC -->|Git Delta + 结构化评审| AUD[作用域 Diff + 省额效率统计]
```

---

## 快速安装

### 环境要求
1. **Node.js `>= 18`**
2. 已安装 **OpenAI Codex CLI**（`codex --version`）并完成任一认证：
   - 官方 `codex login`，**或**
   - `OPENAI_API_KEY` / `~/.codex/auth.json`，**或**
   - `~/.codex/config.toml` 中的自定义 `model_provider`（如 **Magpie**、**CC Switch** 等第三方中转，**无需官方 Codex 账户**）
3. **Git**（用于 `--worktree` 隔离和 Git Delta 审计）

### 方式一：一键安装为 Antigravity 原生插件（推荐）
```bash
git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git ~/.gemini/config/plugins/codex-conductor
```

或克隆到任意目录后运行安装脚本（Windows 下即使 Antigravity 正在运行也能安全原地覆盖升级）：
```bash
git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git
cd antigravity-codex-conductor
node scripts/install.mjs
```

### 方式二：导出独立 `mcp_config.json` 与终端体检
```bash
node scripts/install.mjs --print-mcp-config
node src/server.js --doctor
```

---

## MCP 工具与界面一览（共 31 个工具）

### 模型可调用工具（18 个）
| 工具名 | 作用 |
| :--- | :--- |
| `codex_doctor` | 全面体检 Codex 二进制、双引擎能力、`safetyAudit` 合规核验、Git、鉴权、中转延迟与设置 |
| `codex_set_collab_mode` | 开启或关闭「双 Agent 协作模式」（关闭即 Antigravity 单兵模式） |
| `codex_set_provider` | 切换持久化的默认 Codex `model_provider`（如 `magpie`、`custom` 或 `auto` 跟随 CC Switch） |
| `codex_set_model` | 一键切换并持久化默认 Codex `model`、省额 `fastModel` 与 `reasoningEffort` |
| `codex_sync_context` | 在 Antigravity 与 Codex 间同步共享 `goal`、决策 `decisions` 与约束 `constraints` |
| `codex_list_models` | 合并枚举 Codex `app-server` 模型与已启用的外部模型（如 `deepseek/deepseek-reasoner`） |
| `codex_ask` | 快同步 + 异步降级只读问答/评审（支持省额 `fastModel` 与共享会话接力） |
| `codex_dispatch` | 异步派发 `codex exec` Worker，支持角色预设、`--worktree`、`idleTimeoutMs` 与共享上下文注入 |
| `codex_wait` | 事件驱动等待一个或多个 `taskIds`（`all` / `any`） |
| `codex_resume` | 续跑已有 Codex 线程（`codex exec resume`） |
| `codex_fork` | 分叉已有 Codex 线程（`codex exec fork`）探索 A/B 方案 |
| `codex_review` | 跨模型独立代码评审（`structured` 结构化 JSON Schema 或原生 `uncommitted` / `base` / `commit`） |
| `codex_status` | 查询任务实时 `phase`、Thread ID、`gitDelta`、事件流、交接摘要与作用域 Diff |
| `codex_list_tasks` | 查看当前与历史任务队列 |
| `codex_cancel` | 终止运行中的 Codex 进程树 |
| `codex_manage_threads` | 列出 `app-server` 持久化线程与本地会话、归档线程、清理指定项目历史或重启 `app-server` |
| `codex_open_status` | 打开极简右侧实时 **Codex 状态栏**（`ui://codex-conductor/sidebar.html`） |
| `codex_open_console` | 打开 5 标签页 **Codex Conductor 全局控制台**（`ui://codex-conductor/console.html`） |

### 控制台专用工具（13 个，`visibility: ["app"]`，零 Token 消耗）
- `codex_ui_snapshot`、`codex_ui_cancel_task`、`codex_ui_clear_finished`、`codex_ui_set_provider`、`codex_ui_set_collab_mode`、`codex_ui_set_model`、`codex_ui_session`、`codex_ui_update_settings`、`codex_ui_clear_telemetry`、`codex_ui_quota`、`codex_ui_models`、`codex_ui_providers`、`codex_ui_threads`

---

## 环境变量说明

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `CODEX_PATH` | 自动探测 | 显式指定 `codex` / `codex.exe` / `.cmd` shim 路径 |
| `CODEX_IDLE_TIMEOUT_MS` | `300000` (5 分钟) | 基于活跃度的空闲超时；收到任何输出即重置计时（`0` 不超时） |
| `CODEX_EPHEMERAL` | `0` | 设为 `1` / `true` 时默认传递 `--ephemeral` |
| `CODEX_TELEMETRY` | `1` | 设为 `0` / `false` 时关闭 `<dataDir>/telemetry.jsonl`（`PLUGIN_DATA/telemetry.jsonl`）本地统计 |
| `CODEX_TELEMETRY_CONTENT` | `1` | 设为 `0` / `false` 时从本地统计日志中脱敏任务标题 |
| `CODEX_OPEN_WORLD_HINT` | `0` | 设为 `1` / `true` 时在 MCP tool annotations 中声明 `openWorldHint: true`（默认 `false`） |

---

## 本地测试与项目文档

```bash
npm test
npm run smoke
npm run doctor
```

- [贡献指南 (CONTRIBUTING)](./CONTRIBUTING.md) · [更新日志 (CHANGELOG)](./CHANGELOG.md) · [v0.7.0 发布草稿](./docs/release-v0.7.0.md) · [60 秒演示脚本](./docs/demo-script.md) · [MIT 开源协议](./LICENSE)
