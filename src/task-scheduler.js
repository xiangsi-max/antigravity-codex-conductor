// @ts-check
"use strict";

const { ChildProcess } = require("child_process");

const DEFAULT_MAX_CONCURRENT = 4;
const DEFAULT_CANCEL_EXIT_TIMEOUT_MS = 5000;

/**
 * Unified local concurrency slot pool, per-repository FIFO write-lock queue,
 * and atomic cancel/launch state machine.
 *
 * Guarantees:
 * 1. Global active execution slots never exceed `maxConcurrent`.
 * 2. Queued same-repo in-place writers wait for their repo lock without occupying global slots.
 * 3. Immediate requests are rejected atomically when all slots are busy; accepted queued tasks wait for a free slot.
 * 4. Cancellation and process launch are mutually exclusive: cancelling during queue or async prepare prevents spawning.
 * 5. Terminal event emission (`onEmitFinished`) and resource release (slot + repo lock + prep cleanup) execute at most once.
 * 6. Already-spawned processes release their slot and repo lock only after process exit/finalization is confirmed.
 */
class TaskScheduler {
  /**
   * @param {{ maxConcurrent?: number, cancelExitTimeoutMs?: number }} [opts]
   */
  constructor(opts = {}) {
    const rawMax = opts && typeof opts.maxConcurrent === "number" ? opts.maxConcurrent : DEFAULT_MAX_CONCURRENT;
    this.maxConcurrent = Number.isFinite(rawMax) && Math.floor(rawMax) >= 1
      ? Math.floor(rawMax)
      : DEFAULT_MAX_CONCURRENT;
    const rawCancelWait =
      opts && typeof opts.cancelExitTimeoutMs === "number"
        ? opts.cancelExitTimeoutMs
        : DEFAULT_CANCEL_EXIT_TIMEOUT_MS;
    this.cancelExitTimeoutMs = Number.isFinite(rawCancelWait) && rawCancelWait >= 0
      ? rawCancelWait
      : DEFAULT_CANCEL_EXIT_TIMEOUT_MS;

    /** @type {Set<string>} */
    this._activeSlots = new Set();
    /** @type {Array<{ entry: any, resolve: (acquired: boolean) => void }>} */
    this._slotWaiters = [];
    /** @type {Map<string, { holderTaskId: string, queue: any[] }>} */
    this._repoLocks = new Map();
    /** @type {Map<string, any>} */
    this._entries = new Map();
    this.shuttingDown = false;
  }

  /**
   * Prevent queued tasks and slot waiters from being promoted while the server is shutting down.
   */
  quiesceForShutdown() {
    this.shuttingDown = true;
  }

  /** @returns {string[]} */
  listTrackedTaskIds() {
    return Array.from(this._entries.keys());
  }

  /** Number of currently reserved global execution slots. */
  activeSlotCount() {
    return this._activeSlots.size;
  }

  /** Number of tasks currently tracked (queued, preparing, running, cancelling). */
  trackedCount() {
    return this._entries.size;
  }

  /** @param {string} lockKey */
  isRepoLocked(lockKey) {
    return Boolean(lockKey && this._repoLocks.has(lockKey));
  }

  /** @param {string} taskId */
  getEntryState(taskId) {
    const entry = this._entries.get(taskId);
    return entry ? entry.state : null;
  }

  /** @param {string} taskId */
  hasTask(taskId) {
    return this._entries.has(taskId);
  }

  /**
   * Schedule a task through the unified concurrency pool and optional per-repo FIFO write lock.
   *
   * @param {{
   *   taskId: string,
   *   lockKey?: string,
   *   onCreate: (info: { queued: boolean }) => any,
   *   onCapacityRejected?: () => void,
   *   getTask: () => any,
   *   acquireExternalLock?: (ctx: { isCancelled: () => boolean, onCancel: (fn: (reason: string) => void) => void, onWaitingExternalLock: () => void, taskId: string }) => Promise<any>,
   *   releaseExternalLock?: (extLock: any) => Promise<void> | void,
   *   onExternalLockWait?: () => void,
   *   prepare?: (ctx: { isCancelled: () => boolean, onCancel: (fn: (reason: string) => void) => void, taskId: string, externalLock?: any }) => Promise<any>,
   *   launch: (prepResult: any, ctx: { isCancelled: () => boolean, onCancel: (fn: (reason: string) => void) => void, taskId: string, externalLock?: any }) => { child?: any, run: () => Promise<void> },
   *   onPrepareError?: (err: any) => void,
   *   onLaunchError?: (err: any) => void,
   *   onCleanupPrep?: (prepResult: any) => Promise<void> | void,
   *   onEmitFinished?: () => void,
   * }} opts
   */
  async schedule(opts) {
    if (this.shuttingDown) {
      throw new Error("Codex Conductor is shutting down; refusing to schedule new task.");
    }
    const taskId = String(opts.taskId || "");
    if (!taskId) {
      throw new Error("TaskScheduler.schedule requires a non-empty taskId.");
    }
    if (this._entries.has(taskId)) {
      throw new Error(`Task ${taskId} is already scheduled.`);
    }

    const lockKey = opts.lockKey ? String(opts.lockKey) : "";
    const repoBusy = Boolean(lockKey && this._repoLocks.has(lockKey));
    const hasExternalLock = typeof opts.acquireExternalLock === "function";

    // Immediate admission path: reject atomically if global slot pool is full.
    if (!repoBusy && this._activeSlots.size >= this.maxConcurrent) {
      throw new Error(
        `Max concurrent Codex workers (${this.maxConcurrent}) reached. Wait for or cancel an active task first.`
      );
    }

    /** @type {(v: any) => void} */
    let resolveLaunch = () => {};
    /** @type {(e: any) => void} */
    let rejectLaunch = () => {};
    let launchSettled = false;
    const launchPromise = new Promise((resolve, reject) => {
      resolveLaunch = (val) => {
        if (launchSettled) return;
        launchSettled = true;
        resolve(val);
      };
      rejectLaunch = (err) => {
        if (launchSettled) return;
        launchSettled = true;
        reject(err);
      };
    });

    /** @type {() => void} */
    let resolveSettled = () => {};
    const settledPromise = new Promise((resolve) => {
      resolveSettled = resolve;
    });

    const entry = {
      taskId,
      lockKey,
      queuedInitially: repoBusy,
      waitedExternalLock: false,
      state: repoBusy ? "queued" : hasExternalLock ? "waiting_external_lock" : "preparing",
      cancelled: false,
      cancelReason: "",
      holdsSlot: false,
      holdsRepoLock: false,
      slotReleased: false,
      repoReleased: false,
      finishedEmitted: false,
      externalLock: undefined,
      externalLockReleased: false,
      prepResult: undefined,
      prepCleaned: false,
      child: null,
      cancelListeners: [],
      opts,
      launchPromise,
      resolveLaunch,
      rejectLaunch,
      settledPromise,
      resolveSettled,
      slotWaiter: null,
    };

    if (repoBusy) {
      // Queued tasks already returned to caller; prevent unhandled rejection if prep/launch later fails.
      launchPromise.catch(() => {});
    }

    this._entries.set(taskId, entry);

    if (repoBusy) {
      const repoState = this._repoLocks.get(lockKey);
      repoState.queue.push(entry);
      try {
        const initialTask = opts.onCreate({ queued: true });
        // Queued task returns immediately; caller tracks via codex_wait / codex_status.
        return initialTask;
      } catch (createErr) {
        entry.state = "settled";
        this._removeFromRepoQueue(entry);
        this._entries.delete(taskId);
        entry.resolveSettled();
        entry.rejectLaunch(createErr);
        throw createErr;
      }
    }

    // Immediate path:
    // - Tasks without an external cross-process lock reserve a global slot atomically BEFORE any await.
    // - Tasks with `acquireExternalLock` hold ONLY the local repo lock while resolving/waiting on the
    //   external lock, deferring global execution slot reservation until the external lock is acquired (E3).
    if (!hasExternalLock) {
      this._activeSlots.add(taskId);
      entry.holdsSlot = true;
    }
    if (lockKey) {
      this._repoLocks.set(lockKey, { holderTaskId: taskId, queue: [] });
      entry.holdsRepoLock = true;
    }

    try {
      opts.onCreate({ queued: false });
    } catch (createErr) {
      entry.state = "settled";
      this._releaseResourcesOnce(entry);
      this._entries.delete(taskId);
      entry.resolveSettled();
      throw createErr;
    }

    void this._runEntry(entry);
    return await launchPromise;
  }

  /**
   * Cancel a tracked task atomically.
   * - If queued: removes from queue, persists cancelled, emits finished once, never spawns.
   * - If preparing: marks cancelled, persists cancelled, frees slot/lock once, prevents spawn, emits finished once.
   * - If running: marks cancelling, persists cancelled, terminates child, waits for exit confirmation (for real ChildProcess),
   *   and lets finalization release slot/lock and emit finished exactly once.
   * - If already cancelling/settled: returns `{ tracked: true, cancelled: false, alreadyFinished: true }`.
   *
   * @param {string} taskId
   * @param {string} reason
   * @param {{
   *   persistCancelled: (reason: string) => any,
   *   killChild?: (child: any) => Promise<void>,
   *   waitForExit?: boolean,
   * }} handlers
   */
  async cancel(taskId, reason, handlers) {
    const entry = this._entries.get(taskId);
    if (!entry) {
      return { tracked: false, cancelled: false, alreadyFinished: false, saveErr: null };
    }

    if (entry.cancelled || entry.state === "settled" || entry.state === "cancelling") {
      return { tracked: true, cancelled: false, alreadyFinished: true, saveErr: null };
    }

    entry.cancelled = true;
    entry.cancelReason = reason;
    this._fireCancelListeners(entry, reason);

    if (
      entry.state === "queued" ||
      entry.state === "waiting_external_lock" ||
      entry.state === "waiting_slot"
    ) {
      entry.state = "settled";
      this._removeFromRepoQueue(entry);
      this._removeFromSlotWaiters(entry);
      const saveErr = handlers.persistCancelled(reason);
      await this._cleanupExternalLockOnce(entry);
      this._releaseResourcesOnce(entry);
      this._entries.delete(taskId);
      this._emitFinishedOnce(entry);
      entry.resolveLaunch(entry.opts.getTask());
      entry.resolveSettled();
      return { tracked: true, cancelled: true, alreadyFinished: false, saveErr: saveErr || null };
    }

    if (entry.state === "preparing") {
      entry.state = "settled";
      const saveErr = handlers.persistCancelled(reason);
      // No child process has been spawned yet; release external lock, slot & repo lock idempotently.
      await this._cleanupExternalLockOnce(entry);
      this._releaseResourcesOnce(entry);
      this._entries.delete(taskId);
      this._emitFinishedOnce(entry);
      entry.resolveLaunch(entry.opts.getTask());
      return { tracked: true, cancelled: true, alreadyFinished: false, saveErr: saveErr || null };
    }

    // State === "running": process has spawned.
    // Request termination first and let child finalization confirm exit before releasing slot & repo lock.
    entry.state = "cancelling";
    const saveErr = handlers.persistCancelled(reason);
    const child = entry.child;

    if (child && typeof handlers.killChild === "function") {
      try {
        await handlers.killChild(child);
      } catch {
        // Best-effort termination
      }
    }

    const shouldWaitExit =
      typeof handlers.waitForExit === "boolean"
        ? handlers.waitForExit
        : child instanceof ChildProcess;

    if (shouldWaitExit && this.cancelExitTimeoutMs > 0) {
      await new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(finish, this.cancelExitTimeoutMs);
        if (timer && typeof timer.unref === "function") timer.unref();
        entry.settledPromise.then(finish, finish);
      });
    }

    return { tracked: true, cancelled: true, alreadyFinished: false, saveErr: saveErr || null };
  }

  /** @param {any} entry */
  async _runEntry(entry) {
    const ctx = {
      taskId: entry.taskId,
      isCancelled: () => entry.cancelled || this.shuttingDown,
      onCancel: (fn) => {
        if (typeof fn !== "function") return;
        if (entry.cancelled) {
          try { fn(entry.cancelReason); } catch {}
          return;
        }
        entry.cancelListeners.push(fn);
      },
    };

    try {
      if (entry.cancelled || this.shuttingDown) {
        entry.resolveLaunch(entry.opts.getTask());
        return;
      }

      // Cross-process external workspace lock acquisition runs strictly BEFORE reserving any global
      // execution slot so slow lock-path resolution or external lock contention never blocks unrelated tasks (E3).
      if (typeof entry.opts.acquireExternalLock === "function") {
        entry.state = "waiting_external_lock";
        const notifyExternalWait = () => {
          if (entry.cancelled || entry.state === "settled") return;
          entry.waitedExternalLock = true;
          entry.state = "waiting_external_lock";
          if (typeof entry.opts.onExternalLockWait === "function") {
            try {
              entry.opts.onExternalLockWait();
            } catch {
              // Ignore observer errors
            }
          }
          // Return queued task to caller without blocking dispatch while waiting on another instance.
          entry.resolveLaunch(entry.opts.getTask());
        };

        try {
          entry.externalLock = await entry.opts.acquireExternalLock({
            ...ctx,
            onWaitingExternalLock: notifyExternalWait,
          });
        } catch (extErr) {
          if (!entry.cancelled) {
            if (typeof entry.opts.onPrepareError === "function") {
              entry.opts.onPrepareError(extErr);
            }
            entry.state = "settled";
            await this._cleanupExternalLockOnce(entry);
            this._releaseResourcesOnce(entry);
            this._entries.delete(entry.taskId);
            this._emitFinishedOnce(entry);
            entry.rejectLaunch(extErr);
          } else {
            entry.resolveLaunch(entry.opts.getTask());
          }
          return;
        }

        if (entry.cancelled || this.shuttingDown) {
          await this._cleanupExternalLockOnce(entry);
          entry.resolveLaunch(entry.opts.getTask());
          return;
        }
      }

      // Reserve global execution slot atomically after external lock acquisition:
      // - Queued tasks (local repo queue OR contended external lock waiters) wait in `_slotWaiters` until free.
      // - Immediate unqueued tasks reject cleanly with capacity error if all slots were filled concurrently (R02-B).
      if (!entry.holdsSlot) {
        if (!entry.queuedInitially && !entry.waitedExternalLock) {
          if (this._activeSlots.size >= this.maxConcurrent) {
            const capErr = new Error(
              `Max concurrent Codex workers (${this.maxConcurrent}) reached. Wait for or cancel an active task first.`
            );
            entry.state = "settled";
            entry.finishedEmitted = true;
            await this._cleanupExternalLockOnce(entry);
            if (typeof entry.opts.onCapacityRejected === "function") {
              try {
                entry.opts.onCapacityRejected();
              } catch {
                // Ignore cleanup error
              }
            }
            this._releaseResourcesOnce(entry);
            this._entries.delete(entry.taskId);
            entry.rejectLaunch(capErr);
            return;
          }
          this._activeSlots.add(entry.taskId);
          entry.holdsSlot = true;
        } else {
          entry.state = "waiting_slot";
          const acquired = await this._acquireSlotForQueued(entry);
          if (!acquired || entry.cancelled || this.shuttingDown) {
            await this._cleanupExternalLockOnce(entry);
            entry.resolveLaunch(entry.opts.getTask());
            return;
          }
        }
      }

      if (entry.cancelled || this.shuttingDown) {
        await this._cleanupExternalLockOnce(entry);
        entry.resolveLaunch(entry.opts.getTask());
        return;
      }

      entry.state = "preparing";

      // Async preparation phase (e.g., git workspace snapshot).
      if (typeof entry.opts.prepare === "function") {
        try {
          entry.prepResult = await entry.opts.prepare({ ...ctx, externalLock: entry.externalLock });
        } catch (prepErr) {
          if (!entry.cancelled) {
            if (typeof entry.opts.onPrepareError === "function") {
              entry.opts.onPrepareError(prepErr);
            }
            entry.state = "settled";
            await this._cleanupPrepOnce(entry);
            await this._cleanupExternalLockOnce(entry);
            this._releaseResourcesOnce(entry);
            this._entries.delete(entry.taskId);
            this._emitFinishedOnce(entry);
            entry.rejectLaunch(prepErr);
          } else {
            entry.resolveLaunch(entry.opts.getTask());
          }
          return;
        }
      }

      // Critical mutex check immediately after async prep: NEVER spawn if cancelled or shutting down.
      if (entry.cancelled || this.shuttingDown) {
        await this._cleanupPrepOnce(entry);
        await this._cleanupExternalLockOnce(entry);
        entry.resolveLaunch(entry.opts.getTask());
        return;
      }

      // Synchronous launch section (no await between cancel check and child spawn).
      let launched;
      try {
        launched = entry.opts.launch(entry.prepResult, { ...ctx, externalLock: entry.externalLock });
      } catch (launchErr) {
        await this._cleanupPrepOnce(entry);
        await this._cleanupExternalLockOnce(entry);
        if (!entry.cancelled) {
          if (typeof entry.opts.onLaunchError === "function") {
            entry.opts.onLaunchError(launchErr);
          }
          entry.state = "settled";
          this._releaseResourcesOnce(entry);
          this._entries.delete(entry.taskId);
          this._emitFinishedOnce(entry);
          entry.rejectLaunch(launchErr);
        } else {
          entry.resolveLaunch(entry.opts.getTask());
        }
        return;
      }

      entry.child = launched && launched.child ? launched.child : null;
      entry.state = "running";
      entry.resolveLaunch(entry.opts.getTask());

      // Wait for child exit & finalization (diff snapshot, git delta, store commit).
      if (launched && typeof launched.run === "function") {
        await launched.run();
      }
    } finally {
      entry.state = "settled";
      await this._cleanupPrepOnce(entry);
      await this._cleanupExternalLockOnce(entry);
      this._releaseResourcesOnce(entry);
      this._entries.delete(entry.taskId);
      this._emitFinishedOnce(entry);
      entry.resolveSettled();
    }
  }

  /** @param {any} entry @param {string} reason */
  _fireCancelListeners(entry, reason) {
    const listeners = entry.cancelListeners.splice(0, entry.cancelListeners.length);
    for (const fn of listeners) {
      try {
        fn(reason);
      } catch {
        // Ignore listener error
      }
    }
  }

  /** @param {any} entry */
  async _cleanupExternalLockOnce(entry) {
    if (entry.externalLockReleased) return;
    if (entry.externalLock === undefined || entry.externalLock === null) return;
    entry.externalLockReleased = true;
    const extLock = entry.externalLock;
    if (typeof entry.opts.releaseExternalLock === "function") {
      try {
        await entry.opts.releaseExternalLock(extLock);
      } catch {
        // Best-effort cleanup
      }
    } else if (typeof extLock.release === "function") {
      try {
        await extLock.release();
      } catch {
        // Best-effort cleanup
      }
    }
  }

  /** @param {any} entry */
  async _cleanupPrepOnce(entry) {
    if (entry.prepCleaned) return;
    entry.prepCleaned = true;
    if (typeof entry.opts.onCleanupPrep === "function") {
      try {
        await entry.opts.onCleanupPrep(entry.prepResult);
      } catch {
        // Best-effort cleanup
      }
    }
  }

  /** @param {any} entry */
  _emitFinishedOnce(entry) {
    if (entry.finishedEmitted) return;
    entry.finishedEmitted = true;
    if (typeof entry.opts.onEmitFinished === "function") {
      try {
        entry.opts.onEmitFinished();
      } catch {
        // Listener errors must not break scheduler cleanup
      }
    }
  }

  /**
   * Wait until a global slot opens for an already-accepted queued task.
   * Returns `false` if the task is cancelled while waiting.
   * @param {any} entry
   * @returns {Promise<boolean>}
   */
  _acquireSlotForQueued(entry) {
    if (entry.cancelled) return Promise.resolve(false);
    if (entry.holdsSlot) return Promise.resolve(true);

    if (this._slotWaiters.length === 0 && this._activeSlots.size < this.maxConcurrent) {
      this._activeSlots.add(entry.taskId);
      entry.holdsSlot = true;
      return Promise.resolve(true);
    }

    return new Promise((resolve) => {
      const waiter = { entry, resolve };
      entry.slotWaiter = waiter;
      this._slotWaiters.push(waiter);
    });
  }

  /** @param {any} entry */
  _removeFromSlotWaiters(entry) {
    if (!entry.slotWaiter) return;
    const idx = this._slotWaiters.indexOf(entry.slotWaiter);
    if (idx >= 0) {
      this._slotWaiters.splice(idx, 1);
    }
    const resolve = entry.slotWaiter.resolve;
    entry.slotWaiter = null;
    resolve(false);
  }

  /** @param {any} entry */
  _removeFromRepoQueue(entry) {
    if (!entry.lockKey) return;
    const repoState = this._repoLocks.get(entry.lockKey);
    if (!repoState) return;
    const idx = repoState.queue.indexOf(entry);
    if (idx >= 0) {
      repoState.queue.splice(idx, 1);
    }
  }

  /** Release global slot (at most once) and hand off repo write lock (at most once). @param {any} entry */
  _releaseResourcesOnce(entry) {
    if (entry.holdsSlot && !entry.slotReleased) {
      entry.slotReleased = true;
      entry.holdsSlot = false;
      this._activeSlots.delete(entry.taskId);
    }

    if (entry.holdsRepoLock && !entry.repoReleased && entry.lockKey) {
      entry.repoReleased = true;
      entry.holdsRepoLock = false;
      const repoState = this._repoLocks.get(entry.lockKey);
      if (repoState && repoState.holderTaskId === entry.taskId) {
        if (this.shuttingDown) {
          this._repoLocks.delete(entry.lockKey);
        } else {
          let nextEntry = null;
          while (repoState.queue.length > 0) {
            const candidate = repoState.queue.shift();
            if (candidate && !candidate.cancelled && candidate.state === "queued") {
              nextEntry = candidate;
              break;
            }
          }
          if (nextEntry) {
            repoState.holderTaskId = nextEntry.taskId;
            nextEntry.holdsRepoLock = true;
            void this._runEntry(nextEntry);
          } else {
            this._repoLocks.delete(entry.lockKey);
          }
        }
      }
    }

    if (!this.shuttingDown) {
      this._pumpSlotWaiters();
    }
  }

  _pumpSlotWaiters() {
    while (this._slotWaiters.length > 0 && this._activeSlots.size < this.maxConcurrent) {
      const waiter = this._slotWaiters.shift();
      if (!waiter) break;
      const { entry, resolve } = waiter;
      entry.slotWaiter = null;
      if (entry.cancelled || entry.state === "settled") {
        resolve(false);
        continue;
      }
      this._activeSlots.add(entry.taskId);
      entry.holdsSlot = true;
      resolve(true);
    }
  }
}

module.exports = {
  TaskScheduler,
  DEFAULT_MAX_CONCURRENT,
};
