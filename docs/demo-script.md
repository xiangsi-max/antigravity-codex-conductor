# Codex Conductor in 60 seconds

[English walkthrough](./demo.gif) · [中文演示](./demo.zh-CN.gif) · [Social preview](./social-preview.png)

The two recordings use the Console from v0.11.1. Each runs for one minute in a loop, with ten six-second scenes. The sample project, `atlas-docs`, has a search bug. An exact title match at position 11 disappears when the search service takes ten results before sorting.

## Storyboard and suggested narration

| Time | View | English | 中文 |
| --- | --- | --- | --- |
| 00:00–00:06 | Overview | Share the goal with Codex. Exact titles should appear first, even from the second page. | 在简报里写下目标，让第二页的标题精确匹配项也能排在最前面。 |
| 00:06–00:12 | Workers & History | Compare the request, referenced files and acceptance criteria with the assembled prompt. | 对照原始请求、引用文件、验收标准和发给 Codex 的完整提示词。 |
| 00:12–00:18 | Structured review | The reviewer finds the early page limit and a missing test for the eleventh result. | 评审发现分页过早，也缺少第 11 条结果的边界测试。 |
| 00:18–00:24 | Rework Findings | Check the feedback and send it to the thread that implemented the change. | 核对评审意见，把修改要求发回原来的实现线程。 |
| 00:24–00:30 | Task Snapshot | The saved diff shows ranking before pagination. The new test passes. | 查看已开启的完工快照，确认先排序再分页，新增测试也已通过。 |
| 00:30–00:36 | Threads | Save the workspace conversation and choose whether to include events. | 保存工作区会话，按需包含过程事件。 |
| 00:36–00:42 | Providers & Models | Choose a separate Fast Ask model for read-only questions. | 为只读提问单独指定快速模型。 |
| 00:42–00:48 | Settings & Health | Clear an unavailable model without resetting other preferences. | 仅清除当前目录中已不可用的模型，保留其他设置。 |
| 00:48–00:54 | Use with DSH | Select desktop and terminal profiles for the optional DeepSeek Harness integration. | 如需接入 DeepSeek Harness，选择桌面端和终端配置。 |
| 00:54–01:00 | Overview, light theme | Compare provider cache usage with the local estimate of compacted text. | 分别查看服务商上报的缓存命中率和本地估算的压缩量。 |

## Refresh the images for a release

From the repository root, install the optional drawing and browser tools in the ignored `.tmp/showcase` directory. Use a system with fonts for English and Simplified Chinese.

```sh
npm install --prefix .tmp/showcase --no-audit --no-fund --ignore-scripts playwright-core@1.66.0 gifenc@1.0.3 pngjs@7.0.0
node .tmp/showcase/node_modules/playwright-core/cli.js install chromium --only-shell
node scripts/demo/render.mjs
```

If Chromium is already installed, set `CHROMIUM_PATH` to its executable and skip the browser installation. Pass `--social-only` to render just the 1280 × 640 share card.

[The renderer](../scripts/demo/render.mjs) loads the bundled Console and Sidebar in an offline browser using [sample data](../scripts/demo/preview.mjs). It reads the release version from the project and counts the tool definitions for the share card. It never starts a worker, reads a user profile, or changes DSH configuration. The fixed clock, models, quotas, prompts and task results are illustrative.

1. Check `docs/demo.gif`, `docs/demo.zh-CN.gif` and the screenshots under `docs/images/`. Review the captions and confirm the controls are visible in both languages.
2. Update the release notes and walkthrough version in both READMEs and this script. Keep earlier release details in [CHANGELOG.md](../CHANGELOG.md).
3. Commit the generated files. Upload `docs/social-preview.png` separately under **Settings → General → Social preview → Edit**. [GitHub's social preview guide](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/customizing-your-repositorys-social-media-preview) explains how to replace the hosted copy.
