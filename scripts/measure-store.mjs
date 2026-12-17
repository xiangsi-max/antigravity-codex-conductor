#!/usr/bin/env node
// @ts-check
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);

function parseArgs(argv) {
  const out = {
    check: false,
    writePinned: false,
    storePath: path.join(REPO_ROOT, "src", "store.js"),
    pinnedPath: path.join(REPO_ROOT, "docs", "bench", "v0.9.0-store.json"),
  };
  for (const arg of argv) {
    if (arg === "--check") out.check = true;
    else if (arg === "--write-pinned") out.writePinned = true;
    else if (arg.startsWith("--store=")) out.storePath = path.resolve(arg.slice("--store=".length));
    else if (arg.startsWith("--pinned=")) out.pinnedPath = path.resolve(arg.slice("--pinned=".length));
  }
  return out;
}

function round(n, digits = 3) {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function median(sorted) {
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function buildSeedTasks(taskCount = 200, eventsPerTask = 60) {
  /** @type {Record<string, any>} */
  const tasks = {};
  const msgPad = "Analyzed repository files, applied targeted edits, and verified test output. ".repeat(14);
  for (let i = 0; i < taskCount; i += 1) {
    const id = `cdx_bench_${String(i).padStart(3, "0")}`;
    const ts = new Date(Date.UTC(2026, 11, 1, 0, 0, i)).toISOString();
    const recentEvents = [];
    for (let e = 0; e < eventsPerTask; e += 1) {
      recentEvents.push({
        ts,
        kind: e % 3 === 0 ? "command_execution" : e % 3 === 1 ? "file_change" : "reasoning",
        status: "completed",
        command: e % 3 === 0 ? `npm test -- --grep suite_${i}_${e}` : undefined,
        text: `Step ${e} detail for task ${id}: checking module boundaries and updating state assertions cleanly.`,
        files: e % 3 === 1 ? [{ path: `src/module_${e % 10}.js`, kind: "update" }] : undefined,
      });
    }
    tasks[id] = {
      taskId: id,
      kind: "exec",
      role: "implementer",
      roleLabel: "Implementer",
      title: `Benchmark task #${i} — refactor pipeline and verify assertions`,
      status: "completed",
      phase: "completed",
      cwd: "/workspace/antigravity-codex-conductor",
      worktreePath: null,
      sandbox: "workspace-write",
      autoApprove: true,
      worktree: false,
      ephemeral: false,
      model: "gpt-5.3-codex",
      reasoningEffort: "medium",
      serviceTier: "standard",
      provider: null,
      sessionKey: "/workspace/antigravity-codex-conductor",
      reusedSession: i % 2 === 0,
      compactMode: true,
      codexThreadId: `th_bench_${String(i).padStart(3, "0")}`,
      parentTaskId: null,
      parentThreadId: null,
      exitCode: 0,
      createdAt: ts,
      startedAt: ts,
      updatedAt: ts,
      finishedAt: ts,
      usage: { inputTokens: 12000 + i * 10, cachedInputTokens: 9000, outputTokens: 1500 },
      filesChanged: [{ path: `src/file_${i % 12}.js`, kind: "update" }],
      commandsRunCount: 6,
      eventsCount: eventsPerTask,
      recentEvents,
      lastMessage: msgPad,
      error: null,
    };
  }
  return tasks;
}

function attachWriteProfiler(store) {
  let writes = 0;
  let totalWriteMs = 0;
  if (typeof store._writeNow === "function") {
    const origWriteNow = store._writeNow.bind(store);
    store._writeNow = (...args) => {
      const t0 = process.hrtime.bigint();
      try {
        return origWriteNow(...args);
      } finally {
        totalWriteMs += Number(process.hrtime.bigint() - t0) / 1e6;
        writes += 1;
      }
    };
  } else {
    const origSave = store.save.bind(store);
    store.save = (...args) => {
      const t0 = process.hrtime.bigint();
      try {
        return origSave(...args);
      } finally {
        totalWriteMs += Number(process.hrtime.bigint() - t0) / 1e6;
        writes += 1;
      }
    };
  }
  return () => ({ writes, totalWriteMs });
}

function isDirectEntrypoint(moduleFile) {
  if (!process.argv[1]) return false;
  const norm = (p) => {
    let real;
    try { real = fs.realpathSync(p); } catch { real = path.resolve(p); }
    return process.platform === "win32" ? real.toLowerCase() : real;
  };
  return norm(process.argv[1]) === norm(moduleFile);
}

export async function measureStore(storePath = path.join(REPO_ROOT, "src", "store.js")) {
  const { TaskStore } = require(storePath);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-measure-store-"));
  const seed = buildSeedTasks(200, 60);

  function saveSeed(store) {
    store.save();
    const saved = JSON.parse(fs.readFileSync(store.statePath, "utf8"));
    const count = Object.keys(saved.tasks).length;
    if (count !== Object.keys(seed).length) {
      throw new Error(`Invalid benchmark setup: saved ${count} of ${Object.keys(seed).length} tasks.`);
    }
  }

  try {
    // 1. State size + single sync write latency (20 runs)
    const dir1 = path.join(tmpDir, "sync");
    const store1 = new TaskStore({ dataDir: dir1, saveDelayMs: 50 });
    store1.tasks = structuredClone(seed);
    saveSeed(store1);
    const stateJsonBytes = fs.statSync(store1.statePath).size;

    const writeDurationsMs = [];
    for (let i = 0; i < 20; i += 1) {
      const t0 = process.hrtime.bigint();
      store1.save();
      const dtMs = Number(process.hrtime.bigint() - t0) / 1e6;
      writeDurationsMs.push(dtMs);
    }
    writeDurationsMs.sort((a, b) => a - b);
    const medianWriteMs = round(median(writeDurationsMs), 3);
    const p95WriteMs = round(percentile(writeDurationsMs, 95), 3);

    // 2. Single-window burst: 1000 putTask calls on a single running task (saveDelayMs=50)
    // Pre-insert the running task (keeping exact 200 tasks) so i=0 does not skew with an unrelated prune rmSync.
    const dir2 = path.join(tmpDir, "burst");
    const store2 = new TaskStore({ dataDir: dir2, saveDelayMs: 50 });
    store2.tasks = structuredClone(seed);
    delete store2.tasks.cdx_bench_199;
    const liveTask = {
      ...structuredClone(seed.cdx_bench_000),
      taskId: "cdx_live_burst",
      status: "running",
      phase: "coding",
      finishedAt: null,
      eventsCount: 0,
      recentEvents: [],
    };
    store2.tasks[liveTask.taskId] = liveTask;
    saveSeed(store2);
    const readProf2 = attachWriteProfiler(store2);

    const beforeBurst = readProf2();
    const burstT0 = process.hrtime.bigint();
    for (let i = 0; i < 1000; i += 1) {
      const ts = new Date(Date.UTC(2026, 11, 13, 0, 0, 0, i)).toISOString();
      liveTask.eventsCount = i + 1;
      liveTask.updatedAt = ts;
      liveTask.recentEvents.push({ ts, kind: "reasoning", text: `Burst event #${i}` });
      if (liveTask.recentEvents.length > 60) liveTask.recentEvents.shift();
      store2.putTask(liveTask);
    }
    const callerBlockingMs = Number(process.hrtime.bigint() - burstT0) / 1e6;
    const afterLoop = readProf2();
    await new Promise((r) => setTimeout(r, 150));
    const afterWindow = readProf2();
    const burstWriteCount = afterWindow.writes - beforeBurst.writes;
    const deferredWriteMs = Math.max(0, afterWindow.totalWriteMs - afterLoop.totalWriteMs);
    const totalSyncBlockingMs = callerBlockingMs + deferredWriteMs;
    const callerAvgUsPerEvent = round((callerBlockingMs * 1000) / 1000, 3);
    const avgBlockingUsPerEvent = round((totalSyncBlockingMs * 1000) / 1000, 3);

    // 3. Terminal flush timing + immediate write verification
    const beforeTerminal = readProf2();
    liveTask.status = "completed";
    liveTask.phase = "completed";
    liveTask.finishedAt = new Date(Date.UTC(2026, 11, 13, 0, 1, 0)).toISOString();
    const termT0 = process.hrtime.bigint();
    store2.putTask(liveTask);
    const terminalFlushMs = round(Number(process.hrtime.bigint() - termT0) / 1e6, 3);
    const immediateWriteDelta = readProf2().writes - beforeTerminal.writes;

    // 4. Steady-state stream: default saveDelayMs=400, 1 event every 20ms for 2200ms
    const dir3 = path.join(tmpDir, "steady");
    const store3 = new TaskStore({ dataDir: dir3, saveDelayMs: 400 });
    store3.tasks = structuredClone(seed);
    delete store3.tasks.cdx_bench_199;
    const steadyTask = {
      ...structuredClone(seed.cdx_bench_000),
      taskId: "cdx_live_steady",
      status: "running",
      phase: "coding",
      finishedAt: null,
      eventsCount: 0,
      recentEvents: [],
    };
    store3.tasks[steadyTask.taskId] = steadyTask;
    saveSeed(store3);
    const readProf3 = attachWriteProfiler(store3);

    const beforeSteady = readProf3();
    let steadyEvents = 0;
    const steadyT0 = process.hrtime.bigint();
    await new Promise((resolve) => {
      const iv = setInterval(() => {
        steadyEvents += 1;
        steadyTask.eventsCount = steadyEvents;
        steadyTask.updatedAt = new Date().toISOString();
        steadyTask.recentEvents.push({ ts: steadyTask.updatedAt, kind: "reasoning", text: `Steady #${steadyEvents}` });
        if (steadyTask.recentEvents.length > 60) steadyTask.recentEvents.shift();
        store3.putTask(steadyTask);
        const elapsedMs = Number(process.hrtime.bigint() - steadyT0) / 1e6;
        if (elapsedMs >= 2200) {
          clearInterval(iv);
          resolve();
        }
      }, 20);
    });
    const steadyElapsedSec = Number(process.hrtime.bigint() - steadyT0) / 1e9;
    const steadyWriteCount = readProf3().writes - beforeSteady.writes;
    const steadyWritesPerSec = round(steadyWriteCount / Math.max(steadyElapsedSec, 0.001), 3);

    if (typeof store3.flush === "function") store3.flush();

    return {
      nodeVersion: process.version,
      platform: process.platform,
      fixture: { tasks: 200, eventsPerTask: 60 },
      stateJsonBytes,
      singleWrite: {
        samples: 20,
        medianMs: medianWriteMs,
        p95Ms: p95WriteMs,
      },
      burst: {
        events: 1000,
        saveDelayMs: 50,
        writeCount: burstWriteCount,
        callerBlockingMs: round(callerBlockingMs, 3),
        deferredWriteMs: round(deferredWriteMs, 3),
        syncBlockingMs: round(totalSyncBlockingMs, 3),
        callerAvgUsPerEvent,
        avgBlockingUsPerEvent,
      },
      steadyState: {
        saveDelayMs: 400,
        eventsEmitted: steadyEvents,
        elapsedSec: round(steadyElapsedSec, 3),
        writeCount: steadyWriteCount,
        writesPerSec: steadyWritesPerSec,
      },
      terminalFlush: {
        durationMs: terminalFlushMs,
        immediateWriteDelta,
      },
    };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); } catch {}
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const metrics = await measureStore(opts.storePath);

  if (opts.writePinned) {
    fs.mkdirSync(path.dirname(opts.pinnedPath), { recursive: true });
    const pinned = {
      generatedAt: new Date().toISOString(),
      ...metrics,
    };
    fs.writeFileSync(opts.pinnedPath, `${JSON.stringify(pinned, null, 2)}\n`, "utf8");
    console.log(`Wrote pinned store benchmark to ${opts.pinnedPath}`);
    return;
  }

  if (opts.check) {
    if (!fs.existsSync(opts.pinnedPath)) {
      console.error(`measure-store --check FAILED (platform=${metrics.platform}): pinned benchmark missing at ${opts.pinnedPath}`);
      process.exit(1);
    }
    const pinned = JSON.parse(fs.readFileSync(opts.pinnedPath, "utf8"));
    const failures = [];
    if (metrics.burst.writeCount < 1 || metrics.burst.writeCount > 5) {
      failures.push(`burst writeCount ${metrics.burst.writeCount} not in 1..5`);
    }
    if (metrics.steadyState.writeCount < 1) {
      failures.push(`steadyState writeCount ${metrics.steadyState.writeCount} < 1`);
    }
    if (metrics.steadyState.writesPerSec > 3) {
      failures.push(`steadyState writesPerSec ${metrics.steadyState.writesPerSec} > 3`);
    }
    const pinnedUs = Number(pinned?.burst?.avgBlockingUsPerEvent);
    const maxCallerUs = round(Math.max(pinnedUs * 3, 50), 3);
    // Windows atomic renames, lockfiles, and antivirus scans add deferred I/O jitter.
    // Keep caller CPU/coalescing work under the same strict ceiling on every platform.
    const maxAllowedUs = metrics.platform === "win32"
      ? round(Math.max(pinnedUs * 6, 120), 3)
      : maxCallerUs;
    if (!Number.isFinite(pinnedUs) || pinnedUs <= 0) {
      failures.push(`invalid pinned burst.avgBlockingUsPerEvent in ${opts.pinnedPath}`);
    } else {
      if (metrics.burst.avgBlockingUsPerEvent > maxAllowedUs) {
        failures.push(
          `burst avgBlockingUsPerEvent ${metrics.burst.avgBlockingUsPerEvent}us > ceiling ${maxAllowedUs}us (pinned ${pinnedUs}us)`
        );
      }
      if (metrics.burst.callerAvgUsPerEvent > maxCallerUs) {
        failures.push(
          `burst callerAvgUsPerEvent ${metrics.burst.callerAvgUsPerEvent}us > caller ceiling ${maxCallerUs}us`
        );
      }
    }
    if (metrics.terminalFlush.immediateWriteDelta !== 1) {
      failures.push(`terminalFlush immediateWriteDelta ${metrics.terminalFlush.immediateWriteDelta} !== 1`);
    }
    if (failures.length > 0) {
      console.error(`measure-store --check FAILED (platform=${metrics.platform}, burst ceiling ${maxAllowedUs}us, caller ceiling ${maxCallerUs}us):\n- ` + failures.join("\n- "));
      console.error(JSON.stringify(metrics, null, 2));
      process.exit(1);
    }
    console.log(
      `measure-store --check PASS: platform=${metrics.platform}, state=${metrics.stateJsonBytes}B, burst=${metrics.burst.writeCount} writes (total ${metrics.burst.avgBlockingUsPerEvent}us/evt incl. deferred write, ceiling ${maxAllowedUs}us; caller ${metrics.burst.callerAvgUsPerEvent}us/evt, caller ceiling ${maxCallerUs}us), steady=${metrics.steadyState.writesPerSec} writes/s, terminalFlush=${metrics.terminalFlush.durationMs}ms (immediateWriteDelta=${metrics.terminalFlush.immediateWriteDelta}).`
    );
    return;
  }

  console.log(JSON.stringify(metrics, null, 2));
}

if (isDirectEntrypoint(__filename)) {
  main().catch((err) => {
    console.error("measure-store failed:", err);
    process.exit(1);
  });
}
