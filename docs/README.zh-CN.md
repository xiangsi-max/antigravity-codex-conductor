[English](../README.md) | [简体中文](./README.zh-CN.md)

# Antigravity × Codex Conductor

[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](../LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/Node-%3E%3D%2018-339933.svg?logo=node.js&logoColor=white)](../package.json)
[![MCP](https://img.shields.io/badge/Protocol-MCP%20%2B%20MCP%20App-6366f1.svg)](../mcp_config.json)
[![Dual Engine](https://img.shields.io/badge/Engine-app--server%20%2B%20exec-0ea5e9.svg)](#双引擎架构)
[![Official CLI Safe](https://img.shields.io/badge/安全合规-官方协议零封号风险-10b981.svg)](#官方协议支持与零封号保障)
[![GitHub Stars](https://img.shields.io/github/stars/xiangsi-max/antigravity-codex-conductor?style=flat&color=38bdf8)](https://github.com/xiangsi-max/antigravity-codex-conductor/stargazers)
[![CI](https://github.com/xiangsi-max/antigravity-codex-conductor/actions/workflows/ci.yml/badge.svg)](https://github.com/xiangsi-max/antigravity-codex-conductor/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/antigravity-codex-conductor?color=cb3837&logo=npm)](https://www.npmjs.com/package/antigravity-codex-conductor)
[![Official MCP Registry](https://img.shields.io/badge/MCP%20Registry-v0.7.2-6366f1.svg)](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.xiangsi-max%2Fantigravity-codex-conductor/versions/latest)
[![Glama MCP Server](https://glama.ai/mcp/servers/xiangsi-max/antigravity-codex-conductor/badges/score.svg)](https://glama.ai/mcp/servers/xiangsi-max/antigravity-codex-conductor)

**Antigravity 总控验收，Codex 沙箱干活（Antigravity conducts, Codex works）—— 支持双方会话需求自动共享、插件内一键切换模型与省额缓存复用。** 零运行时依赖的 Antigravity 原生插件、双引擎 MCP 编排器（`codex app-server --stdio` + `codex exec`）、多模型源路由器（Magpie / CC Switch / DeepSeek / OpenRouter / Ollama）、官方额度监控以及全新 `v0.7.2` 舒适双端控制台。  
**一行命令安装**：`git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git ~/.gemini/config/plugins/codex-conductor`  
**查看演示**：[实时动态演示与界面预览 →](#demo)

---

## Demo

![Antigravity × Codex Conductor 实时演示](./demo.gif)

---

## 界面预览

| 极简右侧实时状态栏（`codex_open_status` · 模型快切 & 共享目标） | 全局控制台（`总览分析` · 省额效率与共享会话简报） |
| :---: | :---: |
| ![Codex 实时状态侧边栏](./images/sidebar-dark.png) | ![全局分析控制台暗色主题](./images/dashboard-dark.png) |

| 清爽亮色主题（`总览分析` · 本地通道、当前模型与共享上下文） | 任务历史、热线程复用与交叉评审（`任务与历史`） |
| :---: | :---: |
| ![全局分析控制台亮色主题](./images/dashboard-light.png) | ![任务队列与结构化评审结果](./images/dashboard-review.png) |

| 一键模型切换矩阵与通道测速（`模型与通道`） | 共享工作区上下文与持久化线程管控（`线程与会话`） |
| :---: | :---: |
| ![模型源与通道页面](./images/dashboard-providers.png) | ![线程管控页面](./images/dashboard-threads.png) |

---

## `v0.7.2` 核心升级亮点

### `v0.7.1`–`v0.7.2` 工具定义质量升级与官方分发上线
- **全部 31 个 MCP 工具定义重写（`v0.7.1` → `v0.7.2`）**：补齐全部 151 个参数语义与精准 `annotations`（`title` 31/31、`openWorldHint` 9 个联网工具、`destructiveHint` 12 个变更工具），并在 `v0.7.2` 零破坏性重构 11 个低分工具的 `Behavior` / `Parameters` / `Returns` 结构化说明；`v0.7.1` 已在 [Glama TDQS](https://glama.ai/mcp/servers/xiangsi-max/antigravity-codex-conductor) 达成 **31 个工具全 A 级、平均 4.6/5**（`v0.7.2` 已发布 Release 等待重评）。
- **npm 与官方 MCP Registry 同步上线**：已发布 [`antigravity-codex-conductor@0.7.2`](https://www.npmjs.com/package/antigravity-codex-conductor)（支持 `npx -y antigravity-codex-conductor` 直接运行），并正式收录于 [Official MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.xiangsi-max%2Fantigravity-codex-conductor/versions/latest)（`io.github.xiangsi-max/antigravity-codex-conductor`）。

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

## 能力对比：为什么选择 Codex Conductor `v0.7.2`？

| 维度 | **Codex Conductor `v0.7.2`** | 直接使用 Codex CLI | 普通单 Worker MCP 包装器 |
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

在 Windows 命令提示符（`cmd.exe`）中，请将 `~` 替换为 `%USERPROFILE%`，或使用下方的 `node scripts/install.mjs` 命令。

或克隆到任意目录后运行安装脚本（Windows 下即使 Antigravity 正在运行也能安全原地覆盖升级）：
```bash
git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git
cd antigravity-codex-conductor
node scripts/install.mjs
```

### 方式二：通过 `npx` 直接运行（独立 MCP Server）
如果不想克隆仓库，可以直接通过 npm 的 `npx` 启动独立 MCP Server 或执行终端体检：
```bash
npx -y antigravity-codex-conductor --doctor
```

在你的 MCP 客户端配置文件中加入：
```json
{
  "mcpServers": {
    "codex_conductor": {
      "command": "npx",
      "args": ["-y", "antigravity-codex-conductor"]
    }
  }
}
```
如果 Windows 下的 MCP 客户端不经由 Shell 启动命令，请改用 `"command": "cmd.exe"` 搭配 `"args": ["/d", "/c", "npx", "-y", "antigravity-codex-conductor"]`。

### 方式三：本地克隆导出 `mcp_config.json` 与终端体检
```bash
node scripts/install.mjs --print-mcp-config
node src/server.js --doctor
```

请在克隆后的仓库根目录运行这些命令。可以将 `--print-mcp-config` 输出的 JSON 合并到 MCP 客户端的配置文件中。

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
| `CODEX_EPHEMERAL` | `0` | 设为 `1` 时默认传递 `--ephemeral` |
| `CODEX_TELEMETRY` | `1` | 设为 `0` 时关闭 `<dataDir>/telemetry.jsonl`（`PLUGIN_DATA/telemetry.jsonl`）本地统计 |
| `CODEX_TELEMETRY_CONTENT` | `1` | 设为 `0` 时从本地统计日志中脱敏任务标题 |
| `CODEX_OPEN_WORLD_HINT` | `1` | 9 个联网/外部调用工具默认声明 `openWorldHint: true`；设为 `0` / `false` / `no` 可在严格沙箱客户端下强制全部声明为 `false` |

---

## 常见问题（FAQ）

**和直接用 Codex CLI 有什么区别？**

Codex Conductor 是原生 Antigravity MCP 插件，提供 31 个工具、`hooks.json` 中的协作开关，以及 MCP App 侧栏和五标签页控制台。在此基础上，它通过 `SharedSessionStore` 和热线程自动恢复提供按工作区共享的目标、决策与约束简报，支持并行 `--worktree` worker 与同仓原地写任务的写锁串行化，执行 Git Delta 前后审计，提供结构化跨模型 `codex_review`、界面一键切换模型与 provider，以及省额模式（Quota-Saver），包括 `fastModel`、热缓存复用、4,000 字符精简交接和零 Token 的 `visibility: ["app"]` 界面轮询。

**需要什么账号或订阅？**

支持以下三种路径。

- 使用官方 `codex login` 登录 OpenAI/ChatGPT Codex 账号。通过 `codex app-server` 可读取官方 5 小时与每周额度。
- 使用 `OPENAI_API_KEY` 或 `~/.codex/auth.json` 中的 OpenAI API Key 直接调用。
- 在 `~/.codex/config.toml` 中配置第三方 relay 或自定义 `model_provider`，例如 Magpie、CC Switch 或其他 OpenAI 兼容 relay。这条路径不需要官方 Codex 账号。官方额度仪表盘需要官方认证。如果 relay 不支持 `--output-schema`，请使用 `codex_review(mode="uncommitted")` 或 `codex_dispatch(role="reviewer")`。此外，也可以在界面中为 `codex_ask` 配置 DeepSeek、OpenRouter、Ollama 等可选的 OpenAI 兼容外部端点。

**Windows 支持情况如何？**

Windows 是一等 CI 测试目标，与 `ubuntu-latest`、`macos-latest` 一起覆盖 Node 20 和 22。内置处理会在 `PATH`、npm `.cmd` shim、WindowsApps Store 安装以及 `~/.codex/.sandbox-bin/codex.exe` 中解析 Codex，并在可能时解包 `.exe` 目标以避免 shell 回退。它使用 `taskkill /PID ... /T /F` 取消进程树，在 `win32` 上对项目路径执行不区分大小写的规范化，为本地 relay 自动加入回环 `NO_PROXY`，并支持在 Antigravity 运行期间通过 `node scripts/install.mjs` 安全地原地升级插件。Windows 沙箱中的 Codex worker 执行仍受 Codex CLI 自身的操作系统沙箱规则约束。

**数据会不会离开本机？API Key 怎么存？**

插件没有运行时依赖，没有自有云后端，也不会向作者或任何第三方服务器发送遥测。任务、设置、共享简报和可选的本地遥测（`telemetry.jsonl`，可用 `CODEX_TELEMETRY=0` 禁用）都保存在本地 `PLUGIN_DATA`，默认目录为 `~/.gemini/codex-conductor-data`。

模型流量，包括提示词、diff 和代码片段，只会发送到你配置的 Codex CLI 后端、relay 或外部 provider。本地 Ollama 的请求留在本机，云端端点会收到发送给它们的模型请求。Codex CLI 凭据保留在 `~/.codex/auth.json`、`~/.codex/config.toml` 或环境变量中，不会回显到提示词。通过 Conductor 界面填写的可选外部 provider API Key 保存在本地 `<dataDir>/providers.json`，在 POSIX 上以 `0o600` 写入（在 Windows 上继承用户目录的默认文件系统权限）。它们在界面和工具输出中始终以 `sk-***xxxx` 掩码显示，也不会发送到 LLM 提示词。

**适合谁用，不适合谁用？**

适合同时使用 Antigravity 和 OpenAI Codex CLI 的开发者，无论使用官方账号、API Key，还是 Magpie、CC Switch 等 relay，并且需要共享工作区上下文、多 worker `--worktree` 委派、独立的跨模型审查和 IDE 内状态与控制台界面。

如果你只想单独使用 Antigravity 或保持协作模式为 `OFF`，偏好在终端直接运行独立 Codex CLI 而不使用 MCP 编排，或者环境无法安装 Node.js `>= 18` 或 Codex CLI，就不适合使用本插件。

---

## 本地测试与项目文档

```bash
npm test
npm run smoke
npm run doctor
```

- [贡献指南 (CONTRIBUTING)](../CONTRIBUTING.md) · [更新日志 (CHANGELOG)](../CHANGELOG.md) · [v0.7.0 发布草稿](./release-v0.7.0.md) · [60 秒演示脚本](./demo-script.md) · [MIT 开源协议](../LICENSE)
