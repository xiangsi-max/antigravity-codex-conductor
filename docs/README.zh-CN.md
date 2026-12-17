[English](../README.md) | [简体中文](./README.zh-CN.md)

# Antigravity × Codex Conductor

[![GitHub release](https://img.shields.io/github/v/release/xiangsi-max/antigravity-codex-conductor?color=0e9181)](https://github.com/xiangsi-max/antigravity-codex-conductor/releases/latest)
[![CI](https://github.com/xiangsi-max/antigravity-codex-conductor/actions/workflows/ci.yml/badge.svg)](https://github.com/xiangsi-max/antigravity-codex-conductor/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/antigravity-codex-conductor?color=cb3837&logo=npm)](https://www.npmjs.com/package/antigravity-codex-conductor)
[![Official MCP Registry](https://img.shields.io/badge/MCP%20Registry-latest-6366f1.svg)](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.xiangsi-max%2Fantigravity-codex-conductor/versions/latest)
[![Node.js >= 20](https://img.shields.io/badge/Node-%3E%3D%2020-339933.svg?logo=node.js&logoColor=white)](../package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](../LICENSE)
[![GitHub Stars](https://img.shields.io/github/stars/xiangsi-max/antigravity-codex-conductor?style=flat&color=38bdf8)](https://github.com/xiangsi-max/antigravity-codex-conductor/stargazers)

**在 Antigravity 里把任务交给 OpenAI Codex CLI，检查改动，再把审查意见发回原线程。** 你可以查看 Codex 实际收到的提示词、核对 Git 差异，并把脱敏后的任务记录保存为 Markdown 或 JSON。

Conductor 是本地运行的 Antigravity 插件和 MCP 服务器，零 npm 运行时依赖。普通 MCP 客户端可用 **19 个核心工具**。支持 MCP Apps 的客户端还可用 **17 个界面专用工具**，共 **36 个**。

[快速安装](#快速安装) · [界面预览](#界面预览) · [工具一览](#工具一览) · [接入 DSH](#接入-dsh) · [更新日志](../CHANGELOG.md)

## 60 秒演示

![从共享搜索需求、检查调用和评审返工到核对差异并导出会话](./demo.zh-CN.gif)

本例中，搜索服务先分页再排序，导致第 11 条的精确匹配没能排到首页。跟随演示查看 Codex 如何根据评审意见调整顺序、补上测试并交回修改。画面来自 v0.11.1 的实际界面，任务、模型和用量均为示例数据。

## v0.11.2 更新要点

- **更可靠的协作模式触发。** 协作门禁现已明确覆盖多脚本自动化、多文档/交付物核查与修改，以及用户明确要求的复查任务，不再局限于 Git 代码修改；开启协作模式但本轮跳过 Codex 时，要求用 1 句话明说原因，避免静默漏触发。
- **非 Git 与交付物核验路径。** `rules/AGENTS.md`、两份技能手册及 `codex_ask` 描述均补齐了非 Git 目录用法（传可信目录 `cwd` + `skipGitRepoCheck: true`，`codex_dispatch` 串行且 `worktree: false`），并支持对 Git 内未改动/未追踪交付物走只读 `codex_ask` 独立复查。
- **更稳健的 PreInvocation 钩子。** 后续轮次的精简 ON 心跳不再丢失核心门禁约束；当已有 `state.json` 损坏或不可读时，会输出防抖动的 `codex_doctor` 诊断警告，而不再静默当成 Solo 模式。

[完整发布说明](https://github.com/xiangsi-max/antigravity-codex-conductor/releases/tag/v0.11.2) · [历史版本](../CHANGELOG.md)

## 快速安装

准备好 **Node.js 20 及以上版本**（推荐 22 或 24）、Git 和已配置登录或服务商的 **Codex CLI**。可先运行 `codex --version` 确认命令可用。

### 安装到 Antigravity

在 PowerShell、macOS 或 Linux 终端运行以下命令即可安装。

```bash
git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git "$HOME/.gemini/config/plugins/codex-conductor"
```

在 Windows 命令提示符（`cmd.exe`）中，将 `$HOME` 换成 `%USERPROFILE%`。如果已有本地克隆，也可在仓库根目录运行 `node scripts/install.mjs`。

1. 重新加载 Antigravity，打开目标项目。请它运行 `codex_doctor` 并用 `codex_open_console` 打开控制台。
2. **协作模式默认关闭。** 在控制台切换到双 Agent 协作，或调用 `codex_set_collab_mode` 并传入 `{"enabled": true}`。
3. 先试一次只读提问，例如“请用 `codex_ask` 找出搜索结果在哪里分页，列出相关文件和测试，保持文件不变。”

直接克隆安装的用户可用 `git -C "$HOME/.gemini/config/plugins/codex-conductor" pull --ff-only` 更新，再重新加载 Antigravity。控制台的版本检查只提供提醒。

<details>
<summary>其他 MCP 客户端和命令行诊断</summary>

### 通过 `npx` 直接运行（独立 MCP Server）

配置独立 MCP 客户端前，可以先通过 `npx` 检查本机环境。

```bash
npx -y antigravity-codex-conductor --doctor
```

将以下配置加入 MCP 客户端的配置文件。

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

### 从本地克隆导出 `mcp_config.json` 与终端体检

```bash
node scripts/install.mjs --print-mcp-config
node src/server.js --doctor
```

请在克隆后的仓库根目录运行这些命令。可以将 `--print-mcp-config` 输出的 JSON 合并到 MCP 客户端的配置文件中。

在普通 MCP 客户端中，先调用 `codex_set_collab_mode` 并传入 `{"enabled": true}`，再派发任务。

</details>

## 界面预览

| 检查原始提示词、拼装提示词和验收标准 | 核对问题、文件行号与返工建议 |
| :---: | :---: |
| ![检查原始提示词、拼装提示词和验收标准](./images/zh-CN/dashboard-invocation.png) | ![核对问题、文件行号与返工建议](./images/zh-CN/dashboard-review.png) |

<details>
<summary>展开查看深浅主题、模型、会话导出、诊断和 DSH 配置</summary>

| 共享目标与配额 | 本地通道与用量趋势 |
| :---: | :---: |
| ![共享目标与配额](./images/zh-CN/dashboard-dark.png) | ![本地通道与用量趋势](./images/zh-CN/dashboard-light.png) |

| 默认模型与快速提问模型 | 线程管理与会话导出 |
| :---: | :---: |
| ![默认模型与快速提问模型](./images/zh-CN/dashboard-providers.png) | ![线程管理与会话导出](./images/zh-CN/dashboard-threads.png) |

| 已保存模型告警与更新检查 | 接入 DeepSeek Harness |
| :---: | :---: |
| ![已保存模型告警与更新检查](./images/zh-CN/dashboard-health.png) | ![接入 DeepSeek Harness](./images/zh-CN/dashboard-dsh.png) |

</details>

<details>
<summary>展开查看状态侧栏、返工差异和 Markdown 导出（<code>codex_open_status</code>）</summary>

<img src="./images/zh-CN/sidebar-dark.png" width="460" alt="状态侧栏中的共享目标、调用摘要、任务差异与导出操作">

</details>

## 从需求到验收

| 环节 | 操作 |
| --- | --- |
| 同步需求 | 在「总览分析」编辑工作区简报，或用 `codex_sync_context` 写入目标、决策和约束。`briefShared` 表示已传入简报，`reusedSession` 和 `threadDecision` 说明是否沿用了已有线程及原因。 |
| 派发任务 | 需要隔离时，给 `codex_dispatch` 传入 `worktree: true`。重构角色默认请求独立工作树。多个实例在同一工作树原地写入时会排队，每个实例默认最多同时运行 4 个任务。 |
| 检查调用 | 在「任务与历史」选中任务，点击「查看完整调用关键词」，对照原始需求、引用文件、验收标准和发送给 Codex 的完整提示词。 |
| 评审代码 | 在包含实际改动的工作树中运行 `codex_review`。结构化模式会按 JSON Schema 校验结果并报告差异覆盖情况，可逐条查看严重程度、文件、行号和修改建议。 |
| 打回返工 | 点击「按评审打回返工」，确认原实现任务，编辑反馈并提交。也可调用 `codex_rework`，传入 `taskId` 以及 `reviewTaskId` 或 `feedback`。原任务需要已完成且线程可恢复。 |
| 验证结果 | 核对测试和 `gitDelta`。实时差异反映读取时的工作区。需要保留完工状态时，派发前开启 `saveDiffSnapshots`，即可保存最多 32 KiB 的快照。调用 `codex_status` 时传入 `includeDiff: true` 和 `diffSource: "snapshot"` 即可查看。 |

**评审何时算通过？** 只有结果有效且覆盖完整，`reviewAcceptance.eligible` 才为真。在此基础上，还需 `verdict: "approve"`，`reviewAcceptance.approved` 才为真。`reviewCoverage.status` 可能为 `full`、`truncated`、`binary_only`、`partial_binary`、`partial_untracked`、`empty` 或 `untracked_only`。遇到遗漏或截断，先核对未覆盖的内容再验收。

## 双引擎架构

```mermaid
flowchart LR
  A[Antigravity] -->|MCP stdio| C[Conductor]
  D[DeepSeek Harness] -->|可选 MCP 客户端| C
  C <-->|模型、额度和线程| S[codex app-server --stdio]
  C -->|执行、评审和返工| E[codex exec]
  C <-->|共享简报和历史| L[本地数据目录]
  C -->|可选只读提问| P[外部服务商]
```

**省额模式（Quota-Saver）** 默认开启。它按沙箱和服务商复用兼容线程，配置 `fastModel` 后优先用该模型处理只读提问，并将精简交接内容限制在 4,000 个字符内。控制台分开展示服务商上报的缓存命中率与本地估算的压缩量，实际节省取决于任务和服务商。界面通过专用工具轮询，刷新快照不会进入模型上下文。

**模型选择** 在自动模式下沿用 Codex CLI 配置。可用的推理深度和速度档位由模型目录决定，可在控制台设置默认值，也可按任务传入 `reasoningEffort` 和 `serviceTier`。外部服务商默认仅用于提问。仅对可信且支持 Responses API 的服务商开启 `allowCodexCli`。

## 工具一览

支持 MCP Apps 的客户端可用全部 **36 个 MCP 工具**。DSH 等普通客户端默认可见 19 个核心工具。控制台和侧栏需要宿主支持 MCP Apps。

### 模型可调用工具（19 个）
| 工具名 | 作用 |
| :--- | :--- |
| `codex_doctor` | 全面体检 Codex 二进制、双引擎能力、`safetyAudit` 合规核验、缓存版本更新对比、Git、鉴权、中转延迟与设置 |
| `codex_set_collab_mode` | 开启或关闭「双 Agent 协作模式」（关闭即 Antigravity 单兵模式） |
| `codex_set_provider` | 切换持久化的默认 Codex `model_provider`（如 `openai`、自定义通道或 `auto` 沿用 Codex CLI 配置） |
| `codex_set_model` | 一键切换并持久化默认 Codex `model`、省额 `fastModel`、`reasoningEffort` 与 `serviceTier` 速度档位 |
| `codex_sync_context` | 在 Antigravity 与 Codex 间同步共享 `goal`、决策 `decisions` 与约束 `constraints` |
| `codex_list_models` | 合并枚举 Codex `app-server` 模型（含可用 `serviceTiers`）与已启用的外部模型（如 `deepseek/deepseek-reasoner`） |
| `codex_ask` | 快同步 + 异步降级只读问答/评审（支持省额 `fastModel`、`serviceTier` 与共享会话接力） |
| `codex_dispatch` | 异步派发 `codex exec` Worker，支持角色预设、`--worktree`、`serviceTier`、`idleTimeoutMs` 与共享上下文注入 |
| `codex_wait` | 事件驱动等待一个或多个 `taskIds`（`all` / `any`） |
| `codex_resume` | 续跑已有 Codex 线程（`codex exec resume`），支持 `serviceTier` 覆写 |
| `codex_fork` | 分叉已有 Codex 线程（`codex exec fork`）探索 A/B 方案，支持 `serviceTier` 覆写 |
| `codex_review` | 跨模型独立代码评审（`structured` 结构化 JSON Schema 或原生 `uncommitted` / `base` / `commit`），支持 `serviceTier` |
| `codex_rework` | 验收打回已完成任务并在原线程按结构化问题列表/意见返工重做，持久化记录返工轮次与意见历史 |
| `codex_status` | 查询任务实时 `phase`、Thread ID、`serviceTier`、返工轮次、`gitDelta`、事件流、交接摘要与作用域 Diff |
| `codex_list_tasks` | 查看当前与历史任务队列 |
| `codex_cancel` | 在发起任务的实例中取消排队中或运行中的任务 |
| `codex_manage_threads` | 列出 `app-server` 持久化线程与本地会话、归档线程、清理指定项目历史或重启 `app-server` |
| `codex_open_status` | 打开极简右侧实时 **Codex 状态栏**（`ui://codex-conductor/sidebar.html`） |
| `codex_open_console` | 打开 6 标签页 **Codex Conductor 全局控制台**（`ui://codex-conductor/console.html`） |

### 界面专用工具（17 个）

声明 `io.modelcontextprotocol/ui` 扩展的客户端可见完整列表（77,853 字节），其他客户端默认收到核心列表（45,797 字节）。运行 `npm run measure:tools` 可复核。`CODEX_CONDUCTOR_EXPOSE_ALL_TOOLS=1` 可向目录检查器列出全部工具，保存导出文件仍需 MCP Apps 客户端。

- `codex_ui_snapshot`、`codex_ui_cancel_task`、`codex_ui_clear_finished`、`codex_ui_set_provider`、`codex_ui_set_collab_mode`、`codex_ui_set_model`、`codex_ui_rework`、`codex_ui_session`、`codex_ui_update_settings`、`codex_ui_check_updates`、`codex_ui_clear_telemetry`、`codex_ui_quota`、`codex_ui_models`、`codex_ui_providers`、`codex_ui_threads`、`codex_ui_dsh_setup`、`codex_ui_export_transcript`

## 内部调用检查器与会话导出

在「任务与历史」按调用工具或关键词查找任务。选择「查看完整调用关键词」可比较原始请求和拼装后的提示词。控制台支持保存 Markdown 或 JSON，侧栏提供「复制 MD」和「保存 MD」。在「线程与会话」可以导出整个工作区会话的 Markdown，也可在任务详情中导出同一线程的返工记录。

- **范围。** 单次最多导出 50 个任务。「包含过程事件」默认开启，两个标签页共用此选项。保存超过 16 MiB 时，可以选择「不含事件重试」。
- **调用记录。** `state.json` 保存来源工具、最多 12 个引用文件名和最长 300 字符的脱敏摘要。详细记录位于 `<dataDir>/tasks/<taskId>/invocation.json`。旧任务或写入失败时只能显示摘要。
- **导出文件。** 界面专用的 `codex_ui_export_transcript` 支持 `inspect`、`export` 和 `save`。前两种操作的响应上限为 512 KiB。保存的文件位于 `<dataDir>/exports/`，清除任务不会删除导出文件。自动脱敏可能遗漏自由文本里的机密信息，分享前请检查内容。

## 环境变量说明

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `CODEX_PATH` | 自动探测 | 显式指定 `codex` / `codex.exe` / `.cmd` shim 路径 |
| `CODEX_IDLE_TIMEOUT_MS` | `300000` (5 分钟) | 基于活跃度的空闲超时；收到任何输出即重置计时（`0` 不超时） |
| `CODEX_EPHEMERAL` | `0` | 设为 `1` 时默认传递 `--ephemeral` |
| `CODEX_TELEMETRY` | `1` | 设为 `0` 时关闭 `<dataDir>/telemetry.jsonl`（`PLUGIN_DATA/telemetry.jsonl`）本地统计 |
| `CODEX_TELEMETRY_CONTENT` | `1` | 设为 `0` 时从本地统计日志中脱敏任务标题 |
| `CODEX_OPEN_WORLD_HINT` | `1` | 13 个联网/外部调用工具默认声明 `openWorldHint: true`；设为 `0` / `false` / `no` 可在严格沙箱客户端下强制全部声明为 `false` |
| `CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK` | `0` | 设为 `1`、`true`、`yes` 或 `on` 可关闭所有更新检查。在「设置与合规体检」中可设置 1–168 小时的检查间隔，默认为 6 小时，设为 0 则仅保留手动检查。 |
| `CODEX_CONDUCTOR_EXPOSE_ALL_TOOLS` | `0` | 设为 `1`（或 `true` / `yes`）时，对未声明 MCP Apps UI 扩展的客户端也列出全部 36 个工具（供 Glama 等目录/检查器使用）；默认非 UI 客户端只拿到 19 个核心工具 |
| `CODEX_CONDUCTOR_SAVE_DELAY_MS` | `400` | 非终态 `state.json` 写合并定长窗口（毫秒）；终态立即落盘；设为 `0` 回滚为每次 `putTask` 同步写 |
| `CODEX_CONDUCTOR_LOG_MAX_BYTES` | `2097152` (2 MB) | 单任务日志（`events.jsonl` / `stderr.log`）轮转至 `.1` 前的字节上限 |
| `CODEX_CONDUCTOR_SAVE_DIFF_SNAPSHOTS` | `0` | 设为 `1`/`true`/`yes`/`on` 时，在任务完成释放写锁前落盘 32 KiB 上限的 Diff 快照（`tasks/<taskId>/diff-snapshot.json`）；优先级高于 `settings.saveDiffSnapshots` |

---

## 多个实例共用数据目录

用相同的 `--data-dir=<路径>` 启动多个实例后，下次读取时就能看到其他实例已保存的任务、设置、会话简报和服务商配置。运行中的任务可能要等一个保存周期才会出现，默认是 400 毫秒。控制台和侧边栏刷新时会保留你选择的实时差异或已保存的差异快照。

- **等待和取消任务**　任务出现后，可以在其他实例调用 `codex_wait` 等待完成。它会监听共享目录的变化，文件通知不可用时会在超时前再读取一次。取消任务需要回到发起任务的实例。
- **处理编辑冲突**　简报保存失败时，控制台会保留草稿。先复制自己的修改，关闭编辑器，刷新并重新打开最新简报，再合并修改。设置发生冲突时，刷新后重新修改对应选项。
- **恢复无法读取的数据文件**　在 `codex_doctor` 或控制台的“设置与合规体检”中查看 `state.json`、`sessions.json` 或 `providers.json` 的告警。系统会阻止覆盖无法读取的文件。先停止相关实例并备份出错的文件，再修复或从有效备份恢复。只有想重新初始化该文件时才将它移走。

## 常见问题（FAQ）

**为什么登录检查正常，指定模型却调用失败？**

Codex 返回模型列表后，控制台和 MCP 的 `codex_doctor` 会提示当前登录下未列出的已保存模型。先检查通道是否正确。点击“仅清除未列出的模型”只会清除提示中的选项，保留推理深度和速度档位。快问模型清空后，快问会跟随默认模型。已注册的外部模型单独判断。

**为什么 Codex 完成了对话，编辑任务却显示失败？**

如果补丁尝试全部失败，且 Git 确认没有变更，插件会将任务标为失败。可以查看最后一条消息，确认是否因为审批被拒或补丁无法应用。重试成功或通过其他工具完成的修改仍会正常计入。

**需要什么账号或订阅？**

支持以下三种路径。

- 使用官方 `codex login` 登录 OpenAI/ChatGPT Codex 账号。通过 `codex app-server` 可读取官方 5 小时与每周额度。
- 使用 `OPENAI_API_KEY` 或 `~/.codex/auth.json` 中的 OpenAI API Key 直接调用。
- 在 `~/.codex/config.toml` 中配置第三方 relay 或自定义 `model_provider`，例如 Magpie、CC Switch 或其他 OpenAI 兼容 relay。这条路径不需要官方 Codex 账号。官方额度仪表盘需要官方认证。如果 relay 不支持 `--output-schema`，请使用 `codex_review(mode="uncommitted")` 或 `codex_dispatch(role="reviewer")`。此外，也可以在界面中为 `codex_ask` 配置 DeepSeek、OpenRouter、Ollama 等可选的 OpenAI 兼容外部端点。

控制台会把「自动」显示为 Codex CLI 实际解析到的通道，例如未配置自定义 `model_provider` 时显示 `自动 → openai`。如果旧的 `config.toml` 仍选中某个自定义中转，可直接在控制台或侧栏选择 **OpenAI（官方内置）**，无需修改该文件，Conductor 后续启动 Codex 时会显式改用官方通道。

**Windows 支持情况如何？**

Windows 是一等 CI 测试目标，与 `ubuntu-latest`、`macos-latest` 一起覆盖 Node 20、22 和 24。内置处理会在 `PATH`、npm `.cmd` shim、WindowsApps Store 安装以及 `~/.codex/.sandbox-bin/codex.exe` 中解析 Codex，并在可能时解包 `.exe` 目标以避免 shell 回退。它使用 `taskkill /PID ... /T /F` 取消进程树，在 `win32` 上对项目路径执行不区分大小写的规范化，为本地 relay 自动加入回环 `NO_PROXY`，在 Windows 上安全执行 `.1` 日志连续轮转，并通过 `node scripts/install.mjs` 支持安全原地升级与带防误删校验的 `--uninstall`。Windows 沙箱中的 Codex worker 执行仍受 Codex CLI 自身的操作系统沙箱规则约束。

**数据会不会离开本机？API Key 怎么存？**

Conductor 将任务、设置、工作区简报和导出文件保存在本机。[Antigravity 插件](../mcp_config.json)使用宿主提供的 `PLUGIN_DATA` 目录。独立服务器未指定 `--data-dir` 时默认使用 `~/.gemini/codex-conductor-data`。本地用量统计可用 `CODEX_TELEMETRY=0` 关闭。`codex_doctor` 分别报告实际检测结果 `safetyAudit` 与声明的策略 `safetyPolicy`。

Codex CLI 和你选择的服务商会收到执行请求所需的内容。外部服务商密钥保存在本地 `providers.json`。启用外部 CLI 通道后，执行任务的子进程可能继承该密钥。插件还会探测本地中转端口，按设置检查 GitHub Releases，并在你选择自动配置 DSH 且需要安装客户端时访问 npm。详见[威胁模型](./threat-model.md)。

## 接入 DSH

在 Windows 上，插件会先检查 `DSH_CLI_PATH` 和 `PATH`。未指定路径且找不到命令时，会从已注册的 DeepSeek Harness 桌面版安装目录查找自带的 `dsh.cmd`。如果显式指定了无效的路径，插件会提示修正。

本项目主要面向 Antigravity 用户，提供原生控制台、侧栏、协作开关和 MCP App 界面。也可以在 DSH 中通过官方 `@deepseek-ai/dsh-mcp-client` 使用同一 Codex Conductor 包。DSH 会启动独立的本地 MCP 服务进程，同一操作系统用户下可以共用 Codex CLI 安装和登录。

打开控制台的「接入 DSH」，选择要配置的 profile，再点击「一键自动配置所选 Profile」。Conductor 优先使用本地插件，也支持 `npx`。它按 DSH 版本安装匹配的 MCP 客户端，备份并更新 `cordis.patch.yml` 中由插件管理的配置块，对非桌面 profile 运行 `dsh --dump-config` 校验。配置完成后请重启所选 profile。移除时仅删除受管理的配置块。

<details>
<summary>手动配置、数据目录和环境变量</summary>

先运行 `dsh --version`。将示例中的 profile 和版本换成本机值。

```bash
dsh --version
dsh plugin --profile <profile> add @deepseek-ai/dsh-mcp-client@0.2.2-rc.5
```

DSH 运行时版本不同时，请替换示例中的 `0.2.2-rc.5`。已在 Windows 上验证这一版本组合。不指定版本的安装会解析到 npm 的 `latest` 标签，可能与已安装的 DSH 运行时不兼容。

把下面配置添加到该 profile 的 `cordis.patch.yml`。未设置 `DSH_HOME` 时，profile 默认位于 `~/.dsh/profiles/<profile>`；设置了 `DSH_HOME` 时，使用 `$DSH_HOME/profiles/<profile>`：

```yaml
- insert:
    - id: mcp-codex-conductor
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: codex_conductor
        transport: stdio
        command: npx
        args: [-y, antigravity-codex-conductor]
        cwd: .
        toolCallTimeoutMs: 600000
        startupTimeoutMs: 120000
```

`cwd: .` 表示使用启动 DSH 时所在的目录。请从项目工作区启动 DSH，或将 `.` 换成工作区的绝对路径。该目录也是 Codex 工具默认使用的工作目录。

重启该 DSH profile 后，工具名会带 `mcp__codex_conductor__` 前缀。首次使用前调用 `mcp__codex_conductor__codex_set_collab_mode` 并设置 `enabled: true`。两端使用相同数据目录时，设置、协作模式和任务记录会共用。控制台的 DSH 接入页会读取当前 Conductor 数据目录，并在复制出的配置中自动加入带引号的 `--data-dir=...` 参数，Windows 路径和空格都会保持为单个 YAML 参数。手动配置时，可加入实际 Antigravity 数据路径，例如 `args: [-y, antigravity-codex-conductor, "--data-dir=C:/Users/name/App Data/codex-conductor-data"]`。不传此参数时，DSH 默认使用 `~/.gemini/codex-conductor-data`。

DSH 启动 MCP 服务前会清除名称类似凭证的环境变量，包括 `OPENAI_API_KEY` 和自定义 provider 的 `env_key`。通过文件保存的 Codex CLI 登录（`~/.codex/auth.json` 与 `~/.codex/config.toml`）仍可在两个客户端间共用。如果你的 Codex 配置依赖环境变量，请只在该 MCP 条目的 `env` 中显式转发所需变量：

```yaml
        env:
          OPENAI_API_KEY: !!js process.env.OPENAI_API_KEY
```

使用自定义 provider 时，请把 `OPENAI_API_KEY` 换成其配置的 `env_key` 名称。`startupTimeoutMs: 120000` 已由实测的 `0.2.2-rc.5` 客户端支持；如果改用不接受该字段的旧客户端，请删除这一行。

Codex CLI 会将自定义 provider 的 `env_key` 作为该通道的强制凭据入口。即使本机已有全局 ChatGPT 登录，只要该环境变量缺失，Doctor 也会报告当前 provider 未配置，因为 Codex 实际执行该请求时会直接拒绝。

在 Windows 上，请确保 `npx` 在 `PATH` 中。如果 DSH 无法找到它，请将 `command` 设为 `npx.cmd` 的绝对路径。

在本仓库的源码目录中进行测试时，请从目标项目工作区启动 DSH，或把 `command` 设为 `node` 并传入本仓库 `src/server.js` 的绝对路径。npm 在插件仓库根目录可能优先匹配当前源码包，而不会下载已发布的 CLI。

DSH 使用核心 MCP 工具，不显示 Antigravity 专属控制台与状态侧栏。要使用图形界面、额度面板、模型配置和 DSH 快速接入入口，请继续在 Antigravity 中打开 Codex Conductor 控制台。

官方接入格式参见 [DSH MCP 客户端指南](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/README.md)。

</details>

## 本地测试与项目文档

```bash
npm run check:version
npm run measure:tools
npm test
npm run smoke
npm run doctor
npm run bench
```

- [安全策略 (SECURITY)](../SECURITY.md) · [威胁模型](./threat-model.md) · [贡献指南 (CONTRIBUTING)](../CONTRIBUTING.md) · [更新日志 (CHANGELOG)](../CHANGELOG.md) · [60 秒演示脚本](./demo-script.md) · [MIT 开源协议](../LICENSE)

[![Glama MCP Server](https://glama.ai/mcp/servers/xiangsi-max/antigravity-codex-conductor/badges/score.svg)](https://glama.ai/mcp/servers/xiangsi-max/antigravity-codex-conductor)
[![M8ven Score](https://m8ven.ai/badge/mcp/xiangsi-max-antigravity-codex-conductor-8dyczx)](https://m8ven.ai/mcp/xiangsi-max-antigravity-codex-conductor-8dyczx?s=readme)
