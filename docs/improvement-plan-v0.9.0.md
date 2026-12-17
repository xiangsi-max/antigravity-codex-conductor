# antigravity-codex-conductor v0.9.0 落地改进方案（执行版 r2）

> **历史方案**。这份计划基于 v0.8.0 源码编写。文中的行号、工具数量、测试阈值和发布步骤仅供回顾当时的设计。当前版本请参阅[使用说明](./README.zh-CN.md)、[贡献指南](../CONTRIBUTING.md)和[更新日志](../CHANGELOG.md)。

> 依据：《v0.9.0 改进要求》《代码评审与改进方向》，并对照 v0.8.0 源码核对（store.js / server.js / app-server-client.js / task-manager.js / test/mcp-server.test.js / ci.yml / ui/*）。
> 目的：把每项要求落到 **文件:行号 → 改法 → 测试 → 验收命令** 的粒度，修正原文档与源码不符之处，并给出可逐条勾选的验收清单。
> r2 修订：修正终态 flush 判定失效、CI 检查形同虚设、回滚开关无效、uncaughtException 副作用等问题；统一编号；补基线、度量脚本定义、大输入测试与每批验收清单。

编号规则：`B<批次>-<序号>`，如 B1-2 = 第一批第 2 项。`N<n>` 为源码核对发现，`[待确认]` 为尚未读源码核实、动手前必须先确认的事项。

---

## 0. 源码核对发现（原文档未覆盖）

| # | 发现 | 位置 | 影响 | 处理 | 落在 |
|---|------|------|------|------|------|
| N1 | 网络出口不止 GitHub Releases：`external-providers.js` 会对用户配置的 baseUrl 发 `fetch`（ping / models；内置 deepseek、openrouter、openai、本地 ollama 预设） | external-providers.js:14-35, 254, 389 | 威胁模型若写「只连 GitHub」即为失实 | 威胁模型列全出口 | B3-1 |
| N2 | 「不读凭证」字面不成立：会解析 `~/.codex/config.toml`（含 http_headers / env_http_headers 键），探测 auth.json / OPENAI_API_KEY 是否存在；ExternalProviderStore 本地存 provider 密钥 | codex-resolver.js:84-148, 745 | SECURITY 表述失实 | 改为「读配置判断认证是否存在；凭证值不返回客户端、不写日志、不外发；provider Key 仅发往其自身 baseUrl」 | B3-1 |
| N3 | `save()` 用 `JSON.stringify(..., null, 2)` 美化输出 | store.js:146-155 | 体积中有大量缩进空白 | 改紧凑 JSON，load 兼容 | B1-2 |
| N4 | `TERMINAL_STATES` 含 `interrupted`，原要求 flush 时机漏了它 | store.js:11 | 崩溃恢复后状态可能回退 | flush 判定直接复用 TERMINAL_STATES | B1-2 |
| N5 | MCP stdio 最常见退出方式是客户端关闭 stdin，不是信号 | server.js stdio 主循环 | 只挂信号会丢最后一个窗口的写入 | stdin end / exit 也 flush | B1-2 |
| N6 | 过滤后 Glama 检查器若以非 UI 身份连接，只能看到 19 个工具 | server.js:1962 | 可能影响 A 级与 33/33 title 评分 | 环境变量逃生阀 + 发版当天核验 | B1-1 |
| N7 | `com.google.antigravity/ui` 扩展只被解析了 entrypoints，未参与 supportsUi | server.js:1938-1940 | **推测**：只声明 agy 扩展的客户端可能被判为非 UI | 已关闭：2026-12-13 实抓报文同时声明两个扩展，现有判定正确（见附录） | B1-1 |
| N8 | app-server 子进程 stderr 被直接丢弃 | app-server-client.js:235-238 | 故障无法排查 | 8 KB 环形缓冲，doctor 输出尾部 | B2-4 |
| N9 | `spawnArgs = useShell ? args.slice(0) : args` 为无效分支，shell 模式无转义 | app-server-client.js:219-224 | 与注入面叠加 | 删除并加参数校验 | B2-4 |
| N10 | 版本硬编码还有：app-server-client.js:256、ui/bridge.js:183、ui/sidebar.js:437、ui/console.js:714/1683 | 见左 | UI 运行在 iframe，不能 require package.json | 服务端注入 | B2-3 |
| N11 | `readEvents` 同样整文件读入 | store.js:278-296 | 与 stderr 同类 OOM 风险 | 尾部读 | B2-2 |
| N12 | `engines` 声明 `>=18`，CI 不测 18；CI 也不跑 doctor 与 diff-check | ci.yml:15, 28-32 | 硬约束在 CI 中无保障 | 见 §5 | B1-0 |
| N13 | task-manager 先原地修改 `current` 再 `putTask(current)`，store 中的旧值与新值是同一对象 | task-manager.js:1630-1653 | 任何「比较 prev 与 task 状态」的判定都会失效 | 由 store 单独记录上次落盘状态 | B1-2 |
| N14 | `install.mjs --uninstall` 对 `--target` 指定的任意路径执行 `fs.rmSync(targetDir, { recursive: true, force: true })`，没有任何校验 | scripts/install.mjs:62, 78-86 | 误传 `--target` 会递归删除任意目录（如家目录、仓库根） | 删除前校验：目标目录下存在 `plugin.json` 且其 name 为本插件，否则拒绝并提示；加测试 | B2-4 |
| N15 | doctor 安全行硬编码有**两处**：除 server.js:1506 外，`runDoctorCli` 还有 `Safety Audit : officialCliOnly=true, zeroCookieOrSessionAccess=true` | server.js:1506, 2168 | 只修一处仍会自相矛盾 | 两处都改用 `formatSafetyLines(audit)` | B2-1 |
| N16 | stdio 主循环里 `dispatch` 对 `handleMessage` 的异常 `.catch(() => {})` 全部吞掉，请求无响应 | server.js:2220, 2227 | 客户端会一直等到超时，问题难排查 | 记录到 stderr，并对带 id 的请求返回 JSON-RPC error（-32603） | B2-4 |

---

## 1. 全程硬约束

1. 零运行时依赖，CommonJS。Node 版本见 B1-0 决策。
2. 33 工具 / 181 参数 / openWorld 11 / destructive 14 / title 33 不变；过滤只改暴露面，不改定义。
3. 核心工具 description 不瘦身。
4. Official CLI Only：不碰 Cookie/Session，不做 UI 自动化。
5. 发布顺序：代码+测试 → main → GitHub Release → npm 官方源（`--registry=https://registry.npmjs.org/`，不改全局源）→ MCP Registry → 汇总核验。
6. 每批：`npm test` + `npm run smoke` + `npm run doctor` + `git diff --check` 全绿，Codex 跨模型复核 PASS 后再进下一批。
7. 所有对外数字（字节数、落盘次数、阻塞时长、文件体积）只能来自入库的 `scripts/measure-*.mjs` 输出，不得估算。
8. 每批独立 commit / PR，可单独 revert，不混批。
9. 行为变化（输出格式、默认条数、字段迁移）必须在 CHANGELOG 的 Changed 段逐条列出。

---

## 2. 第一批（P0）

### B1-0 基线与 CI（先于任何代码改动）

**基线**：在 v0.8.0 tag 上运行度量脚本，结果提交为 `docs/bench/v0.8.0.json`，此后所有改前/改后对比以该文件为准，不再引用评审方数字。

**度量脚本定义**：

| 脚本 | 输入 | 输出指标 | 失败判定（bench 模式） |
|------|------|----------|------------------------|
| `scripts/measure-tools-list.mjs` | stdio 起 server，分别以无扩展 / `io.modelcontextprotocol/ui` 扩展 initialize | tools/list 结果 `Buffer.byteLength(JSON.stringify(result))`；core / app 分组字节数；工具数 | 非 UI 字节数 > 基线文件中的上限；UI 工具数 ≠ 33 |
| `scripts/measure-store.mjs` | 临时 dataDir，200 任务 × 60 事件；再对单个 running 任务 putTask 1000 次 | state.json 字节数；单次写耗时（中位数 / p95，各 20 次）；1000 事件落盘次数；1000 事件同步阻塞总时长 | 单窗口内 1000 事件落盘次数 > 5；稳态每秒落盘次数 > 3；每事件平均同步阻塞 > 固化值 × 3。**固化值**：B1-2 首次跑绿后把数值写入 `docs/bench/v0.9.0-store.json` 并提交，之后 `--check` 只与该文件比较（不得与本次运行自身产出比较）；更新固化值须在 PR 说明原因 |

`npm run bench` = 依次运行上两个脚本的 `--check` 模式，只在 ubuntu 上跑，阈值放宽 3 倍以抗 CI 抖动。

**`scripts/check-version.mjs` 在本批创建**（原在 B2-3，挪到这里，否则下面 CI 的 `npm run check:version` 第一批就红）：读取 package.json `version`，逐一比对 plugin.json:4 `version`、server.json:6 顶层 `version`、server.json:18 `packages[].version`，不一致时打印「文件:字段 实际值 != 期望值」并 exit 1。glama.json、mcp_config.json 无版本字段，不校验。同时在 package.json 加 `"check:version": "node scripts/check-version.mjs"`。B2-3 只复用它，不再新建。

**CI（ci.yml）**：

```yaml
jobs:
  test:
    strategy:
      fail-fast: false
      matrix:
        os: [ubuntu-latest, macos-latest, windows-latest]
        node-version: [20, 22, 24]
    runs-on: ${{ matrix.os }}
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0               # diff-check 需要历史
      - uses: actions/setup-node@v4
        with:
          node-version: ${{ matrix.node-version }}
      - run: npm run check:version   # 脚本在 B1-0 创建，见上
      - run: npm test
      - run: npm run smoke
      - name: Doctor JSON contract
        shell: bash
        run: |
          node src/server.js --doctor --json > doctor.json || true
          node -e "const r=JSON.parse(require('fs').readFileSync('doctor.json','utf8'));const v=require('./package.json').version;if(r.version!==v){console.error('doctor version',r.version,'!=',v);process.exit(1)}if(typeof r.safetyAudit?.officialCliOnly!=='boolean')process.exit(1)"
      - name: Whitespace check
        if: matrix.os == 'ubuntu-latest'
        shell: bash
        run: |
          if [ "${{ github.event_name }}" = "pull_request" ]; then
            git diff --check origin/${{ github.base_ref }}...HEAD
          else
            git diff --check ${{ github.event.before }} HEAD
          fi
      - name: Bench
        if: matrix.os == 'ubuntu-latest'
        run: npm run bench
```

说明：
- doctor 在 CI 中找不到 Codex 时 `ok=false` 属正常，所以不以退出码判定，而是断言 JSON 可解析、`version` 与 package.json 一致、safetyAudit 字段类型正确。崩溃或输出非 JSON 时该步骤会失败。
- diff-check 去掉 `|| true`，并用 `fetch-depth: 0` 保证基准提交存在。首次推送新分支时 `github.event.before` 为全 0，此时改为 `git diff --check HEAD~1 HEAD`（脚本中加判断）。

**Node 版本决策（已定）**：`engines` 改为 `>=20`，CHANGELOG 的 Breaking 段注明「放弃 Node 18（2025-04 已停止维护）」；README 中英文同步。CI 测 20 / 22 / 24。
- 注意：Node 20 也已于 2026-04 停止维护。v0.9 先保留 20 以减少用户冲击，README 注明「推荐 22 或 24」；v0.10 评估改为 `>=22`。

### B1-1 tools/list 能力过滤

**改动文件**：`src/server.js`、`test/mcp-server.test.js`

```js
// server.js，纯函数并导出供测试
function isAppOnlyTool(tool) {
  const v = tool && tool._meta && tool._meta.ui && tool._meta.ui.visibility;
  return Array.isArray(v) && v.length === 1 && v[0] === "app";
}
function isExposeAllEnabled(env = process.env) {
  const v = String(env.CODEX_CONDUCTOR_EXPOSE_ALL_TOOLS || "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}
function filterToolsForClient(tools, { supportsUi, exposeAll }) {
  if (supportsUi || exposeAll) return tools;
  return tools.filter((t) => !isAppOnlyTool(t));
}
// tools/list 分支：
// return { jsonrpc: "2.0", id, result: { tools: filterToolsForClient(tools, { supportsUi: clientState.supportsUi, exposeAll: isExposeAllEnabled() }) } };
```

要点：
- 判定用 visibility 严格等于 `["app"]`，不用 `visibility[0] !== "app"`（会误伤 `["app","model"]`）。
- supportsUi 判定**保持不变**（仅 `io.modelcontextprotocol/ui`）。N7 已确认关闭：Antigravity 同时声明两个扩展，无需扩展判定。

**实施状态（2026-12-13）：已完成，未提交。** `src/server.js` 新增并导出 `isAppOnlyTool` / `isExposeAllEnabled` / `filterToolsForClient`，tools/list 按 `clientState.supportsUi` 与 `opts.env || process.env` 过滤；`test/mcp-server.test.js` 新增 2 个测试（helper 单测 + 4 场景集成），原 33/181/annotations/SHA 锁断言改在 UI initialize 后执行。`npm test` 85/85。README 中英文、CHANGELOG 已写入实测字节数。
- 未 initialize 即调 tools/list：按非 UI 处理。
- **tools/call 不过滤**：非 UI 客户端调用 app 工具仍可执行，不破坏现有行为。
- 不声明 `listChanged`。

**Glama 风险（N6）**：已确认。glama.json schema 只有 `maintainers`，不支持 env；但 Glama 管理员后台 Dockerfile 页有「占位符参数」输入框，可设环境变量。处理流程：
1. **发 GitHub Release 前**：Glama 后台 → Dockerfile 页 →「占位符参数」填 `{"CODEX_CONDUCTOR_EXPOSE_ALL_TOOLS": "1"}` → 点构建和发布。
2. 不能确认时，GitHub Release 前后各截一次 Glama 评分页（总分、Tool Count、TDQS）存入 `docs/bench/glama-v0.9.0.md`。
3. 若评分下降，下一个 patch 版本改为默认 exposeAll，非 UI 过滤改为显式开启（`CODEX_CONDUCTOR_FILTER_APP_TOOLS=1`），并在 CHANGELOG 说明原因。

**测试（新增）**：
1. 带 `io.modelcontextprotocol/ui` → 33 个。
2. 无扩展 → 19 个；被过滤集合与 `tools.filter(isAppOnlyTool)` 的 14 个名称逐名相等；剩余 19 个中无 app-only 工具。
3. 无扩展 + exposeAll=1 → 33 个。
4. 未 initialize 直接 tools/list → 19 个。
5. 无扩展客户端 tools/call 一个 app 工具 → 不返回 unknown tool。
6. `isAppOnlyTool` 单测：`["app"]` 为真；`["app","model"]`、`["model"]`、缺失为假。
- 原「33 工具/181 参数」断言改在 UI 客户端 fixture 下执行。

**验收**：
- 非 UI tools/list 字节数 ≤ 52,000（v0.9 基线上限）。注意核心工具约 51,353 字节，余量仅约 650 字节；此线只作为 v0.9 验收线，此后以 `docs/bench/` 中最新记录为准，超线须在 PR 说明原因并更新上限。
- UI 客户端 = 33；全测试绿；实测字节数写入中英 README 与 CHANGELOG。

### B1-2 持久化写合并（定长窗口 + flush）

**改动文件**：`src/store.js`、`src/server.js`（退出钩子）、`test/store.test.js`

```js
// constructor 中新增
const envDelay = Number(process.env.CODEX_CONDUCTOR_SAVE_DELAY_MS);
this.saveDelayMs = Number.isFinite(opts.saveDelayMs) ? opts.saveDelayMs
  : (Number.isFinite(envDelay) && envDelay >= 0 ? envDelay : 400);
this._dirty = false;
this._timer = null;
this._persistedStatus = new Map(); // taskId -> 上次落盘时的 status（N13）
this.writeCount = 0;               // 测试/度量用
// load() 成功后：for (const t of Object.values(this.tasks)) if (t) this._persistedStatus.set(t.taskId, t.status);

putTask(task) {
  this.tasks[task.taskId] = task;
  const enteredTerminal = TERMINAL_STATES.has(task.status)
    && this._persistedStatus.get(task.taskId) !== task.status;
  if (enteredTerminal) this.flush(true);
  else this.scheduleSave();
  return task;
}

scheduleSave() {
  this._dirty = true;
  if (this.saveDelayMs === 0) { this.flush(); return; } // 回滚开关：恢复每次同步写
  if (this._timer) return;                              // 定长窗口：首次 dirty 起算，不重置
  this._timer = setTimeout(() => {
    this._timer = null;
    try { this.flush(); } catch (err) { this.lastSaveError = err; }
  }, this.saveDelayMs);
  if (this._timer.unref) this._timer.unref();
}

flush(force = false) {
  if (this._timer) { clearTimeout(this._timer); this._timer = null; }
  if (!this._dirty && !force) return false;
  this._dirty = false;
  try {
    this._writeNow(); // 原 save() 主体：_ensureDirs + _pruneIfNeeded + 紧凑 JSON + tmp/rename + EPERM/EBUSY/EACCES 兜底
  } catch (err) {
    this._dirty = true;       // 失败保留脏标记
    this.lastSaveError = { code: err && err.code, message: err && err.message, at: new Date().toISOString() };
    this._retryDelayMs = Math.min((this._retryDelayMs || this.saveDelayMs || 400) * 2, 30000); // 指数退避 400ms→30s
    this.scheduleSaveRetry(this._retryDelayMs); // 若无 timer 则按退避间隔 setTimeout
    throw err;
  }
  this._retryDelayMs = 0;     // 成功后复位退避
  this.lastSaveError = null;
  this.writeCount += 1;
  for (const t of Object.values(this.tasks)) if (t) this._persistedStatus.set(t.taskId, t.status);
  return true;
}

save() { this._dirty = true; return this.flush(); } // 旧调用点保持同步语义
```

要点：
- **终态判定必须用 `_persistedStatus`**（N13）：task-manager 原地修改同一对象后再 putTask，比较 `this.tasks[id].status` 与 `task.status` 永远相等，终态 flush 不会触发。
- 定长窗口而非每次 dirty 重置：后者在持续流式输出下会无限推迟落盘。
- `_pruneIfNeeded` 中删除的任务要同步从 `_persistedStatus` 删除。
- `_writeNow` 改紧凑 JSON（N3）；load 不需改动。
- `updateSettings` / `clearFinished` / `clearTasksByProject` / `reconcileStaleTasks` 继续调用同步 `save()`。
- 本批不拆分 state.json。
- **失败重试必须退避**：ENOSPC / 文件长期被占用时，不退避会每 400ms 重写一次约 4.6MB，形成自旋。退避间隔 400ms 起翻倍，上限 30s，成功后复位。`lastSaveError`（code / message / at）通过 `getHealth()` 暴露，`codex_doctor` 文本与 `--doctor --json` 都输出 `store.lastSaveError`，非空时文本给出 `State save failing: <code>` 警告。

**退出钩子（server.js，仅 stdio 主进程注册一次）**：

```js
function safeFlush() { try { store.flush(); } catch (e) { try { process.stderr.write(`flush failed: ${e && e.message}\n`); } catch {} } }
process.on("exit", safeFlush);                       // 同步，兜底
process.on("beforeExit", safeFlush);
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.once(sig, () => { safeFlush(); process.exit(sig === "SIGINT" ? 130 : 143); });
}
process.on("uncaughtException", (err) => {
  safeFlush();
  try { process.stderr.write(`${err && err.stack || err}\n`); } catch {}
  process.exit(1);                                    // 必须退出：注册该处理器会取消 Node 默认崩溃退出
});
```

- stdin（已确认）：server.js:2277-2282 中 `end` 和 `close` 都会调用 `server.close().finally(() => process.exit(0))`。做法：在 `server.close()` 内部第一步调用 `store.flush()`，不改退出时序。`end` 与 `close` 可能先后触发，flush 是幂等的（无脏数据时直接返回），不会重复写。`process.exit(0)` 会同步触发 `exit` 事件，`exit` 钩子作为兜底。
- 现有处理器（已确认）：`src/` 中没有注册任何 `process.on` / `process.once` 的信号或异常处理器，上面的钩子直接新增即可，不存在重复注册问题。
- 注册位置：放在 `startStdioServer` 内 `createConductorServer` 之后（server.js:2200 附近），不要放在模块顶层，避免测试 `require` 时挂上全局处理器。
- `--doctor` 退出前也调用 `safeFlush()`。

**测试**：
1. `saveDelayMs: 50`，对同一 running 任务原地修改并 putTask 1000 次 → 等 150ms → `writeCount ≤ 5`。
2. 原地把同一对象 status 改为 `completed` 后 putTask → `writeCount` 立即 +1（不等待）；再次 putTask 同一终态对象不再触发立即 flush。
3. 对 `interrupted` 同样立即 flush。
4. 终态后新建 TaskStore 读同一 dataDir → status=completed，recentEvents 完整。
5. mock `fs.renameSync` 抛 ENOSPC → `_dirty` 仍为 true，`lastSaveError.code === "ENOSPC"`；连续失败时重试间隔递增且不超过 30s（假时钟断言）；恢复后下次 flush 成功，`lastSaveError` 清空、退避复位。doctor JSON 含 `store.lastSaveError`。
6. `saveDelayMs: 0` → 每次 putTask 都同步写。
7. 子进程运行 server，putTask 后关闭 stdin → 进程退出后 state.json 含该任务。
8. 子进程运行 server，发送 SIGTERM（Windows 跳过）→ 状态不丢。

**验收**：单窗口内 1000 事件落盘 ≤ 5 次（终态单独断言）；终态杀进程重启不丢；全测试绿；`measure-store` 改前改后数字写入 CHANGELOG。

**数字口径（写 CHANGELOG / 汇报时必须注明）**：
- 「≤5 次」只在压缩时间窗内成立（测试用 `saveDelayMs:50`，1000 事件在一个窗口内到达）。真实流式任务的 1000 事件通常跨几十秒，定长 400ms 窗口下**稳态落盘上限约 2.5 次/秒**，会落几十次。
- 必须同时报两个数：①单窗口内 1000 事件落盘次数；②稳态每秒落盘次数 + 每事件平均同步阻塞（µs）。
- **不得写「8.4s → 0」**：终态 flush 仍是一次约 4.6MB 的同步写，写实测单次耗时。

### B1-3 大输入回归（评审 P3-10 第 4 条）

- 新增测试：构造 > 100 KB（含中文与 emoji）的 prompt，经 fake spawn 捕获 stdin，断言收到的字节与原文完全一致，且 argv 中不含 prompt 内容。
- 目的：防止以后有人把 prompt 改回 argv 传递而触发 Windows 32K 命令行上限。

### 第一批验收清单

- [ ] `docs/bench/v0.8.0.json` 已提交（改动前生成）
- [ ] `npm test` 全绿（记录总数/通过数）
- [ ] `npm run smoke` PASS
- [ ] `npm run doctor` 不崩溃，`--json` 的 version 与 package.json 一致
- [ ] `git diff --check` 无输出
- [ ] `npm run bench` PASS
- [ ] `node scripts/measure-tools-list.mjs`：非 UI ≤ 52,000 bytes，UI = 33 个
- [ ] `scripts/check-version.mjs` 已在本批创建，CI `check:version` 步骤绿
- [ ] `node scripts/measure-store.mjs`：单窗口内 1000 事件落盘 ≤ 5 次；稳态落盘次数/秒与每事件阻塞 µs 已记录；固化值写入 `docs/bench/v0.9.0-store.json`
- [ ] 磁盘写失败时退避生效，doctor 显示 `lastSaveError`（自动测试）
- [ ] 终态后 kill 进程重启，状态不丢（手动 + 自动测试各一次）
- [ ] CHANGELOG / 中英 README 写入实测数字
- [ ] Codex 跨模型复核 PASS

---

## 3. 第二批（P1/P2）

### B2-1 doctor safety 行自洽

- 新增 `formatSafetyLines(audit)`，server.js:1506 与 `runDoctorCli`（:2090 起）文本输出共用，避免再次分叉：
  - `Official Protocol Safety: officialCliOnly=<实测>, provenance=<binaryProvenance>, provenanceVerified=<值>, shellFallback=<值>`
  - `Policy (declared, not measured): noCookieOrSessionAccess, noCredentialExfiltration, localOnlyStorage`
- JSON：新增 `safetyPolicy` 子对象存放声明类字段；`safetyAudit` 只保留实测字段。v0.9 在 `safetyAudit` 中**双写旧键一版**，CHANGELOG 标 deprecated，v0.10 删除。
- 测试：`health.binary.source` 含 `CODEX_PATH` → 文本 `officialCliOnly=false` 且与 JSON 一致；默认场景为 true；两个 doctor 入口文本中 safety 行相同。

### B2-2 日志轮转 + 尾部读

- `_appendRotating(filePath, text, maxBytes)`：maxBytes 默认 2 MB，可由 `CODEX_CONDUCTOR_LOG_MAX_BYTES` 覆盖。内存缓存每文件当前字节数（首次 statSync，ENOENT 视为 0），超阈值时先 `fs.rmSync(file + ".1", { force: true })` 再 `renameSync(file, file + ".1")`——**Windows 上 rename 不会覆盖已存在的目标**，不先删的话第二次轮转起每次 append 都抛错；现有 EPERM/EBUSY 兜底只针对主文件被占用，覆盖不了这个场景。主文件被占用（EPERM/EBUSY）时仍退化为 copyFile + truncate。轮转后把缓存字节数归零。`appendEvent`、`appendStderr` 均走它。
- `_readTail(filePath, maxBytes)`：openSync + fstatSync + readSync(从 size - n 读 n 字节) + finally closeSync；丢弃开头 UTF-8 续字节（0b10xxxxxx）后再解码。
- `readStderr(taskId, maxChars)`：读取 `maxChars * 4` 字节，解码后按字符截断。截断前缀保持 `… [truncated N chars]` 的格式；由于无法得知未读部分字符数，N 改为「约 N bytes」——**属输出格式变化**，CHANGELOG 列出。
- `readEvents(taskId, { limit })`：尾部读当前文件，不足时补读 `.1`；丢弃首条不完整行。默认 limit 500。
- 调用方（已确认）：
  - `readEvents(` 在 src/ 中**没有调用方**，只有 test/store.test.js:29（断言 1 条）。加 limit 不影响任何运行路径，现有测试不需改。可以考虑在 PR 中说明它目前只供测试和外部诊断使用。
  - `readStderr(` 唯一调用方是 task-manager.js:1697（`readStderr(task.taskId, 800)`，失败收尾时取 stderr 尾部）。截断前缀从字符数改为「约 N bytes」只影响这一处的错误文本；需 grep 测试中是否断言了 `truncated` 字样，有则同步更新。
- 测试：写入 2.5 MB → 出现 `.1` 且当前文件 < 2 MB；**连续触发两次轮转**（小 maxBytes，写满两轮）→ 不抛错，`.1` 为第二轮内容，CI 三平台都跑；readStderr 返回尾部；spy `fs.readSync` 断言读取长度 ≤ maxChars*4 且未调用 `readFileSync`；以中文/emoji 截断边界不出现乱码。

### B2-3 版本单一来源

- 新增 `src/version.js`：`module.exports = require("../package.json").version;`
- 替换：server.js:201、:2099、:2122；app-server-client.js:256。
- UI（N10）：console.js:714/1683、sidebar.js:437 兜底值改 `"dev"`；bridge.js:183 改为 `version: "__CONDUCTOR_VERSION__"`。
- ui-builder（已确认）：目前**没有**占位符机制，`buildConsoleHtml` / `buildSidebarHtml` 只是读文件后经 `safeInlineScript` 内联。做法：两个函数在内联 bridgeJs 之前执行 `bridgeJs.split("__CONDUCTOR_VERSION__").join(VERSION)`（`VERSION` 来自 src/version.js；版本只含 `[0-9A-Za-z.-]`，无需转义）。加测试：生成的 HTML 包含当前版本且不再含占位符。
- `scripts/check-version.mjs`：已在 B1-0 创建，本批只复用，不新建。
- **测试文件中的版本字面量（24 处，必须同批改）**：`test/` 下共 24 处 `"0.8.0"`，分布在 `mcp-server.test.js`（含 :577 `serverInfo.version` 断言、:1057 doctor 版本断言）、`console-ui.test.js`、`update-checker.test.js`。package.json bump 到 0.9.0 后这些全红。做法：版本断言统一改为 `require("../package.json").version`；UI 快照类测试与 update-checker 的 currentVersion 用注入值（固定测试值如 `"1.2.3"`，与产品版本无关）。动手前先 `grep -rn '"0\.8\.0"' test/` 核对数量。
- 防回潮测试：扫描 `src/` 与 `ui/`，正则 `/\b0\.\d+\.\d+\b/`（点必须转义），白名单按**文件 + 行内容**列出（如协议版本日期、依赖说明等非产品版本），不用宽泛的跳过规则。不扫描 CHANGELOG、docs、测试夹具。

**测试断言改不变量**（结论：去掉 sha256，改为不变量 + 可读快照）：
- 每个工具：title 非空；annotations 的 readOnlyHint / destructiveHint / idempotentHint / openWorldHint 均为 boolean；inputSchema.properties 每个参数 description 非空；核心工具 description 含 `Behavior:`、`Parameters:`、`Returns:`。
- openWorld / destructive 按**工具名集合**断言，不只断言数量。
- 总数 33、参数 181 保留。
- 新增 `test/fixtures/tool-schema-snapshot.json`：按工具名列出 `{ 参数名: { type, enum?, required: bool } }`，测试与当前 tools 比对。理由：sha256 只能告诉你变了、不能告诉你哪里变了；名单断言又锁不住参数类型 / required / enum。可读快照两者兼顾，改 schema 时 diff 一眼可见。快照由 `npm run tools:snapshot` 生成，手改与生成结果不一致时测试失败。

### B2-4 shell fallback 参数校验（原「可选」，提为必做）

- 新增 `src/validate.js`，导出 `assertProviderName(name)`，正则 `/^[A-Za-z0-9_.-]+$/`；task-manager.js:84-95、app-server-client.js `_ensureStarted`、store.js:407 三处共用。
- `_ensureStarted` 入口在 spawn 之前校验，失败抛错，RPC 层返回 isError。
- 删除无效分支 `args.slice(0)`（N9）。
- `needsShellFallback` 为真时，doctor 文本输出 `Shell fallback: ACTIVE (binary=..., reason=...)`，`buildSafetyAudit` 增加 `shellFallback` 字段。
- app-server stderr 改 8 KB 环形缓冲（N8），doctor / health 输出尾部；输出前对形如 `sk-...`、`Bearer ...` 的片段做脱敏。
- 测试：provider 为 `x" & calc & "`、`a;b`、`a b` → 抛错且 spawnFn 未被调用；合法名正常 spawn。
- N14 卸载防护：`--uninstall` 删除前读取 `<target>/plugin.json`，name 不是本插件则拒绝并以非 0 退出；目标为家目录、盘符根或仓库根时一律拒绝。测试：在临时目录分别放「无 plugin.json」「name 不符」「name 正确」三种情况。
- N16 错误响应：dispatch 的 `.catch` 改为写 stderr，并对带 id 的请求返回 `{ jsonrpc: "2.0", id, error: { code: -32603, message } }`。测试：mock 一个抛错的 handler，断言收到 error 响应。

### 第二批验收清单

- [ ] npm test / smoke / doctor / diff-check / bench 全绿
- [ ] custom override 下 doctor 文本与 JSON 一致（自动测试）
- [ ] 2.5 MB 写入后轮转生效，readStderr 不整读（自动测试）
- [ ] `npm run check:version` PASS；src/ 与 ui/ 无版本字面量
- [ ] `test/` 中 24 处 `"0.8.0"` 已改为读 package.json 或注入值，`grep -rn '"0\.8\.0"' test/` 无输出
- [ ] 连续两次日志轮转在 Windows CI 上不抛错
- [ ] tool-schema 快照测试通过，sha256 断言已移除
- [ ] 非法 provider 不会 spawn（自动测试）
- [ ] CHANGELOG Changed 段列出：truncated 提示格式、readEvents 默认条数、safety 字段迁移
- [ ] Codex 跨模型复核 PASS

---

## 4. 第三批（信任基建）

### B3-1 SECURITY.md + docs/threat-model.md

**SECURITY.md**：
- 报告渠道：GitHub Private Vulnerability Reporting（需在仓库 Settings → Security 开启），不接受公开 issue 报告漏洞。
- 支持版本：最新 minor（0.9.x）。
- 响应目标：72 小时内确认，14 天内给出修复或缓解方案。
- 范围内：src/、ui/、hooks/、scripts/install.mjs。范围外：Codex CLI 本身、用户配置的第三方 provider。

**docs/threat-model.md**（每条附源码位置，与代码保持一致）：
1. 资产：用户代码仓库、`~/.codex` 配置与认证、外部 provider API Key、数据目录 `~/.gemini/codex-conductor-data`。
2. 写权限边界：数据目录 `~/.gemini/codex-conductor-data`（store.js:37-41，含 state.json、tasks/*、update-check.json）；任务 cwd / worktree（由 Codex CLI 修改，本进程不直接写业务文件）；插件安装目录（已确认）：`npm run install:plugin` 默认写入 `~/.gemini/config/plugins/codex-conductor`（install.mjs:44），可用 `--target` 改；复制内容为 plugin.json、mcp_config.json、hooks.json、LICENSE、README.md、docs/README.zh-CN.md 以及 assets/ hooks/ rules/ skills/ src/ ui/（install.mjs:12-25）。`--uninstall` 会递归删除目标目录，见 N14 的防护。
3. 读权限：config.toml（发现 provider 名称与端点类型）、认证存在性探测；凭证值不返回 MCP 客户端、不写日志、不外发（N2）。
4. 网络出口（N1）：GitHub API 更新检查（update-checker.js:8，GET releases/latest，User-Agent 带当前版本号，结果缓存 6 小时，超时 4 秒）。关闭方式（已确认，沿用现名，不新增）：`CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK`，取值 `1` / `true` / `yes` / `on`（update-checker.js:12-18），写入 README 与威胁模型；用户配置的外部 provider baseUrl（仅 ping / models / 调用时）；doctor 的本地 loopback TCP 探测；Codex CLI 自身出口（不在本项目控制范围）。
5. 进程执行：只执行解析出的 Codex 二进制；默认不用 shell；shell fallback 的触发条件与参数校验（B2-4）。
6. Official CLI Only 的含义：只调用 `codex exec` / `codex app-server` 的公开参数；不读浏览器 Cookie、不模拟登录、不做 UI 自动化。
7. 已知未缓解：进程内写锁不跨实例（v0.10）；二进制 provenance 未签名校验（provenanceVerified=false）；commit / release 未签名。

### B3-2 README 对比节（中英同步）

- 与直接 `codex exec --worktree` + 手写 review prompt 的差异：跨模型结构化 review、rework 闭环、warm thread 复用、4 KB 交接压缩、MCP App 控制台。每条附一个最小示例或对应工具名。
- Quota-Saver 口径：节省的是重复上下文与缓存命中，不是 token 单价；标明 `cacheHitRate`、`estimatedTokensSaved` 各自来自服务端 usage 字段还是本地估算。
- tools/list 过滤前后的实测字节数（来自 B1-1）。

### B3-3 输入校验器（时间够再做）

- `src/validate.js` 中约 80 行：支持 type（string / number / integer / boolean / object / array）、required、enum、maxLength、minimum / maximum；**只校验 schema 已声明的约束**，不新增约束。
- dispatch 前统一执行，失败返回 isError + 字段名，例如 `Invalid argument 'taskId': expected string, got object`。
- 未声明参数：忽略，不报错。
- 测试：`codex_status({ taskId: {} })` 返回 isError 且文本含 taskId；遍历 33 个工具按 schema 生成最小合法参数，确认校验器不误杀。

### 第三批验收清单

- [ ] SECURITY.md、docs/threat-model.md 中每个 [待确认] 已替换为源码事实
- [ ] 威胁模型中网络出口与 `grep -n "fetch(\|https\?://" src/` 结果逐条对得上
- [ ] GitHub Private Vulnerability Reporting 已开启
- [ ] 中英 README 对比节同步
- [ ] （若做 B3-3）校验器测试通过，33 工具无误杀
- [ ] Codex 跨模型复核 PASS

---

## 5. package.json 脚本新增

| 脚本 | 内容 |
|------|------|
| `bench` | measure-tools-list 与 measure-store 的 `--check` 模式 |
| `measure:tools` | `node scripts/measure-tools-list.mjs` |
| `measure:store` | `node scripts/measure-store.mjs` |
| `check:version` | `node scripts/check-version.mjs` |
| `tools:snapshot` | 重新生成 test/fixtures/tool-schema-snapshot.json |

`scripts/` 不在 package.json 的 files 中（install.mjs 除外），不会进入 npm 包，符合零运行时依赖。

---

## 6. 回滚预案

| 改动 | 风险 | 回滚方式 |
|------|------|----------|
| B1-1 tools/list 过滤 | 客户端未声明扩展却需要 UI 工具；Glama 降分 | `CODEX_CONDUCTOR_EXPOSE_ALL_TOOLS=1`；必要时 patch 版改为默认全量 |
| B1-2 写合并 | 极端崩溃丢失一个窗口内（≤400ms）的非终态事件 | `CODEX_CONDUCTOR_SAVE_DELAY_MS=0`（已明确实现为同步写，不是 setTimeout 0） |
| B2-2 日志轮转 | 依赖完整 events.jsonl 的用户 | 保留 `.1`；`CODEX_CONDUCTOR_LOG_MAX_BYTES` 调大 |
| B2-1 safety 字段迁移 | 外部脚本读旧键 | v0.9 双写旧键 |
| npm 发布问题 | — | `npm deprecate antigravity-codex-conductor@0.9.0 "<原因>"` + `npm dist-tag add antigravity-codex-conductor@0.8.0 latest`；GitHub Release 改为 pre-release |

---

## 7. 发布与汇报

发布顺序：main → **Glama 后台 Dockerfile 页「占位符参数」填 `{"CODEX_CONDUCTOR_EXPOSE_ALL_TOOLS": "1"}` 并点构建和发布（手动，必须在 Release 前，漏做直接掉分）** → GitHub Release v0.9.0（触发 Glama 重评；重评后核验工具数仍为 33）→ `npm publish --registry=https://registry.npmjs.org/` → MCP Registry → 汇总链接 + Glama 前后评分截图，核验放行后再宣布完成。

每批汇报模板：

```
## 第 N 批
改动文件：
测试：npm test X/X；smoke PASS；doctor JSON 合约 PASS；git diff --check 无输出；bench PASS
实测（来自 docs/bench/）：
  tools/list  非UI ____ bytes（v0.8.0 基线 ____）/ UI ____ bytes，33 工具
  （B1-1 实测 2026-12-13，Node 22：非UI 51,383 bytes / 19 工具；v0.8.0 基线 76,774；UI 76,774 / 33；EXPOSE_ALL 76,774 / 33；距 52,000 验收线余 617）
  落盘次数   单窗口内 1000 事件 __ 次（saveDelayMs=50 压缩窗口口径）；稳态 __ 次/秒；每事件平均阻塞 __ µs；终态 flush 单次 __ ms；终态立即 flush 已验证
  state.json 200×60 ____ bytes（基线 ____）；单次写中位数 __ ms（基线 __）
行为变化：
已解决的 [待确认]：
Codex 复核：PASS / 意见链接
```

---

## 8. 明确不做（本版）

不砍 / 不合并工具；不瘦身核心 description；不改名 Quota-Saver；不拆 server.js / task-manager.js；不做跨进程写锁；不拆分 state.json；不引运行时依赖；不做付费目录提交。

## 9. v0.10 候选（记录，不排期）

1. state.json 索引 / 重字段拆分（复用 per-task 目录）。
2. 跨进程写锁 `<gitRoot>/.git/codex-conductor.lock`（pid / hostname / startedAt / taskId，2h 超时接管），并发上限做成跨进程视图。
3. `src/tools/<name>.js` registry，替换约 450 行的 if 链。
4. npm `--provenance`（需在 GitHub Actions 中发布）、release 签名、Dependabot for Actions。
5. 60 秒真实任务演示录像（prompt → review → rework）。
6. 删除 v0.9 的 safetyAudit 兼容旧键。
7. ~~根据 N7 确认结果决定 agy 扩展是否计入 supportsUi。~~ 已确认不需要。

## 附录：动手前必须解决的 [待确认]

| 项 | 状态 | 结论 / 怎么确认 | 影响 |
|----|------|----------------|------|
| N7 agy 扩展是否代表 UI 能力 | 已确认（关闭） | 2026-12-13 实抓 initialize 报文：antigravity-client v1.0.0，protocolVersion 2025-11-25，`capabilities.extensions` 同时含 `io.modelcontextprotocol/ui`（mimeTypes `text/html;profile=mcp-app`）和 `com.google.antigravity/ui`，现有 supportsUi 判定正确，N7 不是问题。另外：initialize 之前客户端还发了 `server/discover`（protocolVersion 2026-07-28，能力放在 `params._meta`），server 要保证对这个未知方法返回 -32601，不能静默（与 N16 一起测） | B1-1 判定 |
| Glama 是否支持注入环境变量 | 已确认 | glama.json 不支持 env；Glama 后台 Dockerfile 页「占位符参数」可设，格式 `{"KEY": "value"}`。发 Release 前填 `{"CODEX_CONDUCTOR_EXPOSE_ALL_TOOLS": "1"}` 并构建发布；重评后核验工具数仍为 33 | B1-1 逃生阀可用 |
| stdio 主循环的 stdin end 处理 | 已确认 | end/close 都走 `server.close()` 后 exit(0)（server.js:2277-2282），flush 放进 `server.close()` | B1-2 |
| 现有信号 / 异常处理器 | 已确认 | src/ 中没有，直接新增 | B1-2 |
| readEvents / readStderr 调用方 | 已确认 | readEvents 仅测试使用；readStderr 仅 task-manager.js:1697 | B2-2 |
| ui-builder 占位符机制 | 已确认 | 没有，需新增替换 | B2-3 |
| 各 json 中的版本字段 | 已确认 | plugin.json:4、server.json:6、server.json:18 | B2-3 |
| install.mjs 写入路径 | 已确认 | 默认 ~/.gemini/config/plugins/codex-conductor；发现 N14 | B3-1、B2-4 |
| 更新检查关闭开关 | 已确认 | 已有 `CODEX_CONDUCTOR_DISABLE_UPDATE_CHECK` | B3-1 |
| Node 版本 | 已定 | engines `>=20`，CI 20/22/24 | B1-0 |
