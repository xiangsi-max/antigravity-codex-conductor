[English](../README.md) | [简体中文](./README.zh-CN.md)

# Antigravity × Codex Conductor

[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](../LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node-%3E%3D%2020-339933.svg?logo=node.js&logoColor=white)](../package.json)
[![MCP](https://img.shields.io/badge/Protocol-MCP%20%2B%20MCP%20App-6366f1.svg)](../mcp_config.json)
[![Dual Engine](https://img.shields.io/badge/Engine-app--server%20%2B%20exec-0ea5e9.svg)](#双引擎架构)
[![Official CLI Safe](https://img.shields.io/badge/安全合规-官方协议零封号风险-10b981.svg)](#官方协议支持与合规边界)
[![GitHub Stars](https://img.shields.io/github/stars/xiangsi-max/antigravity-codex-conductor?style=flat&color=38bdf8)](https://github.com/xiangsi-max/antigravity-codex-conductor/stargazers)
[![CI](https://github.com/xiangsi-max/antigravity-codex-conductor/actions/workflows/ci.yml/badge.svg)](https://github.com/xiangsi-max/antigravity-codex-conductor/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/antigravity-codex-conductor?color=cb3837&logo=npm)](https://www.npmjs.com/package/antigravity-codex-conductor)
[![Official MCP Registry](https://img.shields.io/badge/MCP%20Registry-latest-6366f1.svg)](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.xiangsi-max%2Fantigravity-codex-conductor/versions/latest)
[![Glama MCP Server](https://glama.ai/mcp/servers/xiangsi-max/antigravity-codex-conductor/badges/score.svg)](https://glama.ai/mcp/servers/xiangsi-max/antigravity-codex-conductor)

**默认开启 Quota-Saver 省额架构，双 Agent 协同反而更省配额** —— 通过热线程 Prompt Cache 自动复用（`reusedSession`）、轻量只读 `codex_ask` 分层路由至 `fastModel`、`4 KB`（`4,000` 字符上限）精简交接摘要，以及 `17` 个 `visibility: ["app"]` 零 Token 控制台轮询工具，从机制上压缩 Antigravity 与 Codex 的综合消耗。Antigravity 负责总控与验收，Codex 在 `--worktree` 隔离沙箱里落地实现，支持 `codex_rework` 一键打回返工、模型感知 `service_tier` 速度档位（标准 / `Fast` / `Ultrafast`）、**0 运行时依赖**（`Node >= 20`，推荐 22 或 24；36 个 MCP 工具，含内部调用检查器与脱敏会话导出，`codex app-server --stdio` + `codex exec` 双引擎）。

**一行命令安装**：`git clone https://github.com/xiangsi-max/antigravity-codex-conductor.git ~/.gemini/config/plugins/codex-conductor`  
**查看演示**：[实时动态演示与界面预览 →](#demo)

---

## Demo

![Antigravity × Codex Conductor 实时演示](./demo.gif)

> `v0.10.1` 九幕实机界面演示：暗/亮双色总览（服务端缓存与本地压缩拆分 KPI）→ 结构化交叉评审与 `threadDecision` → 一键返工抽屉 → 任务完成态 Diff 快照（`Live` / `Snapshot`）→ 模型切换矩阵与 `service_tier` 速度档位 → 共享简报与线程管控 → 官方协议安全与快照设置。

---

## 界面预览

| 极简右侧实时状态栏（`codex_open_status` · 速度档位、模型快切与共享目标） | 全局控制台（`总览分析` · 缓存/压缩分离 KPI 与共享会话简报） |
| :---: | :---: |
| ![Codex 实时状态侧边栏](./images/sidebar-dark.png) | ![全局分析控制台暗色主题](./images/dashboard-dark.png) |

| 清爽亮色主题（`总览分析` · 本地通道测速、速度档位与 Token 趋势） | 任务历史、线程决策、严格评审与一键返工（`任务与历史`） |
| :---: | :---: |
| ![全局分析控制台亮色主题](./images/dashboard-light.png) | ![任务队列与结构化评审结果](./images/dashboard-review.png) |

| 一键模型切换矩阵、速度档位与通道测速（`模型与通道`） | 共享工作区上下文与持久化线程管控（`线程与会话`） |
| :---: | :---: |
| ![模型源与通道页面](./images/dashboard-providers.png) | ![线程管控页面](./images/dashboard-threads.png) |

---

## `v0.11.1` 更新内容

- **多窗口同步**可读取其他窗口更新的任务、模型、供应商和工作区简报。如果同一项设置已被其他窗口更改，刷新后即可重试。不同字段仍可分别保存。
- **任务结果**会排除未获批准的编辑。如果补丁执行失败且 Git 确认文件没有变化，任务会显示失败。重试成功仍按成功处理。
- **环境诊断**会提示无法读取的数据文件，以及当前 Codex 列表中找不到的已保存模型。Windows 还可自动识别 DeepSeek Harness 桌面版自带的 CLI。
- **MCP 兼容性**保持 19 个核心工具的列表大小为 45,704 字节。控制台列出 36 个工具，共 211 个参数、77,760 字节。更多细节见[更新日志](../CHANGELOG.md)。

### Antigravity → Codex 内部调用检查器与会话导出（v0.11.0）
- **按任务落盘的调用侧车（`src/transcript-export.js`、`src/task-manager.js`、`src/snapshot-builder.js`）**：每次 `codex_ask`、`codex_dispatch`、`codex_resume`、`codex_fork`、`codex_review`、`codex_rework` 与 `codex_ui_rework` 调用都会在任务上记录轻量 `sourceTool`、`invocationFiles`、`hasInvocationTranscript` 元数据，并把完整脱敏调用记录（原始提示词/关键词、关键入参、发送给 Codex 的拼装提示词、引用文件、验收标准、反馈、补充上下文与评审范围）写入 `tasks/<taskId>/invocation.json`。`state.json` 保持紧凑；旧任务无侧车时回退显示 300 字符脱敏 `promptSummary` 并明确提示。
- **控制台与状态侧栏实时可见（`ui/console.js`、`ui/sidebar.js`、`ui/bridge.js`）**：控制台「任务与历史」新增调用工具徽标、提示词关键词预览与搜索高亮、按调用工具筛选、完整「原始调用提示词 / 关键词」与「发送给 Codex 的完整拼装提示词」检查器、批量与会话导出共享且同步的「包含过程事件」复选框、一键复制原始提示词/复制或保存 Markdown 与 JSON（单任务、最多 50 条筛选批量、线程/返工调用链）、「线程与会话」标签页会话复制/保存 Markdown，以及用 Antigravity 打开导出文件（含剪贴板与可选中文本兜底）。保存超过上限时，控制台与状态侧栏会显示本地化错误和一键「不含事件重试」按钮。状态侧栏在 worker 芯片与任务卡上显示实时调用工具胶囊、脱敏提示词预览、快捷「复制 MD」/「保存 MD」及「打开」。
- **控制台专用 `codex_ui_export_transcript`（`src/tool-definitions.js`、`src/tool-handlers.js`）**：支持 `inspect`、`export`、`save` 三种动作（Markdown 或 JSON，可选 `sourceTool` / `query` / `limit` / `includeAssembledPrompt` / `includeEvents`）。MCP 工具总数现为 **36**（19 个核心 + 17 个控制台专用）；非 UI `tools/list` 为 **`45,704 B`**（19 工具），UI `tools/list` 为 **`77,760 B`**（36 工具、211 个文档化参数）。`inspect`/`export` 响应保持 **512 KiB** 上限；`save` 上限为 **16 MiB**（超出时返回 `EXPORT_TOO_LARGE` 且不写文件）。`save` 受 `canInvokeUiMutation()` 保护，仅 MCP Apps UI 客户端可写文件；导出以 `0o700` / `0o600` 权限原子写入 `<dataDir>/exports/*.md|.json`（不回退复制），拒绝符号链接/目录联接路径，并在落盘与导出前脱敏密钥。

### 外部 `codex_ask` 角色标签、系统提示词与推理档位元数据修复（`v0.10.4`）
- **修复外部快问任务显示 `undefined (<provider>)`（`src/task-manager.js`、`src/snapshot-builder.js`）**：修正 `_runExternalAsk` 读取 `roleCfg.roleLabel` 与 `ROLE_PRESETS[roleCfg.role]?.preamble`，避免不传输 `reasoning_effort` 的外部 `/chat/completions` 任务卡片误标推理档位（显式入参仍严格校验），并在读取旧历史记录时自动修复 `undefined (<provider>)` 角色标签。

### 可选外部 Codex CLI 编程通道与模型感知动态推理深度（`v0.10.3`）
- **外部模型源一键开启 Codex CLI 编程通道（`src/external-providers.js`、`src/task-manager.js`、`src/process-control.js`、`ui/console.js`、`ui/sidebar.js`）**：插件内配置的外部 OpenAI 兼容模型源（`<dataDir>/providers.json`）默认保持 Ask-only，支持一键开启 `allowCodexCli: true` 升级为完整 Codex CLI 编程/评审通道（设为默认模型、`codex_dispatch`、`codex_review`、`codex_resume`、`codex_fork`、`codex_rework`）；通过动态 `-c model_providers.cc_ext_<id>.*`（Responses API）按任务注入，不改写 `~/.codex/config.toml` 与 `~/.codex/auth.json`。API Key 仅经子进程环境变量 `CODEX_CONDUCTOR_PROVIDER_API_KEY` 传递（绝不进入 `argv`/状态文件/日志，并从 `app-server` 及非目标进程清除）；按 64 位端点+凭据哈希隔离热线程泳道，对上游错误与回显做密钥脱敏（`redactProviderSecrets`），删除外部源时自动清理并拦截残留默认模型。
- **模型感知动态 `reasoningEffort`（`src/validate.js`、`src/task-manager.js`、`ui/console.js`）**：移除固定的 4 档枚举限制，改用安全动态校验 `normalizeReasoningEffort()`，完整支持各模型声明的推理深度（如 `low`..`xhigh`、`max`、`ultra`、`persistent` 等）。控制台推理深度下拉随所选模型实时匹配，执行期同步按模型能力校验（显式非法挡位启动前拦截，已保存不兼容偏好自动降级为模型默认并记录告警事件）。
- **保持零依赖与体积红线**：非 UI `tools/list` 为 **`45,704 B`**（19 工具，对比 `v0.8.0` 基线 `76,774 B` 减少 **40.5%**，距 `52,000 B` 上限余量 `6,296 B`）；UI 为 **`77,760 B`**（36 工具、211 个文档化参数）。

### 暗色下拉对比度、按通道热线程隔离、省额预算与运行时加固（`v0.10.2`）
- **暗色主题原生 `<select>` 下拉修复与桥接安全（`src/ui-builder.js`、`ui/console.css`、`ui/sidebar.css`、`ui/bridge.js`）**：通过 `<meta name="color-scheme" content="dark light" />`、`document.documentElement.style.colorScheme` 宿主主题同步以及不透明下拉菜单 Token 修复 Antigravity 暗色模式下模型/推理深度/通道/速度档位下拉白底白字问题；新增 `postMessage` 的 `event.source === window.parent` 校验与 SEP-1865 `ui/open-link` 外链打开支持。
- **按 `(sandbox, provider)` 分泳道管理热线程（`src/shared-session.js`、`src/task-manager.js`）**：工作区热线程按 `(sandbox, provider)` 独立隔离（`activeThreads`），只读 `codex_ask` 与可写 `codex_dispatch` 或不同通道切换不再互相覆盖热线程槽位；`autoApprove`/`profile` 任务不再污染默认复用槽。
- **统一 Quota-Saver 预算与 `tools/list` 体积瘦身（`src/tool-handlers.js`、`src/snapshot-builder.js`、`src/tool-definitions.js`）**：所有模型可见任务工具统一执行 4 KB 消息上限、精简评审摘要、600 字符列表预览与 `codex_status` 紧凑事件流（`codex_ui_snapshot` 保持完整数据）；非 UI `tools/list` 从 `51,839 B` 降至 **`45,186 B`**（对比 `v0.8.0` 基线 `76,774 B` 减少 **41.1%**；UI 为 **`70,089 B`** / 33 工具）。
- **进程树、并发调度与跨进程落盘加固（`src/process-control.js`、`src/task-scheduler.js`、`src/file-lock.js`、`src/external-providers.js`、`src/telemetry.js`）**：外部 `codex_ask` 纳入统一 `TaskScheduler` 并支持 `AbortSignal` 取消在途 HTTP 请求；拆出 POSIX 独立进程组清理与停机静默排空（1.5 秒升级 `SIGKILL`）；复用带重试的 `atomicWriteFileSync` 并为 `providers.json`（含 `configRevision` 防 ping 覆盖）和 `telemetry.jsonl` 增加跨进程文件锁。

### 多实例活跃任务保护、`safetyAudit` 清理与 Windows 基准门禁（`v0.10.1`）
- **多实例启动不误杀活跃任务（`src/store.js`、`test/multi-instance.test.js`）**：`reconcileStaleTasks()` 改为跳过仍存活的对端 Conductor 进程所持有的 `running` / 准备期 / `queued` 任务及存活子进程任务，防止共享 `dataDir` 启动新实例时将活跃任务永久标成 `interrupted`。
- **正式移除 `safetyAudit` 废弃旧键（`src/snapshot-builder.js`、`ui/console.js`）**：按计划删除 `zeroCookieOrSessionAccess`、`zeroCredentialExfiltration`、`localOnlyStorage` 旧别名，规范策略字段统一位于 `safetyPolicy`。
- **Windows CI 基准门禁与实测体积对齐（`scripts/measure-store.mjs`、`.github/workflows/ci.yml`）**：CI 基准门禁扩展至 `ubuntu-latest` + `windows-latest`（Windows 延迟落盘上限 `120 µs/evt`，全平台统一严格限制调用方 CPU 合并开销 ≤ `56.772 µs/evt`）。

### 严格评审、并发调度安全、多实例锁、可选 Diff 快照与口径透明（`v0.10.0`）
- **严格结构化评审与覆盖率门禁（`src/review-engine.js`）**：`codex_review` 对非 Git 目录及无效 `baseBranch` / `commitSha` 直接返回结构化 `ReviewError`（不再静默回退为空 diff 或未提交变更）；按提交审查改用 `git show --format= --patch`（空提交与无补丁合并提交不再误计为补丁）；Diff 截断严格按 UTF-8 码点对齐不产生 `\uFFFD`；输出 `reviewCoverage.status`（`full` | `truncated` | `binary_only` | `partial_binary` | `partial_untracked` | `empty` | `untracked_only`）与 `reviewAcceptance`（`eligible` 表示结果有效且覆盖完整，`approved` 还要求结论为 `approve`）；严格按 `STRUCTURED_REVIEW_SCHEMA` 校验评审输出，非法 JSON 直接标 `failed` 并禁止被 `codex_rework` 引用。
- **统一并发池与防取消竞态调度（`src/task-scheduler.js`）**：`dispatch`/`ask`/`resume`/`fork`/`review`/`rework` 共享同一全局并发池（默认 `4`）；同仓写队列排队以及跨进程等锁期间均不占用全局槽位；取消排队、等锁或准备中的任务保证绝不延迟拉起 `codex exec`；资源与写锁仅在确认子进程退出并落盘终态后释放。
- **多实例并发安全（`src/file-lock.js`、`src/store.js`、`src/shared-session.js`）**：基于原子 `wx` 锁文件 + 同主机死 PID 回收（绝不抢占活跃任务锁），在共享 `dataDir` 时支持设置按字段合并、任务终态单调不回退、删除墓碑防复活及 `ECONFLICT` 乐观冲突检测（`expectedSettingsVersion` / `expectedBriefRevision`）；对同一 Git worktree 跨进程、跨 `dataDir` 自动串行化写锁，同时独立 linked worktree 并行不阻塞。
- **可选任务完成态 Diff 快照（`saveDiffSnapshots`、`diffSource: "live" | "snapshot"`）**：默认关闭（`saveDiffSnapshots: false`），可通过设置或 `CODEX_CONDUCTOR_SAVE_DIFF_SNAPSHOTS=1` 开启，在写锁释放前落盘 32 KiB 预算的 `tasks/<taskId>/diff-snapshot.json`（不写入 `state.json` 与 `telemetry.jsonl`，清理/裁剪任务时自动删除）。`codex_status` 与控制台明确区分 `live`（标注当前工作区与 `readAt`，worktree 已删时不回退主仓）与 `snapshot`（缺失时标明原因、不静默降级）。
- **线程复用透明化与统计口径分离**：每个任务返回结构化 `threadDecision`（`mode`、`outcome`、`reasons[]`、`explanation`），严格区分 `briefShared`（仅注入共享简报）与 `reusedSession`（真正复用线程）。总览 KPI 卡片将服务端实测 Prompt Cache 命中率（未上报显式显示 `未知`，`inputTokens = 0` 显示 `—`）与本地 4 KB 交接裁剪估算（`已压缩字符 · 约估算 tok（本地）`）拆开展示，不再相加。
- **零依赖模块化拆分**：拆出 `src/review-engine.js`、`src/task-scheduler.js`、`src/file-lock.js`、`src/tool-definitions.js`、`src/snapshot-builder.js` 与 `src/tool-handlers.js`，保持 0 运行时依赖，非 UI `tools/list` 严守 52,000 字节上限（`v0.10.0` 为 **51,839 字节**，`v0.10.3` 为 **45,723 字节 / 19 工具**；UI 为 **71,389 字节 / 33 工具**，共 191 个文档化参数）。

## `v0.9.0` 重点更新回顾

### 稳定性加固、持久化写合并、`tools/list` 能力过滤与威胁模型（`v0.9.0`）
- **`tools/list` 按能力过滤（`v0.9.0` 历史测量值）**：`v0.9.0` 中，未声明 `io.modelcontextprotocol/ui` 扩展的客户端仅收到 19 个核心工具（**51,383 字节**，对比 `v0.8.0` 基线 **76,774 字节**减少 33.1%）；UI 客户端收到全部 33 个工具（76,936 字节）。当前工作区测量值为 **45,704 字节 / 19 个非 UI 工具**（对比该基线减少 40.5%）与 **77,760 字节 / 36 个 UI 工具**（17 个控制台专用）。设置 `CODEX_CONDUCTOR_EXPOSE_ALL_TOOLS=1` 可对 Glama 等检查器全量暴露。
- **定长窗口持久化写合并与紧凑 `state.json`**：非终态任务更新按 400 ms 定长窗口合并落盘（设 `CODEX_CONDUCTOR_SAVE_DELAY_MS=0` 可回滚为每次同步写）；进入终态（`completed`/`failed`/`cancelled`/`interrupted`）、终态完整记录提交及 EOF/退出钩子立即同步 flush，磁盘写失败时按指数退避（400 ms → 30 s）重试并在 `codex_doctor` 告警。200 任务 × 60 事件实测（`docs/bench/`）：`state.json` 体积 **4.34 MB → 3.10 MB**（−28.6%）；单窗口内 1,000 事件落盘 **1,000 次 → 1 次**（含延迟落盘在内的总同步阻塞 **18.92 µs/事件**，调用循环 **5.35 µs/事件**，对比 `v0.8.0` **30,875 µs/事件**）；稳态持续流式输出 **2.24 次/秒**（≤2.5 次/秒定长上限）；终态单次立即同步 flush **14.15 ms**。
- **2 MB 日志轮转与有界尾部读**：`events.jsonl` 与 `stderr.log` 超 2 MB 自动轮转至 `.1`（可由 `CODEX_CONDUCTOR_LOG_MAX_BYTES` 覆写，Windows 连续轮转不报错）；`readStderr` 与 `readEvents`（默认返回最新 500 条）均走有界尾部读，避免整文件 OOM。
- **实测/声明分离体检、参数校验与安全文档**：`codex_doctor` 与 CLI `--doctor` 共用 `formatSafetyLines`，将实测字段（`safetyAudit`：`officialCliOnly`、`binaryProvenance`、`provenanceVerified`、`shellFallback`）与声明策略（`safetyPolicy`）解耦。新增 `src/validate.js`（shell fallback provider 注入防护 + 基于 `inputSchema` 的参数类型/约束校验）、`app-server` 8 KB 脱敏 stderr 环形缓冲、`--uninstall` 目标目录防误删保护、stdio 异常 `-32603` 错误响应，以及 [SECURITY.md](../SECURITY.md) 与 [威胁模型](./threat-model.md)。
- **Node.js `>= 20`（推荐 22 或 24）**：放弃已 EOL 的 Node 18，CI 覆盖 Ubuntu / macOS / Windows × Node 20 / 22 / 24。

## `v0.8.0` 重点功能回顾

### 验收一键返工、模型感知 `service_tier` 速度档位与静默更新检查（`v0.8.0`）
- **验收打回一键返工闭环（`codex_rework` + `codex_ui_rework`）**：评审不通过时无需手工拼 Prompt，传入 `taskId` 与结构化 `findings` / 自由文本 `feedback`（或 `reviewTaskId` 自动拉取评审意见），即可自动组装含原目标、问题清单与自测要求的返工指令并续跑原线程；返工轮次（`reworkRound`）与每轮意见历史（`reworkHistory`）持久化落盘；对运行中/已取消/无线程任务返回明确 `isError: true`。控制台任务详情与评审卡片内均内置可编辑「打回返工」抽屉。
- **模型感知 `service_tier` 速度档位**：`AppServerClient.listModels` 自动解析每个模型的 `serviceTiers` 与 `defaultServiceTier`；支持在设置 / `codex_set_model` / 控制台与侧边栏下拉配置全局默认档位，并在 `codex_dispatch`、`codex_ask`、`codex_resume`、`codex_fork`、`codex_review`、`codex_rework` 中按次覆写（`fast` 自动映射至 `priority`）。显式传入非法或当前模型不支持的档位会在本地拦截报错并列出可用档位；全局默认遇到不兼容模型时显式降级为标准档并在返回文本与界面清晰提示。
- **非打扰静默更新检查**：启动时异步请求 GitHub Releases 最新版本，6 小时结果缓存于 `<dataDir>/update-check.json`，断网或限流静默失败零阻塞；有新版时在 Console/Sidebar 顶部显示一条可关闭提示，`codex_doctor` 与 `--doctor` 附带当前/最新版本对比；设置 `CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK=1` 可完全关闭。
- **33 个 MCP 工具（19 个模型可见 + 14 个控制台专用）**：延续 Glama TDQS 四段结构化描述与精确 `annotations` 标注（`title` 33/33、`openWorldHint: true` 11 个联网工具、`destructiveHint: true` 14 个变更工具）。

### `v0.7.1`–`v0.7.2` 工具定义质量升级与官方分发上线
- **原有 31 个 MCP 工具在 [Glama TDQS](https://glama.ai/mcp/servers/xiangsi-max/antigravity-codex-conductor) 达成全 A 级（`v0.7.2` 平均 4.7/5）**，并已全量收录至 [`npm`](https://www.npmjs.com/package/antigravity-codex-conductor) 与 [Official MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.xiangsi-max%2Fantigravity-codex-conductor/versions/latest)（`io.github.xiangsi-max/antigravity-codex-conductor`）。

### 共享会话连续性 & 插件内一键模型切换
- **需求与共识自动共享（`SharedSessionStore` + `codex_sync_context`）**：Antigravity 自动同步工作区目标、已达成架构决策与约束，在调起 Codex 时自动注入 `[Shared Antigravity × Codex Session Context]`，也可在总览页「共享会话简报」卡片内直接编辑，确保 Codex 始终清楚最新要求。
- **热线程自动接力（`reusedSession`）**：同工作区且兼容的续跑任务自动复用已有 `codexThreadId`（`codex exec resume`），避免每次重新冷启动读全仓。
- **插件内直选模型与推理深度（`codex_set_model`）**：无需改配置文件，直接在侧边栏顶部、全局控制台双层操控栏或「模型与通道」交互矩阵（`✓ 当前默认` / `⚡ 设为快问`）一键切换默认模型、快问模型与推理深度。

### 为什么双引擎协作反而更省额度？（省额模式 Quota-Saver）
默认开启 `quotaSaverMode: true`，需要明确的是：**Quota-Saver 节省的是重复发送的上下文 Token 并提高 Prompt Cache 命中率，而非改变模型 Token 单价**：
1. **热线程 Prompt Cache 复用（`reusedSession`）与透明统计口径**：复用工作区线程让相同前缀触发服务端缓存命中；每个任务均返回结构化 `threadDecision`（说明为何复用或强制隔离），并将 `briefShared`（仅注入共享简报）与 `reusedSession`（真正线程续跑）区分统计。总览页「省额与缓存效率」KPI 卡片口径如下：
   - **服务端 Prompt Cache 命中率（`providerUsage.cacheHitRate`）**：严格基于 **Codex CLI / 服务端返回的 usage 字段**（`usage.cachedInputTokens`、`usage.inputTokens`）计算；未上报 usage 时显式展示 `未知`，`inputTokens === 0` 时展示 `—`。
   - **本地交接裁剪估算（`handoffCompression`）**：单独展示 `4 KB` 交接裁剪字符数与本地启发式估算（`字符数 ÷ 4`），**界面不与服务端 `cachedInputTokens` 相加**；JSON 中的旧字段 `estimatedTokensSaved` 仅保留作向后兼容。
2. **分层模型路由（`fastModel`）**：轻量只读检查（`codex_ask`）自动路由至更省的快问模型（如 DeepSeek 或 mini 系列），把高配模型额度留给重构与代码审查。
3. **4 KB 精简交接摘要（`COMPACT_HANDOFF_CHARS = 4000`）**：自动压缩回传 Antigravity 对话上下文的交接长度，降低主控上下文膨胀。
4. **0 Token 控制台刷新**：所有侧边栏与控制台轮询均走 `visibility: ["app"]` 专用通道（`codex_ui_*`），不消耗任何大模型 Token（且对非 UI 客户端的 `tools/list` 自动隐藏，UI 响应体积由 77,760 字节降至 45,704 字节，对比 `v0.8.0` 基线 76,774 字节下降 40.5%）。

### 官方协议支持与合规边界
- **100% 官方协议**：仅调用官方 Codex CLI 子命令（`codex exec`、`codex app-server --stdio`）及用户显式配置的 API 地址。
- **实测体检与策略声明分离**：`codex_doctor` 与 `npm run doctor` 区分实测字段（`safetyAudit`：`officialCliOnly`、`binaryProvenance`、`provenanceVerified`、`shellFallback`）与声明策略（`safetyPolicy`：`noCookieOrSessionAccess`、`noCredentialExfiltration`、`localOnlyStorage`）。
- **严格凭据边界**：仅读取 `~/.codex/config.toml`、`~/.codex/auth.json` 与 `OPENAI_API_KEY` 以识别通道配置与认证是否存在；凭据值绝不返回客户端、不写日志、不外发。外部 API Key 仅存于本地 `<dataDir>/providers.json`（POSIX `0o600`）并脱敏展示，仅发往其自身配置的 `baseUrl`。详见 [SECURITY.md](../SECURITY.md) 与 [威胁模型](./threat-model.md)。

---

## 对比直接运行 `codex exec --worktree` + 手写评审 Prompt

如果你已经在终端里直接使用 `codex exec --worktree` 并手写评审提示词，Codex Conductor 在官方 CLI 之上提供六项结构化工程能力：

| 场景 | 直接 `codex exec --worktree` + 手写 Prompt | **Antigravity × Codex Conductor** |
| :--- | :--- | :--- |
| **跨模型结构化评审** | 手写自由文本 Prompt，严重度/文件/行号格式不统一，需人工逐行整理 | `codex_review({ cwd, mode: "structured" })` 自动挂载 `--output-schema`，返回结构化 `{ verdict, riskLevel, findings[] }` 并附带任务前后 Git Delta |
| **验收打回返工闭环** | 手工查找线程 ID、粘贴评审意见再运行 `codex exec resume` | `codex_rework({ taskId, reviewTaskId, feedback })`（或界面一键 `codex_ui_rework`）自动拼装原目标与编号问题列表并续跑原线程，持久化 `reworkRound` 与 `reworkHistory` |
| **热线程复用与共享简报** | 每次命令行启动都是冷上下文，需重复贴目标与约束 | `codex_sync_context({ action: "update", goal, constraints })` 自动注入 `[Shared Antigravity × Codex Session Context]` 并接力兼容工作区热线程（`reusedSession: true`） |
| **4 KB 交接压缩** | 冗长终端日志与完整 diff 直接灌入上层模型上下文窗口 | `quotaSaverMode: true` 将交接文本字段（`lastMessage` 与压缩后的 `reviewResult`）限制在 `4,000` 字符以内（`COMPACT_HANDOFF_CHARS`），任务日志与 `gitDelta` 元数据持久化落盘，并可按需通过 `codex_status({ taskId, includeDiff: true })` 生成 32 KiB 预算的当前工作区 Diff |
| **MCP App 控制台与侧栏** | 纯终端输出，切换模型/通道需手改 `config.toml` | `codex_open_console` 与 `codex_open_status` 提供实时进度、Diff 查看、调用检查器与会话导出、一键切换模型/通道/速度档位，并通过 17 个 `visibility: ["app"]` 工具实现零 Token 轮询 |
| **内部调用检查器与会话导出** | 仅终端回滚输出，需手工复制提示词或日志 | 每个任务记录调用工具与脱敏原始/拼装提示词侧车；控制台、侧栏、线程/返工调用链、线程会话及专用 `codex_ui_export_transcript` 提供关键词搜索、工具筛选、一键复制/保存 Markdown 与 JSON 及在 Antigravity 打开文件 |

## 能力对比：为什么选择 Codex Conductor `v0.11.1`？

| 维度 | **Codex Conductor `v0.11.1`** | [`agy-whip-codex`](https://github.com/kingrichsound/agy-whip-codex) | 直接使用 Codex CLI | 普通单 Worker MCP 包装器 |
| :--- | :--- | :--- | :--- | :--- |
| **Antigravity 原生插件** | 内置 `plugin.json`、`hooks.json` 与 Skills，零配置自动发现 | Antigravity 原生监工插件，支持零打扰隐身模式 | 无 | 需手动改 `mcp_config.json` 并复制规则 |
| **Quota-Saver 省额架构** | 按泳道热线程缓存复用 + `fastModel` 分层路由 + `4 KB` 交接压缩 + 按能力过滤 `tools/list`（非 UI `45,704 B`）+ 实时省额 KPI | 侧重任务书派发与监工验收流程 | 需手工控制 | 每次全量重复发上下文 |
| **共享上下文与协作** | 按工作区持久化目标/决策/约束简报 + 自动热线程接力 | 协作黑板（置顶契约 + 异步留言） | 各自隔离上下文 | 单次提示词无状态 |
| **验收打回返工闭环** | `codex_rework` + `codex_ui_rework` + 评审结果可编辑返工抽屉 + 轮次历史落盘 | 一键「抽鞭子」打回返工闭环 | 人工 `codex exec resume` | 需人工重新拼 Prompt |
| **`service_tier` 速度档位** | 模型感知本地校验（`fast` 映射 `priority`、`ultrafast`、`flex`）+ 不兼容全局默认降级提示 + UI 切换 | 原生 `service_tier` 速度档位选择 | `-c service_tier=...` 参数 | 较少暴露 |
| **执行引擎与任务运行** | 双引擎：常驻 `codex app-server --stdio` **+** 隔离 `codex exec`（`--worktree` 真并发 + 同仓写锁） | 抗热重载独立 Runner + 本地 CLI / app-server 集成 | 纯命令行调用 | 仅 `app-server` 或仅 `exec` |
| **多通道与外部模型路由** | `~/.codex/config.toml` 多通道切换 + 插件内可选外部 Codex CLI 通道（`allowCodexCli`，只读 `config.toml`、env 隔离密钥）+ 外部 `codex_ask` 路由 + TCP `ms` 测速 | 官方本地 Codex CLI / Desktop 集成 | 手动传参 | 偏重官方客户端登录 |
| **跨模型评审与 Diff 审计** | 专属 `codex_review`（`--output-schema`）+ 行级漏洞表 + 任务前后 Git Delta 精准审计 | 多轮 Markdown 评估与 Diff 查看 | 人工写提示词 | 仅通用只读问答文本 |
| **静默更新检查** | 6 小时缓存非阻塞 GitHub Releases 检查 + 顶部提示条 + `--doctor` 版本对比（可 env 彻底关闭） | 内置静默更新检查 | 手动 `codex update` | 较少内置 |
| **分发与运行时依赖** | **0 npm 运行时依赖**（`Node >= 20`），npm `npx`、官方 MCP Registry、威胁模型与 Glama 全 A 收录（36 工具） | GitHub 插件安装 | 原生二进制 | 前端通常需编译构建 |

---

## 双引擎架构

```mermaid
flowchart LR
  U[用户] --> AGY[Antigravity 总控]
  AGY -->|MCP stdio · 36 个工具| MCP[Codex Conductor MCP Server]
  MCP <-->|共享简报 + 多实例文件锁| SESS[TaskStore + SharedSessionStore]
  MCP <-->|常驻 JSON-RPC| APP[codex app-server --stdio]
  APP -->|5h/周额度 · 模型矩阵 · 速度档位| UI[状态侧边栏 + 6 标签控制台]
  MCP -->|同仓写锁 或 --worktree + 返工| EXEC[codex exec --json Worker]
  MCP -->|快问分层路由 / provider/model| EXT[DeepSeek / OpenRouter / Ollama]
  EXEC -->|严格结构化评审 + Diff 快照| AUD[覆盖率门禁 + 分离口径统计]
```

---

## 快速安装

### 环境要求
1. **Node.js `>= 20`**（推荐 **22 或 24**；`v0.9.0` 起放弃已停止维护的 Node 18）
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

## MCP 工具与界面一览（共 36 个工具）

### 模型可调用工具（19 个）
| 工具名 | 作用 |
| :--- | :--- |
| `codex_doctor` | 全面体检 Codex 二进制、双引擎能力、`safetyAudit` 合规核验、缓存版本更新对比、Git、鉴权、中转延迟与设置 |
| `codex_set_collab_mode` | 开启或关闭「双 Agent 协作模式」（关闭即 Antigravity 单兵模式） |
| `codex_set_provider` | 切换持久化的默认 Codex `model_provider`（如 `magpie`、`custom` 或 `auto` 沿用 Codex CLI 配置） |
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

### 控制台专用工具（17 个，`visibility: ["app"]`，零 Token 消耗）
> 声明了 `io.modelcontextprotocol/ui` 扩展的客户端可见全部 36 个工具（77,760 字节）。其他客户端可见 19 个核心工具（45,704 字节，比 `v0.8.0` 的 76,774 字节减少 40.5%）。运行 `npm run measure:tools` 可测量当前构建。设置 `CODEX_CONDUCTOR_EXPOSE_ALL_TOOLS=1` 可对所有客户端列出全部 36 个工具。

- `codex_ui_snapshot`、`codex_ui_cancel_task`、`codex_ui_clear_finished`、`codex_ui_set_provider`、`codex_ui_set_collab_mode`、`codex_ui_set_model`、`codex_ui_rework`、`codex_ui_session`、`codex_ui_update_settings`、`codex_ui_check_updates`、`codex_ui_clear_telemetry`、`codex_ui_quota`、`codex_ui_models`、`codex_ui_providers`、`codex_ui_threads`、`codex_ui_dsh_setup`、`codex_ui_export_transcript`

---

## 内部调用检查器与会话导出

每次 Antigravity → Codex 调用（`codex_ask`、`codex_dispatch`、`codex_resume`、`codex_fork`、`codex_review`、`codex_rework`、`codex_ui_rework`）都会记录 Antigravity 实际发送的提示词与 Codex 返回结果，无需手工翻日志即可核对调用并导出会话：

- **紧凑任务元数据 + 每任务侧车**：`state.json` 仅保存 `sourceTool`、`invocationFiles`（最多 12 个）、`hasInvocationTranscript` 与脱敏的 300 字符 `promptSummary`；完整脱敏记录保存在 `<dataDir>/tasks/<taskId>/invocation.json`（原始提示词/关键词、关键入参、发送给 Codex 的拼装提示词、引用文件、验收标准、反馈、补充上下文与评审范围；单个提示词上限 64K 字符，侧车上限 1.5 MiB）。没有侧车的旧任务会显示 300 字符摘要并提示为旧任务。
- **控制台「任务与历史」**：调用工具徽标、带搜索高亮的提示词关键词预览、调用工具筛选、完整「原始调用提示词 / 关键词」与「发送给 Codex 的完整拼装提示词」检查器、复制原始提示词、复制/保存 Markdown 与 JSON（单任务或最多 50 条筛选批量）、线程/返工调用链导出（聚合 `parentTaskId`、`reworkRootTaskId`、`reworkHistory` 与共享 `codexThreadId`）、紧凑的「包含过程事件」复选框（默认开启，与「线程与会话」同步），并可在 Antigravity 中直接打开导出的文件。若保存超过 16 MiB 上限，服务端返回 `EXPORT_TOO_LARGE`，界面会显示本地化错误及一键「不含事件重试」按钮，以 `includeEvents: false` 重试完全相同的请求。
- **控制台「线程与会话」标签页**：**复制会话 (n)** 一键复制同一工作区会话下最多 50 个任务的脱敏 Markdown 记录到剪贴板，**保存会话 (n)** 将同一份 Markdown 记录保存到本地文件，会话表头旁的「包含过程事件」复选框与「任务与历史」保持同步。
- **状态侧栏**：worker 芯片与任务卡显示实时调用工具胶囊、脱敏提示词预览，支持快捷「复制 MD」/「保存 MD」、「打开」已保存文件，以及保存过大时的本地化「不含事件重试」按钮。
- **控制台专用 `codex_ui_export_transcript`**：支持 `action: "inspect" | "export" | "save"`，可选 `taskId` / `taskIds`（1–50）、`format: "markdown" | "json"`、`includeAssembledPrompt`、`includeEvents`、`sourceTool`、`query` 与 `limit`（1–50）。`inspect` 返回单任务调用记录与有时间/体积上限的时间线（最多 500 条 / 512 KiB）；`export` 返回脱敏文本（上限 512 KiB）；`save` 原子写入 `<dataDir>/exports/codex-transcript-<timestamp>-<hint>-<rand>.md|.json`（上限 16 MiB，超出返回结构化 `EXPORT_TOO_LARGE` 且不写任何文件），并受 `canInvokeUiMutation()` 限制，仅 MCP Apps UI 客户端可写导出文件。
- **密钥脱敏与私有存储**：Bearer Token、`sk-` / GitHub / AWS / Google 令牌族、PEM 私钥、URL 查询串凭据与 API Key 赋值会在写入 `invocation.json`、返回 inspect/export、渲染 Markdown/JSON 及保存导出前统一脱敏。导出目录权限为 `0o700`、文件为 `0o600`，采用原子写入且不回退复制，并拒绝符号链接/目录联接路径。详见 [威胁模型](./threat-model.md)。

---

## 环境变量说明

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `CODEX_PATH` | 自动探测 | 显式指定 `codex` / `codex.exe` / `.cmd` shim 路径 |
| `CODEX_IDLE_TIMEOUT_MS` | `300000` (5 分钟) | 基于活跃度的空闲超时；收到任何输出即重置计时（`0` 不超时） |
| `CODEX_EPHEMERAL` | `0` | 设为 `1` 时默认传递 `--ephemeral` |
| `CODEX_TELEMETRY` | `1` | 设为 `0` 时关闭 `<dataDir>/telemetry.jsonl`（`PLUGIN_DATA/telemetry.jsonl`）本地统计 |
| `CODEX_TELEMETRY_CONTENT` | `1` | 设为 `0` 时从本地统计日志中脱敏任务标题 |
| `CODEX_OPEN_WORLD_HINT` | `1` | 13 个联网/外部调用工具默认声明 `openWorldHint: true`；设为 `0` / `false` / `no` 可在严格沙箱客户端下强制全部声明为 `false` |
| `CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK` | `0` | 设为 `1`、`true`、`yes` 或 `on` 可彻底关闭自动与手动 GitHub Releases 更新检查（默认可在控制台设置 `0–168` 小时定时检查，默认 `6` 小时） |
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

**和直接用 Codex CLI 有什么区别？**

Codex Conductor 是原生 Antigravity MCP 插件，提供 36 个工具、`hooks.json` 中的协作开关，以及 MCP App 侧栏和六标签页控制台。在此基础上，它通过 `SharedSessionStore` 和热线程自动恢复提供按工作区共享的目标、决策与约束简报，支持并行 `--worktree` worker 与同仓原地写任务的写锁串行化，执行 Git Delta 前后审计，提供结构化跨模型 `codex_review`、一键验收返工（`codex_rework` + `codex_ui_rework`）、脱敏内部调用检查与 Markdown/JSON 会话导出（控制台、侧栏、线程/返工调用链、线程会话及 `codex_ui_export_transcript`）、模型感知 `service_tier` 速度档位、界面一键切换模型与 provider、可配置定时间隔与手动触发的 GitHub Releases 更新检查、一键自动配置 DSH 接入，以及省额模式（Quota-Saver），包括 `fastModel`、热缓存复用、4,000 字符精简交接和零 Token 的 `visibility: ["app"]` 界面轮询。

**需要什么账号或订阅？**

支持以下三种路径。

- 使用官方 `codex login` 登录 OpenAI/ChatGPT Codex 账号。通过 `codex app-server` 可读取官方 5 小时与每周额度。
- 使用 `OPENAI_API_KEY` 或 `~/.codex/auth.json` 中的 OpenAI API Key 直接调用。
- 在 `~/.codex/config.toml` 中配置第三方 relay 或自定义 `model_provider`，例如 Magpie、CC Switch 或其他 OpenAI 兼容 relay。这条路径不需要官方 Codex 账号。官方额度仪表盘需要官方认证。如果 relay 不支持 `--output-schema`，请使用 `codex_review(mode="uncommitted")` 或 `codex_dispatch(role="reviewer")`。此外，也可以在界面中为 `codex_ask` 配置 DeepSeek、OpenRouter、Ollama 等可选的 OpenAI 兼容外部端点。

控制台会把「自动」显示为 Codex CLI 实际解析到的通道，例如未配置自定义 `model_provider` 时显示 `自动 → openai`。如果旧的 `config.toml` 仍选中某个自定义中转，可直接在控制台或侧栏选择 **OpenAI（官方内置）**，无需修改该文件，Conductor 后续启动 Codex 时会显式改用官方通道。

**Windows 支持情况如何？**

Windows 是一等 CI 测试目标，与 `ubuntu-latest`、`macos-latest` 一起覆盖 Node 20、22 和 24。内置处理会在 `PATH`、npm `.cmd` shim、WindowsApps Store 安装以及 `~/.codex/.sandbox-bin/codex.exe` 中解析 Codex，并在可能时解包 `.exe` 目标以避免 shell 回退。它使用 `taskkill /PID ... /T /F` 取消进程树，在 `win32` 上对项目路径执行不区分大小写的规范化，为本地 relay 自动加入回环 `NO_PROXY`，在 Windows 上安全执行 `.1` 日志连续轮转，并通过 `node scripts/install.mjs` 支持安全原地升级与带防误删校验的 `--uninstall`。Windows 沙箱中的 Codex worker 执行仍受 Codex CLI 自身的操作系统沙箱规则约束。

**数据会不会离开本机？API Key 怎么存？**

插件没有运行时依赖，没有自有云后端，也不会向作者或任何第三方服务器发送遥测。任务、设置、共享简报、按任务脱敏调用侧车（`tasks/<taskId>/invocation.json`）、导出的会话文件（`exports/*.md|.json`）、更新检查缓存（`update-check.json`）和可选的本地遥测（`telemetry.jsonl`，可用 `CODEX_TELEMETRY=0` 禁用）都保存在本地 `PLUGIN_DATA`，默认目录为 `~/.gemini/codex-conductor-data`。

插件的网络出口严格限定为：（1）可选、非阻塞的 GitHub Releases 最新版本查询（`GET https://api.github.com/repos/xiangsi-max/antigravity-codex-conductor/releases/latest`，6 小时缓存、4 秒超时，设置 `CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK=1` 彻底关闭），（2）你显式配置并启用/测速的外部 OpenAI 兼容端点（`providers.json`），（3）本地回环 TCP 延迟探测（`127.0.0.1`），以及（4）所拉起 Codex CLI 进程自身的网络访问。完整源码核对清单见 [威胁模型](./threat-model.md)。

`~/.codex/config.toml`、`~/.codex/auth.json` 与 `OPENAI_API_KEY` 仅用于探测通道元数据与认证是否存在，凭据值绝不返回客户端、不写日志、不外发。通过 Conductor 界面填写的可选外部 provider API Key 保存在本地 `<dataDir>/providers.json`（POSIX `0o600`，Windows 继承用户目录默认 ACL），在界面和工具输出中始终以 `sk-***xxxx` 掩码显示，仅发往该 provider 自身的 `baseUrl`。调用侧车与导出的会话会在落盘、响应和导出前对 Bearer Token、API Key 赋值、私钥、令牌族与查询串凭据做脱敏；该规则为尽力而为，无法保证识别自由文本提示词中任意粘贴的其他机密信息。

**适合谁用，不适合谁用？**

适合同时使用 Antigravity 和 OpenAI Codex CLI 的开发者，无论使用官方账号、API Key，还是 Magpie、CC Switch 等 relay，并且需要共享工作区上下文、多 worker `--worktree` 委派、独立的跨模型审查和 IDE 内状态与控制台界面。

如果你只想单独使用 Antigravity 或保持协作模式为 `OFF`，偏好在终端直接运行独立 Codex CLI 而不使用 MCP 编排，或者环境无法安装 Node.js `>= 20` 或 Codex CLI，就不适合使用本插件。

---

## 可选接入 DeepSeek Harness (DSH)

在 Windows 上，插件会先检查 `DSH_CLI_PATH` 和 `PATH`。未指定路径且找不到命令时，会从已注册的 DeepSeek Harness 桌面版安装目录查找自带的 `dsh.cmd`。如果显式指定了无效的路径，插件会提示修正。

本项目主要面向 Antigravity 用户，提供原生控制台、侧栏、协作开关和 MCP App 界面。也可以在 DSH 中通过官方 `@deepseek-ai/dsh-mcp-client` 使用同一 Codex Conductor 包。DSH 会启动独立的本地 MCP 服务进程，同一操作系统用户下可以共用 Codex CLI 安装和登录。

**一键自动配置（推荐）：** 打开 Antigravity 控制台的 **「接入 DSH」** 标签页。Conductor 会自动检测本机 `dsh` 版本及已有 profile（如 `desktop`、`tui`、`web`、`acp`），支持单选或多选批量配置，默认像 Antigravity 一样直连本地已安装的 `node` + `src/server.js`（秒开、离线可用，也可在界面一键切换为 `npx -y antigravity-codex-conductor`），自动安装匹配版本的 `@deepseek-ai/dsh-mcp-client@<dsh-version>`，以受控标记块安全写入 `cordis.patch.yml`（写入前自动生成 `.bak-codex-conductor` 备份，完全保留现有 Magpie/通道配置），对非桌面端 profile 自动执行 `dsh --dump-config` 校验，并支持一键仅移除本插件受控配置块。

**手动配置兜底：** 先在 DSH 使用的 profile 中安装 MCP 客户端。DSH 会校验客户端与运行时的兼容性，请将包版本与 `dsh --version` 的输出保持一致：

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

---

## 本地测试与项目文档

```bash
npm run check:version
npm test
npm run smoke
npm run doctor
npm run bench
```

- [安全策略 (SECURITY)](../SECURITY.md) · [威胁模型](./threat-model.md) · [贡献指南 (CONTRIBUTING)](../CONTRIBUTING.md) · [更新日志 (CHANGELOG)](../CHANGELOG.md) · [60 秒演示脚本](./demo-script.md) · [MIT 开源协议](../LICENSE)
