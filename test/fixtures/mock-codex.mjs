#!/usr/bin/env node
// @ts-check
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);

function readStdin() {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve("");
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => {
      data += c;
    });
    process.stdin.on("end", () => resolve(data));
    setTimeout(() => resolve(data), 150);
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
