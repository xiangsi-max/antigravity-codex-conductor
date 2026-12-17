# MCP 目录与发布信息

## 已发布的条目

| 入口 | 维护方式 |
| --- | --- |
| [GitHub Releases](https://github.com/xiangsi-max/antigravity-codex-conductor/releases/latest) | 发布说明、源码和版本标签。 |
| [npm](https://www.npmjs.com/package/antigravity-codex-conductor) | 包名为 `antigravity-codex-conductor`，通过 `npx -y antigravity-codex-conductor` 启动。 |
| [Official MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.xiangsi-max%2Fantigravity-codex-conductor/versions/latest) | `io.github.xiangsi-max/antigravity-codex-conductor` 与 [package.json](../package.json) 的 `mcpName` 和 [server.json](../server.json) 的 `name` 一致。 |
| [Glama](https://glama.ai/mcp/servers/xiangsi-max/antigravity-codex-conductor) | 已认领。仓库中的 [glama.json](../glama.json) 记录维护者。 |

发布正式 GitHub Release 后，[发布工作流](../.github/workflows/release.yml)会校验版本标签和清单，发布 npm 包，并校验及发布 MCP Registry 条目。只修改首页文案或图片时，无需发布新包。可用以下命令核对当前版本。

```sh
npm run check:version
gh release view --json tagName,url
npm view antigravity-codex-conductor version --registry=https://registry.npmjs.org
npm run measure:tools
```

## 目录简介

以下文案可用于 [Smithery](https://smithery.ai/servers)、[MCP.so](https://mcp.so/submit) 等目录。提交前先按仓库地址检查是否已有条目。

| Field | Text |
| --- | --- |
| Name | Antigravity × Codex Conductor |
| Tagline | Delegate tasks to Codex CLI, review changes and request fixes from Antigravity. |
| Description | Codex Conductor is an Antigravity plugin and local MCP server for OpenAI Codex CLI. Share workspace goals, run workers in Git worktrees, inspect prompts and diffs, and send structured review findings back to the original thread. The MCP App includes a Console and Sidebar for tracking tasks and exporting redacted transcripts. Standard MCP clients can use the core tools. The server runs on Node.js with no npm runtime dependencies. |
| Category | Coding Agents / Developer Tools |
| Tags | Antigravity, OpenAI Codex, MCP, MCP Apps, Git worktrees, code review |
| Repository | https://github.com/xiangsi-max/antigravity-codex-conductor |
