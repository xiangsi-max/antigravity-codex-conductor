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
