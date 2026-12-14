"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const {
  ReviewError,
  capUtf8Bytes,
  resolveReviewScope,
  collectStructuredReviewDiff,
  validateStructuredReviewResult,
  evaluateReviewAcceptance,
} = require("../src/review-engine");

function initRepo(dir, files = { "README.md": "hello\n" }) {
  fs.mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, windowsHide: true });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir, windowsHide: true });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir, windowsHide: true });
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, "utf8");
  }
  execFileSync("git", ["add", "."], { cwd: dir, windowsHide: true });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir, windowsHide: true });
}

test("resolveReviewScope enforces commitSha > baseBranch > uncommitted precedence", () => {
  assert.deepEqual(resolveReviewScope({ commitSha: "abc123", baseBranch: "main" }), {
    kind: "commit",
    ref: "abc123",
    label: "commit:abc123",
  });
  assert.deepEqual(resolveReviewScope({ baseBranch: "origin/main" }), {
    kind: "base",
    ref: "origin/main",
    label: "base:origin/main",
  });
  assert.deepEqual(resolveReviewScope({}), {
    kind: "uncommitted",
    ref: null,
    label: "uncommitted",
  });
});

test("capUtf8Bytes truncates Chinese and emoji strictly on valid UTF-8 boundaries within budget", () => {
  const text = "中文测试🎉边界校验行\n".repeat(400);
  for (const budget of [200, 201, 202, 203, 512, 1024]) {
    const res = capUtf8Bytes(text, budget);
    assert.equal(res.truncated, true);
    assert.ok(!res.text.includes("\uFFFD"), `budget=${budget} produced U+FFFD`);
    assert.ok(Buffer.byteLength(res.text, "utf8") <= budget, `budget=${budget} exceeded limit`);
  }
});

test("collectStructuredReviewDiff handles unborn repos, invalid refs, timeout, maxBuffer, and non-repos without spawning Codex (R07-A)", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-reveng-"));
  const nonRepo = path.join(tmpDir, "non-repo");
  const unbornRepo = path.join(tmpDir, "unborn");
  const realRepo = path.join(tmpDir, "real");
  fs.mkdirSync(nonRepo, { recursive: true });
  fs.mkdirSync(unbornRepo, { recursive: true });

  try {
    // Non-repo
    await assert.rejects(
      collectStructuredReviewDiff(nonRepo, {}),
      (err) => err instanceof ReviewError && err.code === "not_git_repo"
    );

    // Unborn repo with staged + unstaged edits
    execFileSync("git", ["init", "-b", "main"], { cwd: unbornRepo, windowsHide: true });
    fs.writeFileSync(path.join(unbornRepo, "staged.txt"), "staged-line\n", "utf8");
    execFileSync("git", ["add", "staged.txt"], { cwd: unbornRepo, windowsHide: true });
    fs.writeFileSync(path.join(unbornRepo, "staged.txt"), "staged-line\nunstaged-line\n", "utf8");
    const unbornRes = await collectStructuredReviewDiff(unbornRepo, {});
    assert.equal(unbornRes.unborn, true);
    assert.match(unbornRes.diffText, /\+staged-line/);
    assert.match(unbornRes.diffText, /\+unstaged-line/);
    assert.equal(unbornRes.coverage.complete, true);

    // Unborn repo with baseBranch fails explicitly
    await assert.rejects(
      collectStructuredReviewDiff(unbornRepo, { baseBranch: "main" }),
      (err) => err instanceof ReviewError && err.code === "invalid_ref"
    );

    // Real repo invalid refs
    initRepo(realRepo);
    await assert.rejects(
      collectStructuredReviewDiff(realRepo, { baseBranch: "does-not-exist" }),
      (err) => err instanceof ReviewError && err.code === "invalid_ref" && /baseBranch/.test(err.message)
    );
    await assert.rejects(
      collectStructuredReviewDiff(realRepo, { commitSha: "0000000000000000000000000000000000000000" }),
      (err) => err instanceof ReviewError && err.code === "invalid_ref" && /commitSha/.test(err.message)
    );

    // Simulated timeout
    await assert.rejects(
      collectStructuredReviewDiff(realRepo, {}, (_cmd, args, _opts, cb) => {
        if (args.includes("--is-inside-work-tree")) return cb(null, "true\n", "");
        if (args.includes("--verify") && args.includes("HEAD")) return cb(null, "abc\n", "");
        const e = new Error("Command timed out");
        /** @type {any} */ (e).killed = true;
        /** @type {any} */ (e).signal = "SIGTERM";
        cb(e, "", "");
      }),
      (err) => err instanceof ReviewError && err.code === "git_timeout"
    );

    // Simulated maxBuffer
    await assert.rejects(
      collectStructuredReviewDiff(realRepo, {}, (_cmd, args, _opts, cb) => {
        if (args.includes("--is-inside-work-tree")) return cb(null, "true\n", "");
        if (args.includes("--verify") && args.includes("HEAD")) return cb(null, "abc\n", "");
        const e = new Error("stdout maxBuffer length exceeded");
        /** @type {any} */ (e).code = "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
        cb(e, "", "");
      }),
      (err) => err instanceof ReviewError && err.code === "git_max_buffer"
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("validateStructuredReviewResult and evaluateReviewAcceptance strictly enforce schema and coverage (R01-E, R07-A)", () => {
  assert.equal(validateStructuredReviewResult("").ok, false);
  assert.equal(validateStructuredReviewResult("{bad json").ok, false);
  assert.equal(validateStructuredReviewResult("[]").ok, false);
  assert.equal(validateStructuredReviewResult(JSON.stringify({ verdict: "approve", summary: "hi" })).ok, false);
  assert.equal(
    validateStructuredReviewResult(
      JSON.stringify({ verdict: "approve", summary: "hi", riskLevel: "low", findings: [], extra: 1 })
    ).ok,
    false
  );
  assert.equal(
    validateStructuredReviewResult(
      JSON.stringify({ verdict: "ship_it", summary: "hi", riskLevel: "low", findings: [] })
    ).ok,
    false
  );
  assert.equal(
    validateStructuredReviewResult(
      JSON.stringify({
        verdict: "request_changes",
        summary: "bad finding line",
        riskLevel: "high",
        findings: [{ severity: "high", category: "bug", file: "a.js", line: "12", title: "t", detail: "d", suggestion: "s" }],
      })
    ).ok,
    false
  );

  const good = validateStructuredReviewResult(
    JSON.stringify({
      verdict: "approve",
      summary: "All good",
      riskLevel: "low",
      findings: [{ severity: "nit", category: "style", file: "a.js", line: null, title: "t", detail: "d", suggestion: "s" }],
    })
  );
  assert.equal(good.ok, true);

  const accFull = evaluateReviewAcceptance(good.value, { status: "full", complete: true });
  assert.equal(accFull.approved, true);
  assert.equal(accFull.eligible, true);

  const accTrunc = evaluateReviewAcceptance(good.value, { status: "truncated", complete: false, warning: "truncated" });
  assert.equal(accTrunc.approved, false);
  assert.equal(accTrunc.eligible, false);
  assert.ok(accTrunc.blockedReasons.some((r) => /truncated/i.test(r)));

  const accEmpty = evaluateReviewAcceptance(good.value, { status: "empty", complete: false, warning: "empty" });
  assert.equal(accEmpty.approved, false);
});

test("collectStructuredReviewDiff marks binary-only and mixed binary diffs as incomplete and blocks auto-approve", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-re-bin-"));
  try {
    initRepo(tmpDir);
    // Commit an initial binary file, then modify it (binary-only change)
    const binPath = path.join(tmpDir, "asset.bin");
    fs.writeFileSync(binPath, Buffer.from([0x00, 0x01, 0x02, 0x03, 0xff, 0xfe]));
    execFileSync("git", ["add", "asset.bin"], { cwd: tmpDir, windowsHide: true });
    execFileSync("git", ["commit", "-m", "add binary"], { cwd: tmpDir, windowsHide: true });
    fs.writeFileSync(binPath, Buffer.from([0x00, 0x09, 0x08, 0x07, 0xff, 0xaa]));

    const binOnly = await collectStructuredReviewDiff(tmpDir, {});
    assert.equal(binOnly.coverage.status, "binary_only");
    assert.equal(binOnly.coverage.complete, false);
    assert.ok(binOnly.coverage.binaryFiles.includes("asset.bin"));
    const accBinOnly = evaluateReviewAcceptance(
      { verdict: "approve", summary: "ok", riskLevel: "low", findings: [] },
      binOnly.coverage
    );
    assert.equal(accBinOnly.approved, false);
    assert.equal(accBinOnly.eligible, false);

    // Add a text change alongside the binary change -> still incomplete (partial_binary)
    fs.writeFileSync(path.join(tmpDir, "README.md"), "hello\ntext edit\n", "utf8");
    const mixed = await collectStructuredReviewDiff(tmpDir, {});
    assert.equal(mixed.coverage.status, "partial_binary");
    assert.equal(mixed.coverage.complete, false);
    assert.equal(mixed.coverage.hasTextDiff, true);
    assert.ok(mixed.coverage.binaryFiles.includes("asset.bin"));
    const accMixed = evaluateReviewAcceptance(
      { verdict: "approve", summary: "ok", riskLevel: "low", findings: [] },
      mixed.coverage
    );
    assert.equal(accMixed.approved, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 12, retryDelay: 80 });
  }
});

test("E1 & E2: empty/merge commits block auto-approve while root/normal/rename commits pass; mixed tracked+untracked blocks uncommitted only", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-re-e1e2-"));
  try {
    initRepo(tmpDir);
    const rootSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: tmpDir, encoding: "utf8", windowsHide: true }).trim();

    // 1. Root commit has real creation patch -> full coverage & approved
    const rootDiff = await collectStructuredReviewDiff(tmpDir, { commitSha: rootSha });
    assert.equal(rootDiff.coverage.status, "full");
    assert.equal(rootDiff.coverage.complete, true);
    assert.match(rootDiff.diffText, /^diff --git /m);
    assert.equal(
      evaluateReviewAcceptance({ verdict: "approve", summary: "ok", riskLevel: "low", findings: [] }, rootDiff.coverage).approved,
      true
    );

    // 2. Empty commit (--allow-empty) -> empty coverage & blocked
    execFileSync("git", ["commit", "--allow-empty", "-m", "empty commit"], { cwd: tmpDir, windowsHide: true });
    const emptySha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: tmpDir, encoding: "utf8", windowsHide: true }).trim();
    const emptyDiff = await collectStructuredReviewDiff(tmpDir, { commitSha: emptySha });
    assert.equal(emptyDiff.coverage.status, "empty");
    assert.equal(emptyDiff.coverage.complete, false);
    assert.equal(emptyDiff.diffText.trim(), "");
    assert.equal(
      evaluateReviewAcceptance({ verdict: "approve", summary: "ok", riskLevel: "low", findings: [] }, emptyDiff.coverage).approved,
      false
    );

    // 3. Normal commit & rename commit -> full coverage
    fs.writeFileSync(path.join(tmpDir, "README.md"), "hello\nv2\n", "utf8");
    execFileSync("git", ["add", "README.md"], { cwd: tmpDir, windowsHide: true });
    execFileSync("git", ["commit", "-m", "normal edit"], { cwd: tmpDir, windowsHide: true });
    const normalSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: tmpDir, encoding: "utf8", windowsHide: true }).trim();
    const normalDiff = await collectStructuredReviewDiff(tmpDir, { commitSha: normalSha });
    assert.equal(normalDiff.coverage.status, "full");
    assert.equal(normalDiff.coverage.complete, true);
    assert.match(normalDiff.diffText, /^\+v2$/m);

    execFileSync("git", ["mv", "README.md", "DOC.md"], { cwd: tmpDir, windowsHide: true });
    execFileSync("git", ["commit", "-m", "rename only"], { cwd: tmpDir, windowsHide: true });
    const renameSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: tmpDir, encoding: "utf8", windowsHide: true }).trim();
    const renameDiff = await collectStructuredReviewDiff(tmpDir, { commitSha: renameSha });
    assert.equal(renameDiff.coverage.status, "full");
    assert.equal(renameDiff.coverage.complete, true);
    assert.match(renameDiff.diffText, /^diff --git /m);

    // 4. Clean merge commit with no conflict diff -> empty coverage & blocked
    execFileSync("git", ["checkout", "-b", "side"], { cwd: tmpDir, windowsHide: true });
    fs.writeFileSync(path.join(tmpDir, "side.txt"), "side branch\n", "utf8");
    execFileSync("git", ["add", "side.txt"], { cwd: tmpDir, windowsHide: true });
    execFileSync("git", ["commit", "-m", "side work"], { cwd: tmpDir, windowsHide: true });
    execFileSync("git", ["checkout", "main"], { cwd: tmpDir, windowsHide: true });
    fs.writeFileSync(path.join(tmpDir, "main.txt"), "main branch\n", "utf8");
    execFileSync("git", ["add", "main.txt"], { cwd: tmpDir, windowsHide: true });
    execFileSync("git", ["commit", "-m", "main work"], { cwd: tmpDir, windowsHide: true });
    execFileSync("git", ["merge", "--no-ff", "side", "-m", "clean merge"], { cwd: tmpDir, windowsHide: true });
    const mergeSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: tmpDir, encoding: "utf8", windowsHide: true }).trim();
    const mergeDiff = await collectStructuredReviewDiff(tmpDir, { commitSha: mergeSha });
    assert.equal(mergeDiff.coverage.status, "empty");
    assert.equal(mergeDiff.coverage.complete, false);
    assert.equal(
      evaluateReviewAcceptance({ verdict: "approve", summary: "ok", riskLevel: "low", findings: [] }, mergeDiff.coverage).approved,
      false
    );

    // 5. E2: Mixed tracked edit + untracked file blocks uncommitted scope, but does NOT block baseBranch or commitSha scopes
    fs.writeFileSync(path.join(tmpDir, "main.txt"), "main branch updated\n", "utf8");
    fs.writeFileSync(path.join(tmpDir, "untracked.js"), "console.log('not staged');\n", "utf8");

    const uncommittedMixed = await collectStructuredReviewDiff(tmpDir, {});
    assert.equal(uncommittedMixed.coverage.status, "partial_untracked");
    assert.equal(uncommittedMixed.coverage.complete, false);
    assert.ok(uncommittedMixed.coverage.untrackedFiles.includes("untracked.js"));
    assert.match(uncommittedMixed.coverage.warning || "", /git add/i);
    assert.equal(
      evaluateReviewAcceptance({ verdict: "approve", summary: "ok", riskLevel: "low", findings: [] }, uncommittedMixed.coverage).approved,
      false
    );

    // Explicit baseBranch scope ignores out-of-scope working-tree untracked files
    const baseScoped = await collectStructuredReviewDiff(tmpDir, { baseBranch: "side" });
    assert.equal(baseScoped.coverage.status, "full");
    assert.equal(baseScoped.coverage.complete, true);
    assert.equal(
      evaluateReviewAcceptance({ verdict: "approve", summary: "ok", riskLevel: "low", findings: [] }, baseScoped.coverage).approved,
      true
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 12, retryDelay: 80 });
  }
});

test("Docs & MCP contract consistency: README/zh-CN/CHANGELOG match reviewAcceptance (eligible/approved) and reviewCoverage.status enum", () => {
  const repoRoot = path.resolve(__dirname, "..");
  const acc = evaluateReviewAcceptance(
    { verdict: "approve", summary: "clean", riskLevel: "low", findings: [] },
    { status: "full", complete: true }
  );
  assert.equal(typeof acc.eligible, "boolean");
  assert.equal(typeof acc.approved, "boolean");
  assert.equal(Object.prototype.hasOwnProperty.call(acc, "canAutoApprove"), false);

  const expectedStatuses = [
    "full",
    "truncated",
    "binary_only",
    "partial_binary",
    "partial_untracked",
    "empty",
    "untracked_only",
  ];
  for (const rel of ["README.md", path.join("docs", "README.zh-CN.md"), "CHANGELOG.md"]) {
    const text = fs.readFileSync(path.join(repoRoot, rel), "utf8");
    assert.ok(!/\bcanAutoApprove\b/.test(text), `${rel} must not reference stale reviewAcceptance.canAutoApprove`);
    assert.match(text, /reviewAcceptance/, `${rel} must document reviewAcceptance`);
    assert.match(text, /\beligible\b/, `${rel} must document reviewAcceptance.eligible`);
    assert.match(text, /\bapproved\b/, `${rel} must document reviewAcceptance.approved`);
    for (const status of expectedStatuses) {
      assert.ok(text.includes(status), `${rel} must document reviewCoverage.status value "${status}"`);
    }
  }
});
