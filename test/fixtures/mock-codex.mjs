#!/usr/bin/env node
// @ts-check
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);

function readStdin() {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve("");
    let data = "";
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(data);
    };
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => {
      data += c;
    });
    process.stdin.on("end", finish);
    const timer = setTimeout(finish, 3000);
    if (timer && typeof timer.unref === "function") timer.unref();
  });
}

function getArgValue(flag) {
  const idx = args.indexOf(flag);
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1];
  return "";
}

async function main() {
  if (args[0] === "--version") {
    console.log("codex-cli 0.174.0-mock");
    return;
  }

  if (args[0] === "--help") {
    console.log("Commands:\n  exec\n  review\n  login\n  app-server\n  queue");
    return;
  }

  if (args[0] === "login" && args[1] === "status") {
    console.log("Logged in (mock)");
    return;
  }

  if (args[0] === "exec" && args[1] === "--help") {
    console.log("Commands:\n  resume\n  fork\n  review\nOptions:\n  --worktree\n  --output-schema\n  --json\n  -s, --sandbox");
    return;
  }

  if (
    args[0] === "exec" &&
    args.includes("--approve-for-me") &&
    (args.includes("-s") || args.includes("--sandbox"))
  ) {
    console.error("error: the argument '--sandbox <SANDBOX_MODE>' cannot be used with '--approve-for-me'");
    process.exit(2);
    return;
  }

  if (args[0] === "app-server") {
    let buf = "";
    process.stdin.setEncoding("utf8");
    const provIdx = args.indexOf("-c");
    const provExpr = provIdx >= 0 && provIdx + 1 < args.length ? args[provIdx + 1] : "";
    const provMatch = provExpr.match(/model_provider="([^"]+)"/);
    const activeProv = provMatch ? provMatch[1] : null;

    process.stdin.on("data", (chunk) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id === undefined) continue;
        const { id, method } = msg;
        if (method === "initialize") {
          console.log(JSON.stringify({ id, result: { userAgent: "mock-codex/0.174.0", codexHome: "/mock/.codex" } }));
          console.log(JSON.stringify({ method: "configWarning", params: { summary: "mock notice" } }));
        } else if (method === "model/list") {
          console.log(
            JSON.stringify({
              id,
              result: {
                data: [
                  {
                    id: activeProv ? `${activeProv}/o3` : "o3",
                    displayName: activeProv ? `OpenAI o3 (${activeProv})` : "OpenAI o3",
                    description: "Reasoning model",
                    hidden: false,
                    supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "medium" }, { reasoningEffort: "high" }],
                    defaultReasoningEffort: "medium",
                    serviceTiers: [],
                    additionalSpeedTiers: [],
                    defaultServiceTier: null,
                    isDefault: false,
                  },
                  {
                    id: "gpt-5.3-codex",
                    displayName: "GPT-5.3 Codex",
                    description: "Coding model",
                    hidden: false,
                    supportedReasoningEfforts: [{ reasoningEffort: "medium" }, { reasoningEffort: "high" }],
                    defaultReasoningEffort: "high",
                    serviceTiers: [{ id: "priority", name: "Fast", description: "1.5x speed" }, { id: "ultrafast", name: "Ultrafast", description: "" }],
                    additionalSpeedTiers: ["fast"],
                    defaultServiceTier: null,
                    isDefault: true,
                  },
                ],
              },
            })
          );
        } else if (method === "account/rateLimits/read") {
          if (process.env.MOCK_APP_SERVER_QUOTA_MODE === "unauth") {
            console.log(
              JSON.stringify({
                id,
                error: { code: -32600, message: "codex account authentication required to read rate limits" },
              })
            );
          } else {
            console.log(
              JSON.stringify({
                id,
                result: {
                  accountId: "acc_mock_1",
                  ordinaryUsageAllowed: true,
                  rateLimitResetCredits: { availableCount: 2 },
                  rateLimits: {
                    planType: !activeProv || activeProv === "openai" ? "pro" : null,
                    primary: { usedPercent: 25, windowDurationMins: 300, resetsAt: 1800000000 },
                    secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: 1800500000 },
                    credits: { hasCredits: false, unlimited: false, balance: null },
                  },
                },
              })
            );
          }
        } else if (method === "thread/list") {
          console.log(
            JSON.stringify({
              id,
              result: {
                data: [
                  {
                    id: "th_app_01",
                    preview: "Mock app thread 1",
                    modelProvider: activeProv || "openai",
                    model: "o3",
                    reasoningEffort: "high",
                    createdAt: 1796924019,
                    updatedAt: 1796924020,
                    status: { type: "notLoaded" },
                    ephemeral: false,
                    path: process.cwd(),
                  },
                ],
              },
            })
          );
        } else if (method === "thread/archive") {
          console.log(JSON.stringify({ id, result: {} }));
        } else {
          console.log(JSON.stringify({ id, error: { code: -32601, message: `Unknown method ${method}` } }));
        }
      }
    });
    process.stdin.resume();
    await new Promise((resolve) => process.stdin.on("end", resolve));
    return;
  }

  const startedAtMs = Date.now();
  const stdinPrompt = await readStdin();
  const outputFile = getArgValue("-o") || getArgValue("--output-last-message");
  const schemaPath = getArgValue("--output-schema");
  const targetDir = getArgValue("-C") || process.cwd();
  const sub = args[1];

  function recordInvocation(finishedAtMs) {
    if (process.env.MOCK_CODEX_LOG_ARGS) {
      fs.appendFileSync(
        process.env.MOCK_CODEX_LOG_ARGS,
        JSON.stringify({
          args,
          cwd: process.cwd(),
          targetDir,
          stdinPrompt,
          startedAtMs,
          finishedAtMs,
          providerApiKeyPresent: Object.prototype.hasOwnProperty.call(process.env, "CODEX_CONDUCTOR_PROVIDER_API_KEY"),
          providerApiKeyValue: process.env.CODEX_CONDUCTOR_PROVIDER_API_KEY ?? null,
        }) + "\n",
        "utf8"
      );
    }
  }

  if (stdinPrompt.includes("SLOW_TASK")) {
    console.log(JSON.stringify({ type: "thread.started", thread_id: "thread-slow-001" }));
    await new Promise((resolve) => setTimeout(resolve, 15000));
    recordInvocation(Date.now());
    return;
  }

  if (stdinPrompt.includes("FAIL_TASK")) {
    console.log(JSON.stringify({ type: "thread.started", thread_id: "thread-fail-001" }));
    recordInvocation(Date.now());
    console.error("Mock failure triggered by FAIL_TASK");
    process.exit(2);
  }

  let threadId = "thread-exec-001";
  const customThreadMatch = stdinPrompt.match(/THREAD_ID:([A-Za-z0-9_-]+)/);
  if (customThreadMatch && sub !== "resume") {
    threadId = customThreadMatch[1];
  }
  let reply = `Mock Codex completed: ${stdinPrompt.slice(0, 80).replace(/\s+/g, " ")}`;

  if (sub === "resume") {
    const parentId = args.find((a, i) => i >= 2 && !a.startsWith("-") && args[i - 1] !== "-o" && args[i - 1] !== "-m" && args[i - 1] !== "-c" && args[i - 1] !== "--output-schema" && args[i - 1] !== "-i");
    threadId = parentId || "thread-resumed-001";
    reply = `Resumed thread ${threadId}: ${stdinPrompt.slice(0, 80).replace(/\s+/g, " ")}`;
  } else if (sub === "fork") {
    threadId = "thread-forked-002";
    reply = `Forked into ${threadId}: ${stdinPrompt.slice(0, 80).replace(/\s+/g, " ")}`;
  } else if (sub === "review") {
    threadId = "thread-review-003";
    reply = "Native mock review completed: no critical bugs detected.";
  }

  if (schemaPath && fs.existsSync(schemaPath)) {
    const reviewObj = {
      verdict: "approve",
      summary: "Mock structured cross-model review looks clean.",
      riskLevel: "low",
      findings: [
        {
          severity: "nit",
          category: "style",
          file: "src/example.js",
          line: 12,
          title: "Consider adding JSDoc",
          detail: "Minor readability suggestion.",
          suggestion: "Add parameter JSDoc annotation.",
        },
      ],
    };
    reply = JSON.stringify(reviewObj);
  }

  const touchMatch = stdinPrompt.match(/TOUCH_FILE:([^=\r\n]+)=([^\r\n]*)/);
  const touchedChanges = [{ path: "src/sample.js", kind: "update" }];
  if (touchMatch) {
    const relPath = touchMatch[1].trim();
    const content = touchMatch[2];
    const absTarget = path.resolve(targetDir, relPath);
    fs.mkdirSync(path.dirname(absTarget), { recursive: true });
    fs.writeFileSync(absTarget, `${content}\n`, "utf8");
    touchedChanges.unshift({ path: relPath.replace(/\\/g, "/"), kind: "update" });
  }

  console.log(JSON.stringify({ type: "thread.started", thread_id: threadId }));
  console.log(JSON.stringify({ type: "turn.started" }));

  if (stdinPrompt.includes("HEARTBEAT_TASK")) {
    for (let i = 1; i <= 4; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 120));
      console.log(
        JSON.stringify({
          type: "item.completed",
          item: { type: "reasoning", text: `Heartbeat tick ${i}/4` },
        })
      );
    }
  }

  const delayMatch = stdinPrompt.match(/DELAY_MS:(\d+)/);
  if (delayMatch) {
    const ms = Math.max(0, Math.min(10000, Number(delayMatch[1])));
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  console.log(
    JSON.stringify({
      type: "item.completed",
      item: {
        type: "command_execution",
        command: "npm test",
        exit_code: 0,
        status: "completed",
        aggregated_output: "all tests ok",
      },
    })
  );
  console.log(
    JSON.stringify({
      type: "item.completed",
      item: {
        type: "file_change",
        status: "completed",
        changes: touchedChanges,
      },
    })
  );
  console.log(
    JSON.stringify({
      type: "item.completed",
      item: {
        type: "agent_message",
        text: reply,
      },
    })
  );
  console.log(
    JSON.stringify({
      type: "turn.completed",
      usage: { input_tokens: 120, cached_input_tokens: 40, output_tokens: 35 },
    })
  );

  if (outputFile) {
    fs.mkdirSync(path.dirname(outputFile), { recursive: true });
    fs.writeFileSync(outputFile, reply, "utf8");
  }
  recordInvocation(Date.now());
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
