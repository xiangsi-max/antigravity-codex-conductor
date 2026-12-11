# MCP Directory Submissions

各目录的提交信息使用英文，方便直接复制粘贴。入口、账号要求和费用说明按当前任务中已核验的信息整理。

## Glama (`glama.ai`)

**状态**：项目已自动收录。访问项目页并点击 **Claim**，无需重复提交。根目录已有 `glama.json`，其中维护者为 `xiangsi-max`；用户已通过 GitHub 登录 Glama。

| Field | Copy-ready value |
| --- | --- |
| Name | Antigravity × Codex Conductor |
| Tagline | Coordinate official Codex CLI work from Antigravity. |
| Description | Antigravity × Codex Conductor is an open-source Antigravity plugin and MCP server that connects to the official Codex CLI. It provides tools for dispatching and tracking Codex workers, shared workspace session context, thread resume and fork, Git change summaries, and structured code reviews. An MCP App adds a status sidebar and console. It runs locally with Node.js and has no npm runtime dependencies. |
| Category suggestion | Coding Agents / Developer Tools |
| Tags | Antigravity, OpenAI Codex, MCP, coding agent, developer tools |
| Claim URL | https://glama.ai/mcp/servers/xiangsi-max/antigravity-codex-conductor |
| Search entry | https://glama.ai/mcp/servers |
| Account | GitHub sign-in required. The maintainer is already signed in. |
| Pricing | Free for the open-source listing and claim. Optional paid plans cover cloud hosting or promoted placement. Use the free listing and claim route. |

## Smithery (`smithery.ai`)

提交入口 `https://www.smithery.ai/servers` 已核验返回 HTTP 200。旧入口 `/new` 返回 404。使用 GitHub 登录后，可通过 dashboard 发布，或使用 Smithery CLI 的 stdio 发布流程。stdio 一键安装最好在项目发布到 npm 后使用，也可添加可选 `smithery.yaml`。

| Field | Copy-ready value |
| --- | --- |
| Name | Antigravity × Codex Conductor |
| Tagline | Coordinate official Codex CLI work from Antigravity. |
| Description | Antigravity × Codex Conductor is an open-source Antigravity plugin and MCP server that connects to the official Codex CLI. It provides tools for dispatching and tracking Codex workers, shared workspace session context, thread resume and fork, Git change summaries, and structured code reviews. An MCP App adds a status sidebar and console. It runs locally with Node.js and has no npm runtime dependencies. |
| Category suggestion | Coding Agents / Developer Tools |
| Tags | Antigravity, OpenAI Codex, MCP, coding agent, developer tools |
| Entry URL | https://www.smithery.ai/servers |
| Publish command | `smithery mcp publish <bundle.mcpb> -n <org/server>` (via Smithery CLI) |
| Account | GitHub account login required. |
| Pricing | Free for a public open-source listing. Use the free listing route. |

## MCP.so (`mcp.so`)

项目尚未收录。提交入口 `https://mcp.so/submit` 已核验返回 HTTP 200。

| Field | Copy-ready value |
| --- | --- |
| Name | Antigravity × Codex Conductor |
| Tagline | Coordinate official Codex CLI work from Antigravity. |
| Description | Antigravity × Codex Conductor is an open-source Antigravity plugin and MCP server that connects to the official Codex CLI. It provides tools for dispatching and tracking Codex workers, shared workspace session context, thread resume and fork, Git change summaries, and structured code reviews. An MCP App adds a status sidebar and console. It runs locally with Node.js and has no npm runtime dependencies. |
| Category suggestion | Coding Agents / Developer Tools |
| Tags | Antigravity, OpenAI Codex, MCP, coding agent, developer tools |
| Submission URL | https://mcp.so/submit |
| Account | Sign in to mcp.so with GitHub to submit. |
| Pricing | Free for a standard open-source directory listing. Optional paid sponsorship is not needed. |

## Official MCP Registry (`registry.modelcontextprotocol.io`)

`server.json` 位于仓库根目录。当前 npm 包尚未发布，`registry.npmjs.org` 查询返回 404。发布 Registry 条目前，需要先在 `package.json` 添加以下字段并发布 npm 包，以满足 Registry 双侧包所有权校验：

```json
"mcpName": "io.github.xiangsi-max/antigravity-codex-conductor"
```

操作步骤：

1. 安装 `mcp-publisher`：使用 Homebrew 执行 `brew install mcp-publisher`，或从 [MCP Registry 官方 releases](https://github.com/modelcontextprotocol/registry/releases) 下载对应平台的二进制文件。
2. 在确认将发布到 npm 后，将 `mcpName` 加入 `package.json` 并执行 `npm publish`。确保 `server.json` 中的 npm 包名和版本与已发布版本一致。
3. 使用 GitHub 登录并验证 `io.github.xiangsi-max/*` 命名空间：`mcp-publisher login github`。
4. 在仓库根目录校验并发布：`mcp-publisher publish`。
