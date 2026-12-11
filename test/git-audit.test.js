"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const {
  getGitRoot,
  snapshotGitWorkspace,
  computeGitDelta,
  buildScopedDiff,
  capUtf8,
} = require("../src/git-audit");

function initTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-git-audit-"));
  execFileSync("git", ["init"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir, stdio: "ignore" });
  fs.writeFileSync(path.join(dir, "tracked.js"), "const v = 1;\n", "utf8");
  fs.writeFileSync(path.join(dir, "dirty-before.js"), "const pre = 1;\n", "utf8");
  fs.writeFileSync(path.join(dir, "to-delete.js"), "const gone = 1;\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "initial"], { cwd: dir, stdio: "ignore" });
  return dir;
}

test("git-audit excludes pre-existing dirty files and captures modified, untracked, deleted, and committed task changes", async () => {
  const repoDir = initTempRepo();
  try {
    // Pre-existing dirty modification before the task starts
    fs.writeFileSync(path.join(repoDir, "dirty-before.js"), "const pre = 2;\n", "utf8");

    const root = await getGitRoot(repoDir);
    assert.equal(fs.realpathSync.native(root), fs.realpathSync.native(repoDir));

    const beforeSnap = await snapshotGitWorkspace(repoDir);
    assert.ok(beforeSnap && beforeSnap.head);

    // Task modifies tracked.js, adds new-file.js, deletes to-delete.js, and commits committed.js
    fs.writeFileSync(path.join(repoDir, "committed.js"), "export const c = true;\n", "utf8");
    execFileSync("git", ["add", "committed.js"], { cwd: repoDir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "task commit"], { cwd: repoDir, stdio: "ignore" });

    fs.writeFileSync(path.join(repoDir, "tracked.js"), "const v = 2;\n", "utf8");
    fs.writeFileSync(path.join(repoDir, "new-file.js"), "export const n = 1;\n", "utf8");
    fs.unlinkSync(path.join(repoDir, "to-delete.js"));

    const afterSnap = await snapshotGitWorkspace(repoDir);
    const delta = await computeGitDelta(beforeSnap, afterSnap);

    assert.equal(delta.available, true);
    assert.equal(delta.headChanged, true);
    assert.ok(delta.committedFiles.includes("committed.js"));
    assert.ok(delta.allTouchedFiles.includes("tracked.js"));
    assert.ok(delta.allTouchedFiles.includes("new-file.js"));
    assert.ok(delta.allTouchedFiles.includes("to-delete.js"));
    assert.ok(delta.allTouchedFiles.includes("committed.js"));
    assert.ok(!delta.allTouchedFiles.includes("dirty-before.js"), "Pre-existing dirty file must be excluded");

    const scoped = await buildScopedDiff(repoDir, delta.allTouchedFiles);
    assert.equal(scoped.available, true);
    assert.equal(scoped.scoped, true);
    assert.match(scoped.patch, /const v = 2/);
    assert.ok(!/dirty-before\.js/.test(scoped.patch));

    const emptyDiff = await buildScopedDiff(repoDir, []);
    assert.equal(emptyDiff.available, true);
    assert.equal(emptyDiff.scoped, true);
    assert.match(emptyDiff.patch, /No workspace changes/);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
});

test("git-audit handles unborn initial commits, spaces/brackets/Unicode filenames, untracked previews, mismatched roots, and UTF-8 cap boundaries", async () => {
  const unbornRepo = fs.mkdtempSync(path.join(os.tmpdir(), "cc-git-unborn-"));
  const otherRepo = initTempRepo();
  try {
    execFileSync("git", ["init"], { cwd: unbornRepo, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: unbornRepo, stdio: "ignore" });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: unbornRepo, stdio: "ignore" });
    fs.mkdirSync(path.join(unbornRepo, "src"), { recursive: true });
    fs.mkdirSync(path.join(unbornRepo, "docs"), { recursive: true });

    const beforeUnborn = await snapshotGitWorkspace(unbornRepo);
    assert.ok(beforeUnborn);
    assert.equal(beforeUnborn.unborn, true);
    assert.equal(beforeUnborn.head, null);

    // Commit first file from unborn state + create staged/untracked files with special names
    fs.writeFileSync(path.join(unbornRepo, "init.js"), "export const first = true;\n", "utf8");
    execFileSync("git", ["add", "init.js"], { cwd: unbornRepo, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "initial commit"], { cwd: unbornRepo, stdio: "ignore" });

    fs.writeFileSync(path.join(unbornRepo, "src", "a [1].js"), "export const bracket = 1;\n", "utf8");
    fs.writeFileSync(path.join(unbornRepo, "docs", "中文 文件.md"), "# 标题\n", "utf8");
    fs.writeFileSync(path.join(unbornRepo, "src", "staged.js"), "export const s = 2;\n", "utf8");
    execFileSync("git", ["add", "src/staged.js"], { cwd: unbornRepo, stdio: "ignore" });

    const afterSnap = await snapshotGitWorkspace(unbornRepo);
    const delta = await computeGitDelta(beforeUnborn, afterSnap);
    assert.equal(delta.available, true);
    assert.ok(delta.committedFiles.includes("init.js"));
    assert.ok(delta.allTouchedFiles.includes("src/a [1].js"));
    assert.ok(delta.allTouchedFiles.includes("docs/中文 文件.md"));
    assert.ok(delta.allTouchedFiles.includes("src/staged.js"));

    const scoped = await buildScopedDiff(unbornRepo, delta.allTouchedFiles, undefined, undefined, {
      headBefore: beforeUnborn.head,
    });
    assert.equal(scoped.available, true);
    assert.match(scoped.patch, /export const first = true/);
    assert.match(scoped.patch, /export const bracket = 1/);
    assert.match(scoped.patch, /export const s = 2/);

    // Mismatched root rejection
    const otherSnap = await snapshotGitWorkspace(otherRepo);
    const mismatched = await computeGitDelta(beforeUnborn, otherSnap);
    assert.equal(mismatched.available, false);
    assert.match(mismatched.reason, /Mismatched worktree roots/i);

    // UTF-8 multi-byte emoji truncation never splits a surrogate / continuation byte and stays <= maxBytes
    const emojiStr = "🚀".repeat(40);
    const capped = capUtf8(emojiStr, 90);
    assert.equal(capped.truncated, true);
    assert.ok(Buffer.byteLength(capped.text, "utf8") <= 90);
    assert.equal(capped.text.includes("\uFFFD"), false);

    // SHA-256 repository unborn -> first commit scoped diff (when installed Git supports sha256)
    const shaRepo = fs.mkdtempSync(path.join(os.tmpdir(), "cc-git-sha256-"));
    try {
      let supportsSha256 = true;
      try {
        execFileSync("git", ["init", "--object-format=sha256"], { cwd: shaRepo, stdio: "ignore" });
      } catch {
        supportsSha256 = false;
      }
      if (supportsSha256) {
        execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: shaRepo, stdio: "ignore" });
        execFileSync("git", ["config", "user.name", "Test"], { cwd: shaRepo, stdio: "ignore" });
        const b256 = await snapshotGitWorkspace(shaRepo);
        assert.equal(b256.unborn, true);
        fs.writeFileSync(path.join(shaRepo, "sha.js"), "export const sha256Repo = true;\n", "utf8");
        execFileSync("git", ["add", "sha.js"], { cwd: shaRepo, stdio: "ignore" });
        execFileSync("git", ["commit", "-m", "sha256 init"], { cwd: shaRepo, stdio: "ignore" });
        const a256 = await snapshotGitWorkspace(shaRepo);
        const d256 = await computeGitDelta(b256, a256);
        assert.ok(d256.committedFiles.includes("sha.js"));
        const s256 = await buildScopedDiff(shaRepo, d256.allTouchedFiles, undefined, undefined, {
          headBefore: b256.head,
        });
        assert.equal(s256.available, true);
        assert.match(s256.patch, /export const sha256Repo = true/);
      }
    } finally {
      fs.rmSync(shaRepo, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(unbornRepo, { recursive: true, force: true });
    fs.rmSync(otherRepo, { recursive: true, force: true });
  }
});
