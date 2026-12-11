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
