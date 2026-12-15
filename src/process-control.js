// @ts-check
"use strict";

const { execFile } = require("child_process");

/**
 * Return a copy of `env` ensuring `NO_PROXY` / `no_proxy` bypass localhost/loopback
 * so local relays (e.g. CC Switch / 127.0.0.1) are never hijacked by HTTP_PROXY.
 * @param {Record<string, string | undefined>} [baseEnv]
 * @returns {Record<string, string | undefined>}
 */
function mergeLocalNoProxy(baseEnv = process.env) {
  const out = Object.assign({}, baseEnv);
  const existing = String(out.NO_PROXY || out.no_proxy || "").trim();
  const entries = existing
    ? existing.split(",").map((s) => s.trim()).filter(Boolean)
    : [];
  const seen = new Set(entries.map((s) => s.toLowerCase()));
  for (const host of ["127.0.0.1", "localhost", "::1"]) {
    if (!seen.has(host)) {
      seen.add(host);
      entries.push(host);
    }
  }
  const merged = entries.join(",");
  out.NO_PROXY = merged;
  out.no_proxy = merged;
  return out;
}

/**
 * Delete an environment key from a copied env object, matching case-insensitively on Windows
 * so stale casing variants (e.g. `codex_conductor_provider_api_key`) can never survive.
 * @param {Record<string, string | undefined>} envObj
 * @param {string} keyName
 * @param {NodeJS.Platform} [platform]
 */
function stripEnvKey(envObj, keyName, platform = process.platform) {
  if (!envObj || typeof envObj !== "object" || !keyName) return;
  if (platform === "win32") {
    const targetLower = String(keyName).toLowerCase();
    for (const existing of Object.keys(envObj)) {
      if (existing.toLowerCase() === targetLower) {
        delete envObj[existing];
      }
    }
    return;
  }
  delete envObj[keyName];
}

/**
 * Build cross-platform `child_process.spawn` options for Codex CLI workers.
 * On POSIX, spawns the worker as a new process-group leader (`detached: true`)
 * so `killProcessTree` can terminate the entire descendant tree (`-pid`).
 * Optional `extraEnv` keys are applied to a shallow copy without mutating `env`
 * (`undefined` or `null` values explicitly delete the key from the child env,
 * case-insensitively on Windows).
 * @param {{ cwd: string, env?: Record<string, string | undefined>, extraEnv?: Record<string, string | undefined | null> | null, platform?: NodeJS.Platform }} opts
 */
function buildWorkerSpawnOptions({ cwd, env = process.env, extraEnv = null, platform = process.platform }) {
  const mergedEnv = mergeLocalNoProxy(env);
  if (extraEnv && typeof extraEnv === "object") {
    for (const [key, value] of Object.entries(extraEnv)) {
      stripEnvKey(mergedEnv, key, platform);
      if (value !== undefined && value !== null) {
        mergedEnv[key] = String(value);
      }
    }
  }
  /** @type {import("child_process").SpawnOptions} */
  const spawnOpts = {
    cwd,
    env: mergedEnv,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  };
  if (platform !== "win32") {
    spawnOpts.detached = true;
  }
  return spawnOpts;
}

/**
 * Best-effort synchronous signal to a worker process tree (used during parent shutdown hooks).
 * @param {number | null | undefined} pid
 * @param {any} [child]
 * @param {{ platform?: NodeJS.Platform, signal?: NodeJS.Signals, killFn?: (pid: number, signal?: string | number) => any }} [opts]
 */
function signalProcessTreeSync(pid, child, opts = {}) {
  const platform = opts.platform || process.platform;
  const sig = opts.signal || "SIGTERM";
  const killFn = opts.killFn || ((targetPid, signalArg) => process.kill(targetPid, signalArg));
  if (!pid || typeof pid !== "number" || pid <= 0) {
    if (child && typeof child.kill === "function") {
      try { child.kill(sig); } catch { /* Ignore */ }
    }
    return;
  }
  if (platform !== "win32") {
    try {
      killFn(-pid, sig);
      return;
    } catch {
      // Fallback to single PID below
    }
  }
  try {
    if (child && typeof child.kill === "function") child.kill(sig);
    else killFn(pid, sig);
  } catch {
    // Already exited
  }
}

/**
 * Terminate a worker process and its entire descendant tree across Windows and POSIX.
 * - Windows: `taskkill /PID <pid> /T /F`, falling back to direct `SIGKILL`.
 * - POSIX: signals process group `-pid` with `SIGTERM` (falling back to single `pid` on `ESRCH`/`EPERM`),
 *   waits `graceMs`, then escalates `-pid` and `pid` to `SIGKILL`.
 *
 * @param {number} pid
 * @param {any} [child]
 * @param {{
 *   platform?: NodeJS.Platform,
 *   execFileFn?: typeof execFile,
 *   killFn?: (pid: number, signal?: string | number) => any,
 *   graceMs?: number,
 *   writeStderr?: (text: string) => void,
 * }} [opts]
 */
async function killProcessTree(pid, child, opts = {}) {
  const platform = opts.platform || process.platform;
  const execFileFn = opts.execFileFn || execFile;
  const killFn = opts.killFn || ((targetPid, sig) => process.kill(targetPid, sig));
  const graceMs = typeof opts.graceMs === "number" && opts.graceMs >= 0 ? opts.graceMs : 400;
  const writeStderr = opts.writeStderr || ((s) => process.stderr.write(s));

  if (platform === "win32") {
    /** @type {{ ok: boolean, code: any, detail: string }} */
    const tk = await new Promise((resolve) => {
      execFileFn(
        "taskkill",
        ["/PID", String(pid), "/T", "/F"],
        { windowsHide: true, timeout: 4000 },
        (err, stdout, stderr) => {
          if (!err) {
            resolve({ ok: true, code: 0, detail: "" });
            return;
          }
          resolve({
            ok: false,
            code: /** @type {any} */ (err).code ?? null,
            detail: String(stderr || stdout || err.message || "").trim(),
          });
        }
      );
    });
    if (!tk.ok) {
      const stillRunning = !child || (child.exitCode === null && child.signalCode == null);
      if (stillRunning) {
        let fallbackErr = null;
        try {
          if (child && typeof child.kill === "function") {
            child.kill("SIGKILL");
          } else {
            killFn(pid, "SIGKILL");
          }
        } catch (killErr) {
          if (!(killErr && /** @type {any} */ (killErr).code === "ESRCH")) {
            fallbackErr =
              killErr && /** @type {any} */ (killErr).message
                ? /** @type {any} */ (killErr).message
                : String(killErr);
          }
        }
        if (tk.code !== 128 || fallbackErr) {
          try {
            writeStderr(
              `[codex-conductor] Windows taskkill failed for pid ${pid} (code=${tk.code ?? "err"}): ${tk.detail || "unknown error"}${fallbackErr ? `; fallback kill failed: ${fallbackErr}` : "; attempted direct child.kill fallback"}\n`
            );
          } catch {
            // Ignore stderr write failure
          }
        }
      }
    }
    return;
  }

  // POSIX: prefer signalling the entire process group (-pid) created via `detached: true`.
  let signaledGroup = false;
  let signaledAny = false;
  try {
    killFn(-pid, "SIGTERM");
    signaledGroup = true;
    signaledAny = true;
  } catch (groupErr) {
    const code = groupErr && /** @type {any} */ (groupErr).code;
    if (code === "ESRCH" || code === "EPERM" || code === "EINVAL") {
      try {
        if (child && typeof child.kill === "function") child.kill("SIGTERM");
        else killFn(pid, "SIGTERM");
        signaledAny = true;
      } catch {
        return;
      }
    } else {
      return;
    }
  }

  if (!signaledAny) return;
  if (graceMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, graceMs));
  }

  if (signaledGroup) {
    try {
      killFn(-pid, "SIGKILL");
    } catch {
      // Group already exited
    }
  }
  try {
    killFn(pid, 0);
    killFn(pid, "SIGKILL");
  } catch {
    // Leader already exited
  }
}

module.exports = {
  mergeLocalNoProxy,
  stripEnvKey,
  buildWorkerSpawnOptions,
  signalProcessTreeSync,
  killProcessTree,
};
