# Contributing to Antigravity × Codex Conductor

Thank you for helping improve **Antigravity × Codex Conductor**!  
This project is intentionally lightweight, portable, and **zero-dependency** so anyone can clone it straight into Antigravity's plugins folder without a build step.

---

## Development Setup

### Requirements
- **Node.js `>= 20`** (tested in CI on Node 20, 22, and 24)
- **Git** (used by `--worktree` and diff tests)
- *(Optional)* **OpenAI Codex CLI** (`codex --version`) — unit tests and smoke tests run against `test/fixtures/mock-codex.mjs`, so no live API key or Codex account is required to run the test suite.

### Running Tests
```bash
# Run the full unit & integration test suite (Node built-in test runner)
npm test

# Run the end-to-end stdio MCP server smoke test
npm run smoke
```

### Installing Locally for Antigravity Testing
```bash
node scripts/install.mjs
```
This copies the plugin bundle in-place to `~/.gemini/config/plugins/codex-conductor`.

---

## Architecture & Coding Conventions

1. **Zero Runtime Dependencies**:
   - Do **not** add `dependencies` or `devDependencies` to `package.json`. Use Node.js built-in modules (`fs`, `path`, `net`, `child_process`, `node:test`, `node:assert/strict`).
2. **CommonJS + `// @ts-check`**:
   - Core runtime modules in `src/` and `hooks/` use `"use strict";` CommonJS with `// @ts-check` JSDoc annotations.
   - Standalone CLI scripts in `scripts/` and `test/fixtures/mock-codex.mjs` use ESM (`.mjs`).
3. **Cross-Platform Safety (Windows, macOS, Linux)**:
   - Never pass long prompts on the command line; pipe UTF-8 prompts via `stdin` (`"-"`).
   - Never spawn Windows `.cmd` shims with `shell: false` directly; go through `resolveCodexBinary` in `src/codex-resolver.js`.
   - Terminate child process trees cleanly (`taskkill /T /F` on Windows, `SIGTERM` → `SIGKILL` on POSIX).
4. **MCP App CSP Compliance (`ui/`)**:
   - The Sidecar Console runs in an isolated iframe with `default-src 'none'`. Never reference external CDNs, fonts, or scripts in `ui/`. All assets are inlined into a single HTML document by `src/ui-builder.js`.
5. **No Secret Leakage**:
   - Never log, return, or commit API keys, bearer tokens, private URLs, or personal user directories.
6. **Bilingual Documentation**:
   - Keep `README.md` and `docs/README.zh-CN.md` synchronized when adding tools, changing CLI flags, or updating workflows.
   - For a release or UI change, [refresh the screenshots, demo GIFs and social preview](./docs/demo-script.md#refresh-the-images-for-a-release) with the bundled UI and sample data.

---

## Pull Request Checklist

- [ ] `npm test` passes with 0 failures.
- [ ] `npm run smoke` passes with 0 failures.
- [ ] No new runtime dependencies were added to `package.json`.
- [ ] New behavior includes unit tests using dependency injection or `test/fixtures/mock-codex.mjs`.
- [ ] Both `README.md` and `docs/README.zh-CN.md` (and `CHANGELOG.md` if user-facing) are updated.
- [ ] Commit messages follow conventional prefixes (`feat:`, `fix:`, `docs:`, `test:`, `chore:`).
