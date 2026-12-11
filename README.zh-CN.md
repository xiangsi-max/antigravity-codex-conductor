[English](./README.md) | [简体中文](./README.zh-CN.md)

# Antigravity × Codex Conductor

[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](./LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/Node-%3E%3D%2018-339933.svg?logo=node.js&logoColor=white)](./package.json)
[![MCP](https://img.shields.io/badge/Protocol-MCP%20%2B%20MCP%20App-6366f1.svg)](./mcp_config.json)
[![Dual Engine](https://img.shields.io/badge/Engine-app--server%20%2B%20exec-0ea5e9.svg)](#双引擎架构)
[![GitHub Stars](https://img.shields.io/github/stars/xiangsi-max/antigravity-codex-conductor?style=flat&color=38bdf8)](https://github.com/xiangsi-max/antigravity-codex-conductor/stargazers)
[![CI](https://github.com/xiangsi-max/antigravity-codex-conductor/actions/workflows/ci.yml/badge.svg)](https://github.com/xiangsi-max/antigravity-codex-conductor/actions/workflows/ci.yml)

**Antigravity 总控验收，Codex 沙箱干活（Antigravity conducts, Codex works）。** 零运行时依赖的 Antigravity 原生插件、双引擎 MCP 编排器（`codex app-server --stdio` + `codex exec`）、多模型源路由器（Magpie / CC Switch / DeepSeek / OpenRouter / Ollama）、官方额度监控以及 5 标签页 Frosted Graphite 全局控制面板与 7 态粒子球侧边栏。  
**一行命令安装**：`git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git ~/.gemini/config/plugins/codex-conductor`  
**查看演示**：[实时动态演示与界面预览 →](#demo)

---

## Demo

![Antigravity × Codex Conductor 实时演示](./docs/demo.gif)

---

## 界面预览

| 极简右侧实时状态栏（`codex_open_status` · 7 态粒子球） | 全局分析大盘（`总览分析` · 5h/周官方额度环形仪表） |
| :---: | :---: |
| ![Codex 实时状态侧边栏](./docs/images/sidebar-dark.png) | ![全局分析控制台暗色主题](./docs/images/dashboard-dark.png) |

| 清爽亮色主题（`总览分析` · 中转延迟条与 Token 趋势） | 任务历史、Git Delta 与交叉评审（`任务与历史`） |
| :---: | :---: |
| ![全局分析控制台亮色主题](./docs/images/dashboard-light.png) | ![任务队列与结构化评审结果](./docs/images/dashboard-review.png) |

| 通道切换、实时测速与模型矩阵（`模型源与通道`） | 常驻线程枚举、归档与重置（`线程管控`） |
| :---: | :---: |
| ![模型源与通道页面](./docs/images/dashboard-providers.png) | ![线程管控页面](./docs/images/dashboard-threads.png) |

---

## 能力对比：为什么选择 Codex Conductor `v0.6.0`？

| 维度 | **Codex Conductor `v0.6.0`** | 直接使用 Codex CLI | 普通单 Worker MCP 包装器 |
| :--- | :--- | :--- | :--- |
| **Antigravity 原生插件** | 内置 `plugin.json`、`hooks.json` 与 Skills，零配置自动发现 | 无 | 需手动改 `mcp_config.json` 并复制规则 |
| **双引擎混合驱动** | 常驻 `codex app-server --stdio`（查额度/模型/线程）**+** 隔离 `codex exec` 执行 | 纯命令行调用 | 仅 `app-server` 或仅 `exec` |
| **`--worktree` 真并发** | 原生支持多 `--worktree` 并发派单与 `codex_wait` (`all`/`any`) **+** 同仓写锁 | 需人工开多个终端 | 同仓库普遍只支持串行 |
| **线程 `resume` & `fork`** | 原生线程接力 + 分叉 A/B 探索 + 线程归档/重置面板 | CLI 子命令 | 多数缺少 `fork` 编排 |
| **结构化跨模型代码审查** | 专属 `codex_review`（`--output-schema`）+ 面板行级漏洞表 | 人工写提示词 | 仅通用只读问答文本 |
| **任务前后 Git Delta 审计** | 自动对比启动/结束文件指纹，彻底排除原有脏文件噪音 | 看全仓 `git diff` | 各自实现不一 |
| **Magpie / CC Switch / 自定义中转** | 原生读 `~/.codex/config.toml` 多通道 + 本地端口 `ms` 测速 + 自动补 `NO_PROXY` | 手动传参 | 偏重官方客户端登录 |
| **外部多模型源路由** | 面板内 DeepSeek / OpenRouter / Ollama 一键增删改查测速 + `codex_ask` 路由 | 不支持 | 部分支持 DeepSeek |
| **官方 5h / 周额度微仪表** | 通过 `account/rateLimits/read` 渲染 28px 环形额度表；中转模式自动切延迟条 | CLI | 官方登录后有环形表 |
| **单兵 / 协同模式一键开关** | 界面与工具一键切换，配合 `PreInvocation` Hook 与服务端硬拦截 | 无 | 默认一直启用 |
| **运行时依赖与构建** | **0 个 npm 依赖**，前后端免安装免编译直接运行（`Node >= 18`） | 无 | 前端通常需 `npm run build` |

---

## 双引擎架构

```mermaid
flowchart LR
  U[用户] --> AGY[Antigravity 总控]
  AGY -->|MCP stdio · 27 个工具| MCP[Codex Conductor MCP Server]
  MCP <-->|常驻 JSON-RPC| APP[codex app-server --stdio]
  APP -->|5h/周额度 · 模型矩阵 · 线程管控| UI[状态侧边栏 + 5 标签控制台]
  MCP -->|同仓写锁 或 --worktree 并行| EXEC[codex exec --json Worker]
  MCP -->|provider/model 直连路由| EXT[DeepSeek / OpenRouter / Ollama]
  EXEC -->|Git Delta + 结构化评审| AUD[作用域 Diff + 7 天本地统计]
```

---

## 核心特性（`v0.6.0`）

- **全栈零依赖免构建**：纯 Node.js（`>= 18`）CommonJS 后端 + 原生 HTML/CSS/JS 前端，克隆到 `~/.gemini/config/plugins/codex-conductor` 即装即用，**无需 `npm install` 或任何打包步骤**。
- **双引擎协同（`codex app-server --stdio` + `codex exec`）**：常驻懒加载 `app-server` 负责秒级查模型（`model/list`）、官方 5h/周额度（`account/rateLimits/read`）与线程生命周期（`thread/list` / `thread/archive`）；实际写代码和结构化审查交给支持 `--worktree` 隔离的 `exec` Worker。
- **多模型源路由器（DeepSeek / OpenRouter / Ollama / 自定义 OpenAI 兼容）**：在 `模型源与通道` 页面一键套用预设模板、测试 `/models` 延迟（`ms`）与自动拉取模型，在 `codex_ask(model="deepseek/deepseek-reasoner")` 中无缝直连跨模型评审（Key 仅保存在本机 `providers.json` 并严格脱敏，绝不发给主模型）。
- **7 态物理粒子球 & 双视图界面**：
  - **极简状态侧边栏（`codex_open_status`）**：7 种专属动画几何体（待机呼吸环 / 连接声呐波 / 思考 3D 星网 / 改码双螺旋流 / 执行动能核心 / 完成绿色对勾 / 失败微震红环），含 Git Delta 文件点击打开、着色 Diff 预览与 SVG 步骤流。
  - **5 标签页 Frosted Graphite 全局控制台（`codex_open_console`）**：包含 `总览分析`（官方 5h/周额度环形表或本地中转延迟条 + 4 KPI 卡片 + 7 天柱状图）、`任务与历史`（搜索过滤 + 着色 Diff + 结构化评审表）、`模型源与通道`、`线程管控` 和 `设置与体检`。
- **任务前后 Git Delta 精准审计 & 同仓写锁**：屏蔽原本脏文件干扰，仅审计当前任务改动；同仓无 `worktree` 写操作自动加锁串行，`worktree: true` 并发狂奔。
- **`codex_ask` 平滑降级 + 活跃超时 + `--ephemeral` + `openWorldHint: false`**：全部 **27 个 MCP 工具**均声明标准 `annotations`，终端随时可执行 `npm run doctor` 自检。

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

## MCP 工具与界面一览（共 27 个工具）

### 模型可调用工具（16 个）
| 工具名 | 作用 |
| :--- | :--- |
| `codex_doctor` | 全面体检 Codex 二进制、双引擎能力、Git、鉴权、本地中转延迟、协作模式与设置 |
| `codex_set_collab_mode` | 开启或关闭「双 Agent 协作模式」（关闭即 Antigravity 单兵模式） |
| `codex_set_provider` | 切换持久化的默认 Codex `model_provider`（如 `magpie`、`custom` 或 `auto` 跟随 CC Switch） |
| `codex_list_models` | 合并枚举 Codex `app-server` 模型与已启用的外部模型（如 `deepseek/deepseek-reasoner`） |
| `codex_ask` | 快同步 + 异步降级只读问答/评审（默认 `syncWaitMs: 45s`，支持 `<provider>/<model>` 直连外部模型源） |
| `codex_dispatch` | 异步派发 `codex exec` Worker，支持角色预设、`--worktree`、`idleTimeoutMs` 与 `--ephemeral` |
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

### 控制台专用工具（11 个，`visibility: ["app"]`）
- `codex_ui_snapshot`、`codex_ui_cancel_task`、`codex_ui_clear_finished`、`codex_ui_set_provider`、`codex_ui_set_collab_mode`、`codex_ui_update_settings`、`codex_ui_clear_telemetry`、`codex_ui_quota`、`codex_ui_models`、`codex_ui_providers`、`codex_ui_threads`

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

## 安全与隐私边界

- **最小权限与写入锁**：`reviewer` / `debugger` / `second_opinion` 强制只读沙箱；同仓非 worktree 写入自动加锁串行。
- **零密钥泄露**：`codex_doctor`、`telemetry.jsonl` 与 `ExternalProviderStore.listSanitized()` 绝不暴露明文 API Key（外部模型源配置文件 `<dataDir>/providers.json` 以 `0o600` 权限落盘，界面仅显示 `sk-***xxxx` 掩码）。
- **100% 本机控制面**：无任何云端统计或中间服务器。

---

## 本地测试与项目文档

```bash
npm test
npm run smoke
npm run doctor
```

- [贡献指南 (CONTRIBUTING)](./CONTRIBUTING.md) · [更新日志 (CHANGELOG)](./CHANGELOG.md) · [v0.6.0 发布草稿](./docs/release-v0.6.0.md) · [60 秒演示脚本](./docs/demo-script.md) · [MIT 开源协议](./LICENSE)
