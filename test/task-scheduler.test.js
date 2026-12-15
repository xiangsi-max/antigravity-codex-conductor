"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { TaskScheduler } = require("../src/task-scheduler");

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("TaskScheduler enforces maxConcurrent for immediate read-only and cross-repo tasks (R02-A, R02-B, R07-B)", async () => {
  const scheduler = new TaskScheduler({ maxConcurrent: 4 });
  const runs = [];
  let active = 0;
  let peak = 0;

  const startTask = (id, lockKey = "") => {
    const runGate = deferred();
    const state = { taskId: id, status: "running" };
    return scheduler.schedule({
      taskId: id,
      lockKey,
      onCreate: ({ queued }) => {
        state.status = queued ? "queued" : "running";
        return state;
      },
      getTask: () => state,
      prepare: async () => {
        await new Promise((r) => setTimeout(r, 15));
        return { prepared: true };
      },
      launch: () => {
        active += 1;
        if (active > peak) peak = active;
        const child = new EventEmitter();
        runs.push({ id, gate: runGate, child });
        return {
          child,
          run: async () => {
            await runGate.promise;
            active -= 1;
            state.status = "completed";
          },
        };
      },
    });
  };

  // 5 concurrent cross-repo writes -> peak 4, 5th rejected
  const results = await Promise.allSettled([
    startTask("t1", "repo-1"),
    startTask("t2", "repo-2"),
    startTask("t3", "repo-3"),
    startTask("t4", "repo-4"),
    startTask("t5", "repo-5"),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 4);
  assert.equal(results.filter((r) => r.status === "rejected").length, 1);
  assert.equal(peak, 4);
  assert.equal(scheduler.activeSlotCount(), 4);

  // Release 1 -> retry t5 succeeds
  runs[0].gate.resolve();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(scheduler.activeSlotCount(), 3);
  await startTask("t5-retry", "repo-5");
  assert.equal(scheduler.activeSlotCount(), 4);

  for (const r of runs) r.gate.resolve();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(scheduler.activeSlotCount(), 0);
});

test("TaskScheduler serializes same-repo writers FIFO without consuming global slots while queued (R02-C)", async () => {
  const scheduler = new TaskScheduler({ maxConcurrent: 4 });
  const order = [];
  let repoAActive = 0;
  let repoAPeak = 0;
  const gates = new Map();

  const enqueue = (id, lockKey) => {
    const g = deferred();
    gates.set(id, g);
    const task = { taskId: id, status: "running" };
    return scheduler.schedule({
      taskId: id,
      lockKey,
      onCreate: ({ queued }) => {
        task.status = queued ? "queued" : "running";
        return task;
      },
      getTask: () => task,
      launch: () => {
        if (lockKey === "repo-a") {
          repoAActive += 1;
          if (repoAActive > repoAPeak) repoAPeak = repoAActive;
          order.push(id);
        }
        return {
          child: new EventEmitter(),
          run: async () => {
            await g.promise;
            if (lockKey === "repo-a") repoAActive -= 1;
            task.status = "completed";
          },
        };
      },
    });
  };

  // Enqueue 5 writes on repo-a
  for (let i = 1; i <= 5; i += 1) {
    const t = await enqueue(`a${i}`, "repo-a");
    assert.equal(t.status, i === 1 ? "running" : "queued");
  }
  assert.equal(scheduler.activeSlotCount(), 1, "queued repo-a writers must not occupy global slots");

  // 3 other repos can fill the remaining 3 slots simultaneously
  await enqueue("b1", "repo-b");
  await enqueue("c1", "repo-c");
  await enqueue("d1", "repo-d");
  assert.equal(scheduler.activeSlotCount(), 4);

  // Release a1 while b1/c1/d1 still hold 3 slots -> a2 should take the freed slot!
  gates.get("a1").resolve();
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(repoAPeak, 1);
  assert.deepEqual(order, ["a1", "a2"]);

  for (const id of ["b1", "c1", "d1", "a2", "a3", "a4", "a5"]) {
    gates.get(id).resolve();
    await new Promise((r) => setTimeout(r, 15));
  }
  assert.deepEqual(order, ["a1", "a2", "a3", "a4", "a5"]);
  assert.equal(repoAPeak, 1);
  assert.equal(scheduler.activeSlotCount(), 0);
});

test("TaskScheduler removes a queued entry when its creation callback throws", async () => {
  const scheduler = new TaskScheduler({ maxConcurrent: 1 });
  const gate = deferred();
  let promoted = false;
  const firstTask = { taskId: "create-failure-holder", status: "running" };
  await scheduler.schedule({
    taskId: firstTask.taskId,
    lockKey: "repo-create-failure",
    onCreate: () => firstTask,
    getTask: () => firstTask,
    launch: () => ({ child: new EventEmitter(), run: () => gate.promise }),
  });

  await assert.rejects(scheduler.schedule({
    taskId: "create-failure-queued",
    lockKey: "repo-create-failure",
    onCreate: () => { throw new Error("persist failed"); },
    getTask: () => null,
    launch: () => { promoted = true; return { child: new EventEmitter(), run: async () => {} }; },
  }), /persist failed/);

  gate.resolve();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(promoted, false);
  assert.equal(scheduler.activeSlotCount(), 0);
  assert.equal(scheduler._entries.has("create-failure-queued"), false);
});

test("TaskScheduler cancel during prepare or queue guarantees 0 launches, single finish event, and clean slot release (R03-A, R03-B)", async () => {
  const scheduler = new TaskScheduler({ maxConcurrent: 1 });
  const prepGate = deferred();
  let spawnCalls = 0;
  let finishEmits = 0;
  let abortCalled = false;
  let prepCleaned = false;
  const task = { taskId: "t-prep", status: "running" };

  const schedPromise = scheduler.schedule({
    taskId: "t-prep",
    lockKey: "repo-x",
    onCreate: () => task,
    getTask: () => task,
    prepare: async (ctx) => {
      ctx.onCancel(() => {
        abortCalled = true;
      });
      await prepGate.promise;
      return { lockHandle: "h1" };
    },
    launch: () => {
      spawnCalls += 1;
      return { child: new EventEmitter(), run: async () => {} };
    },
    onCleanupPrep: () => {
      prepCleaned = true;
    },
    onEmitFinished: () => {
      finishEmits += 1;
    },
  });

  await new Promise((r) => setTimeout(r, 15));
  assert.equal(scheduler.getEntryState("t-prep"), "preparing");

  const c1 = await scheduler.cancel("t-prep", "abort prep", {
    persistCancelled: () => {
      task.status = "cancelled";
      return null;
    },
  });
  const c2 = await scheduler.cancel("t-prep", "duplicate", {
    persistCancelled: () => null,
  });
  assert.equal(c1.cancelled, true);
  assert.equal(c2.cancelled, false);
  assert.equal(abortCalled, true);

  // Release prepare gate AFTER cancel
  prepGate.resolve();
  await schedPromise;
  await new Promise((r) => setTimeout(r, 25));

  assert.equal(spawnCalls, 0, "must never launch after cancel during prepare");
  assert.equal(prepCleaned, true, "prep cleanup must still run when prepare resolves after cancel");
  assert.equal(finishEmits, 1, "onEmitFinished must fire exactly once");
  assert.equal(task.status, "cancelled");
  assert.equal(scheduler.activeSlotCount(), 0);
  assert.equal(scheduler.isRepoLocked("repo-x"), false);
});

test("TaskScheduler E3: external lock wait yields global slot, preserves local FIFO, handles cancel/timeout, and releases once", async () => {
  const scheduler = new TaskScheduler({ maxConcurrent: 1 });
  const extGate = deferred();
  const readGate = deferred();
  const order = [];
  let extReleaseCount = 0;
  let finishA = 0;

  // 1. Task A contends on an external lock -> yields slot immediately so unrelated read B runs on maxConcurrent=1
  const taskA = { taskId: "ext-a", status: "running" };
  let aSettled;
  const aDone = new Promise((r) => { aSettled = r; });

  await scheduler.schedule({
    taskId: "ext-a",
    lockKey: "repo-a",
    onCreate: () => taskA,
    getTask: () => taskA,
    onExternalLockWait: () => { taskA.status = "queued"; },
    acquireExternalLock: async (ctx) => {
      ctx.onWaitingExternalLock();
      await extGate.promise;
      return {
        release: () => {
          extReleaseCount += 1;
        },
      };
    },
    launch: () => ({
      child: null,
      run: async () => {
        order.push("ext-a");
        taskA.status = "completed";
      },
    }),
    onEmitFinished: () => {
      finishA += 1;
      aSettled();
    },
  });

  assert.equal(taskA.status, "queued");
  assert.equal(scheduler.getEntryState("ext-a"), "waiting_external_lock");
  assert.equal(scheduler.activeSlotCount(), 0, "waiting on external lock must consume 0 global slots");

  // 2. Local FIFO writer A2 on same repo queues behind A without consuming a global slot
  const taskA2 = { taskId: "ext-a2", status: "queued" };
  let a2Settled;
  const a2Done = new Promise((r) => { a2Settled = r; });
  await scheduler.schedule({
    taskId: "ext-a2",
    lockKey: "repo-a",
    onCreate: () => taskA2,
    getTask: () => taskA2,
    launch: () => ({
      child: null,
      run: async () => {
        order.push("ext-a2");
        taskA2.status = "completed";
      },
    }),
    onEmitFinished: () => a2Settled(),
  });
  assert.equal(scheduler.activeSlotCount(), 0);

  // 3. Unrelated read B takes the sole slot and runs while A waits on external lock
  const taskB = { taskId: "read-b", status: "running" };
  let bSettled;
  const bDone = new Promise((r) => { bSettled = r; });
  await scheduler.schedule({
    taskId: "read-b",
    onCreate: () => taskB,
    getTask: () => taskB,
    launch: () => ({
      child: null,
      run: async () => {
        order.push("read-b-start");
        await readGate.promise;
        order.push("read-b-end");
        taskB.status = "completed";
      },
    }),
    onEmitFinished: () => bSettled(),
  });
  assert.equal(scheduler.activeSlotCount(), 1);

  // 4. While B holds the sole slot, another immediate read C is rejected (maxConcurrent=1 enforced!)
  await assert.rejects(
    scheduler.schedule({
      taskId: "read-c",
      onCreate: () => ({ taskId: "read-c" }),
      getTask: () => ({ taskId: "read-c" }),
      launch: () => ({ child: null, run: async () => {} }),
    }),
    /Max concurrent Codex workers \(1\) reached/
  );

  // 5. External lock releases while B is still running -> A enters waiting_slot without exceeding maxConcurrent=1
  extGate.resolve();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(scheduler.getEntryState("ext-a"), "waiting_slot");
  assert.equal(scheduler.activeSlotCount(), 1);

  // 6. Release B -> A acquires slot, completes, releases external lock ONCE, then A2 runs FIFO
  readGate.resolve();
  await Promise.all([bDone, aDone, a2Done]);
  assert.deepEqual(order, ["read-b-start", "read-b-end", "ext-a", "ext-a2"]);
  assert.equal(extReleaseCount, 1, "external lock must be released exactly once");
  assert.equal(finishA, 1, "onEmitFinished must fire exactly once");
  assert.equal(scheduler.activeSlotCount(), 0);
  assert.equal(scheduler.isRepoLocked("repo-a"), false);

  // 7. Cancel while waiting on external lock -> 0 spawns, external lock (even if raced) released once, finish emitted once
  const cancelGate = deferred();
  let racedRelease = 0;
  let cancelSpawn = 0;
  let cancelFinish = 0;
  const taskCancel = { taskId: "ext-cancel", status: "running" };
  await scheduler.schedule({
    taskId: "ext-cancel",
    lockKey: "repo-c",
    onCreate: () => taskCancel,
    getTask: () => taskCancel,
    onExternalLockWait: () => { taskCancel.status = "queued"; },
    acquireExternalLock: async (ctx) => {
      ctx.onWaitingExternalLock();
      await cancelGate.promise;
      return { release: () => { racedRelease += 1; } };
    },
    launch: () => {
      cancelSpawn += 1;
      return { child: null, run: async () => {} };
    },
    onEmitFinished: () => { cancelFinish += 1; },
  });
  const cRes = await scheduler.cancel("ext-cancel", "stop ext wait", {
    persistCancelled: () => { taskCancel.status = "cancelled"; return null; },
  });
  assert.equal(cRes.cancelled, true);
  cancelGate.resolve();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(cancelSpawn, 0);
  assert.equal(racedRelease, 1, "raced external lock after cancel must be released once");
  assert.equal(cancelFinish, 1);
  assert.equal(scheduler.activeSlotCount(), 0);
  assert.equal(scheduler.isRepoLocked("repo-c"), false);

  // 8. Timeout during external lock wait -> marks failed via onPrepareError, releases repo lock, leaves 0 slots leaked
  const taskTimeout = { taskId: "ext-timeout", status: "running", error: null };
  let timeoutDoneResolve;
  const timeoutDone = new Promise((r) => { timeoutDoneResolve = r; });
  await scheduler.schedule({
    taskId: "ext-timeout",
    lockKey: "repo-d",
    onCreate: () => taskTimeout,
    getTask: () => taskTimeout,
    onExternalLockWait: () => { taskTimeout.status = "queued"; },
    acquireExternalLock: async (ctx) => {
      ctx.onWaitingExternalLock();
      await new Promise((r) => setTimeout(r, 15));
      throw new Error("ELOCKTIMEOUT simulated");
    },
    onPrepareError: (err) => {
      taskTimeout.status = "failed";
      taskTimeout.error = err.message;
    },
    launch: () => ({ child: null, run: async () => {} }),
    onEmitFinished: () => timeoutDoneResolve(),
  });
  await timeoutDone;
  assert.equal(taskTimeout.status, "failed");
  assert.match(taskTimeout.error, /ELOCKTIMEOUT/);
  assert.equal(scheduler.activeSlotCount(), 0);
  assert.equal(scheduler.isRepoLocked("repo-d"), false);

  // 9. Delayed external-lock path resolution (BEFORE onWaitingExternalLock even fires!) holds 0 global slots
  const resolveGate = deferred();
  const taskSlowResolve = { taskId: "ext-slow-resolve", status: "running" };
  const slowResolveLaunch = scheduler.schedule({
    taskId: "ext-slow-resolve",
    lockKey: "repo-slow",
    onCreate: () => taskSlowResolve,
    getTask: () => taskSlowResolve,
    acquireExternalLock: async () => {
      await resolveGate.promise;
      return { release: () => {} };
    },
    launch: () => ({
      child: null,
      run: async () => {
        taskSlowResolve.status = "completed";
      },
    }),
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(scheduler.getEntryState("ext-slow-resolve"), "waiting_external_lock");
  assert.equal(scheduler.activeSlotCount(), 0, "delayed lock resolution before onContended must still consume 0 global slots");

  const unrelated = { taskId: "read-during-resolve", status: "running" };
  let unrelDone;
  const unrelPromise = new Promise((r) => { unrelDone = r; });
  await scheduler.schedule({
    taskId: "read-during-resolve",
    onCreate: () => unrelated,
    getTask: () => unrelated,
    launch: () => ({
      child: null,
      run: async () => {
        unrelated.status = "completed";
      },
    }),
    onEmitFinished: () => unrelDone(),
  });
  await unrelPromise;
  assert.equal(unrelated.status, "completed");

  resolveGate.resolve();
  await slowResolveLaunch;
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(taskSlowResolve.status, "completed");
  assert.equal(scheduler.activeSlotCount(), 0);
  assert.equal(scheduler.isRepoLocked("repo-slow"), false);
});
