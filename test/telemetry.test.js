"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { TelemetryStore } = require("../src/telemetry");

test("TelemetryStore records runs, computes 7-day summaries, respects privacy switches, and clears", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-telemetry-"));
  const fixedNow = Date.parse("2026-12-11T12:00:00.000Z");
  try {
    const store = new TelemetryStore({ dataDir: tmpDir, now: () => fixedNow });

    assert.equal(
      store.record({
        taskId: "t1",
        role: "implementer",
        title: "Secret task title",
        status: "completed",
        cwd: "/repo/alpha",
        startedAt: "2026-12-11T10:00:00.000Z",
        finishedAt: "2026-12-11T10:00:30.000Z",
        reusedSession: true,
        compactMode: true,
        savedHandoffChars: 1200,
        usage: { inputTokens: 100, cachedInputTokens: 60, outputTokens: 50 },
      }),
      true
    );

    assert.equal(
      store.record(
        {
          taskId: "t2",
          role: "reviewer",
          title: "Should be scrubbed",
          status: "failed",
          cwd: "/repo/beta",
          startedAt: "2026-12-10T10:00:00.000Z",
          finishedAt: "2026-12-10T10:00:10.000Z",
          usage: { inputTokens: 200, cachedInputTokens: 0, outputTokens: 40 },
        },
        { hideTelemetryContent: true }
      ),
      true
    );

    // Disabled via persisted setting
    assert.equal(
      store.record({ taskId: "t3", status: "completed" }, { telemetryEnabled: false }),
      false
    );

    const rows = store.readAll();
    assert.equal(rows.length, 2);
    assert.equal(rows[0].title, "Secret task title");
    assert.equal(rows[1].title, undefined);

    const summary = store.summarize({ days: 7, now: fixedNow });
    assert.equal(summary.totalRuns, 2);
    assert.equal(summary.completedRuns, 1);
    assert.equal(summary.failedRuns, 1);
    assert.equal(summary.successRate, 50);
    assert.equal(summary.totalTokens, 390);
    assert.equal(summary.totalCachedTokens, 60);
    assert.equal(summary.cacheHitRate, 20);
    assert.equal(summary.reusedSessionRuns, 1);
    assert.equal(summary.estimatedTokensSaved, 360);
    assert.equal(summary.avgDurationSec, 20);
    assert.equal(summary.dailyTrend.length, 7);
    assert.equal(summary.byRole.implementer.runs, 1);
    assert.equal(summary.byRole.reviewer.tokens, 240);
    assert.equal(summary.byProject.length, 2);

    // Env switches: CODEX_TELEMETRY=0 and CODEX_TELEMETRY_CONTENT=0
    const disabledEnvStore = new TelemetryStore({
      dataDir: tmpDir,
      env: { CODEX_TELEMETRY: "0" },
    });
    assert.equal(disabledEnvStore.record({ taskId: "t4", status: "completed" }), false);

    const scrubbedEnvStore = new TelemetryStore({
      dataDir: tmpDir,
      env: { CODEX_TELEMETRY_CONTENT: "0" },
      now: () => fixedNow,
    });
    assert.equal(
      scrubbedEnvStore.record({
        taskId: "t5",
        title: "Env scrubbed title",
        status: "completed",
      }),
      true
    );
    assert.equal(scrubbedEnvStore.readAll().find((r) => r.taskId === "t5").title, undefined);

    store.clear();
    assert.equal(store.readAll().length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("TelemetryStore prunes atomically to maxRecords after the byte and write thresholds", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-telemetry-prune-"));
  try {
    const store = new TelemetryStore({ dataDir: tmpDir, maxRecords: 4 });
    for (let index = 0; index < 30; index += 1) {
      store.record({
        taskId: `task-${index}`,
        title: `record-${index}-${"x".repeat(100)}`,
        status: "completed",
        finishedAt: new Date(Date.UTC(2026, 11, 14, 0, 0, index)).toISOString(),
      });
    }
    const records = store.readAll();
    assert.equal(records.length, 4);
    assert.deepEqual(records.map((record) => record.taskId), ["task-26", "task-27", "task-28", "task-29"]);
    assert.equal(fs.readdirSync(tmpDir).some((name) => name.includes("telemetry.jsonl.tmp-")), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("TelemetryStore skips full readAll scans while early appends remain under the size threshold", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-telemetry-fast-"));
  try {
    const store = new TelemetryStore({ dataDir: tmpDir, maxRecords: 100 });
    const readAll = store.readAll.bind(store);
    let scanCount = 0;
    store.readAll = () => {
      scanCount += 1;
      return readAll();
    };
    for (let index = 0; index < 5; index += 1) {
      store.record({ taskId: `early-${index}`, status: "completed" });
    }
    assert.equal(scanCount, 0);
    assert.ok(fs.statSync(store.telemetryPath).size < store.maxRecords * 120);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
