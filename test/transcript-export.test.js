"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  MAX_INVOCATION_TEXT_CHARS, MAX_INVOCATION_BYTES, MAX_EXPORT_EVENTS, MAX_EXPORT_EVENTS_BYTES, VALID_SOURCE_TOOLS,
  safeSlice, inferSourceTool, redactTranscriptText, redactValue, sanitizeInvocationArg,
  buildInvocationRecord, writeTaskInvocation, readTaskInvocation, readTaskFullEvents,
  buildTaskTranscript, selectTasksForExport, formatTranscriptMarkdown, formatTranscriptJson, saveExportFile,
} = require("../src/transcript-export");
const { sanitizeTaskSummary } = require("../src/snapshot-builder");
const { TaskManager } = require("../src/task-manager");
const { TaskStore } = require("../src/store");

function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "transcript-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const token = "x".repeat(32);
const secret = "sk-proj-" + token;
const capturedAt = "2026-12-15T01:02:03Z";

test("redacts token families, private keys and assignments while preserving ordinary text", () => {
  for (const prefix of ["sk-", "sk-proj-", "sk-ant-", "ghp_", "gho_", "github_pat_", "AIza"]) {
    assert.equal(redactTranscriptText(prefix + token), "[REDACTED]");
  }
  for (const benign of ["task-1234567890123456", "risk-assessment-report", "mask-configuration-file"]) {
    assert.equal(redactTranscriptText(benign), benign);
  }
  assert.equal(redactTranscriptText("OPENAI_API_KEY=" + secret), "OPENAI_API_KEY=[REDACTED]");
  assert.equal(redactTranscriptText('"' + secret + '"'), '"[REDACTED]"');
  assert.equal(redactTranscriptText("Bearer " + secret), "Bearer [REDACTED]");
  assert.equal(redactTranscriptText("AKIA" + "A".repeat(16)), "[REDACTED]");
  assert.equal(redactTranscriptText("Authorization: Bearer " + token + "=="), "Authorization: Bearer [REDACTED]");
  assert.equal(redactTranscriptText("-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----"), "[REDACTED]");
  assert.equal(redactTranscriptText("https://x/?api_key=12345678&v=abcdefgh"), "https://x/?api_key=[REDACTED]&v=abcdefgh");
  for (const key of ["API-KEY", "access_token", "secretKey", "PASSWORD", "passwd"]) {
    assert.equal(redactTranscriptText(key + ": 'abc def ghi'"), key + ": '[REDACTED]'");
  }
  const normal = "cdx_1234567890 Bearer short sk-test https://x/badge?v=" + token;
  assert.equal(redactTranscriptText(normal), normal);
  assert.equal(redactTranscriptText(null), "");
  assert.equal(redactTranscriptText(undefined), "");
});

test("redacts exact secret fields and assignments without touching token counters", () => {
  const value = "redacted-value";
  const secretFields = {
    token: value, auth: value, authorization: value, secret: value,
    client_secret: value, clientSecret: value, privateKey: value, private_key: value,
    api_key: value, apiKey: value, access_token: value, accessToken: value,
    refresh_token: value, refreshToken: value, auth_token: value, authToken: value,
    id_token: value, idToken: value, secret_key: value, secretKey: value,
    password: value, passwd: value,
  };
  const preservedFields = {
    input_tokens: "1234567890", output_tokens: "1234567890", cached_input_tokens: "1234567890",
    total_tokens: "1234567890", reasoning_tokens: "1234567890", author: "alice", authentication: "oauth",
  };
  const clean = redactValue({ ...secretFields, ...preservedFields });
  for (const key of Object.keys(secretFields)) assert.equal(clean[key], "[REDACTED]", key);
  for (const key of Object.keys(preservedFields)) assert.equal(clean[key], preservedFields[key], key);
  for (const key of Object.keys(secretFields)) {
    assert.equal(redactTranscriptText(key + ": 'redacted-value'"), key + ": '[REDACTED]'", key);
  }
  const counters = 'input_tokens: "1234567890" output_tokens=1234567890 cached_input_tokens=1234567890 total_tokens=1234567890 reasoning_tokens=1234567890';
  assert.equal(redactTranscriptText(counters), counters);
  assert.equal(redactTranscriptText("author: alice authentication: oauth"), "author: alice authentication: oauth");
});

test("redacts compound AWS and crypto key names in text, queries and objects", () => {
  const value = "abcdefghijklmnop";
  for (const key of [
    "AWS_SECRET_ACCESS_KEY", "secret_access_key", "secretAccessKey", "awsSecretAccessKey",
    "encryption_key", "encryptionKey", "signing_key", "signingKey", "master_key", "masterKey", "hmac_key", "hmacKey",
  ]) {
    assert.equal(redactTranscriptText(`${key}=${value}`), `${key}=[REDACTED]`, key);
    assert.equal(redactValue({ [key]: value })[key], "[REDACTED]", key);
  }
  assert.equal(
    redactTranscriptText("https://example.test/?AWS_SECRET_ACCESS_KEY=" + value),
    "https://example.test/?AWS_SECRET_ACCESS_KEY=[REDACTED]"
  );
});

test("redacts short nonempty assignments including numeric secrets while preserving literals and empty values", () => {
  assert.equal(redactTranscriptText("DB_PASSWORD=abc123"), "DB_PASSWORD=[REDACTED]");
  assert.equal(redactTranscriptText("x-api-key: abc123"), "x-api-key: [REDACTED]");
  assert.equal(redactTranscriptText('OPENAI_API_KEY="abc123"'), 'OPENAI_API_KEY="[REDACTED]"');
  assert.equal(redactTranscriptText("DB_PASSWORD = 'abc123'"), "DB_PASSWORD = '[REDACTED]'");
  assert.equal(redactTranscriptText("password=short"), "password=[REDACTED]");
  assert.equal(redactTranscriptText("password=123456"), "password=[REDACTED]");
  assert.equal(redactTranscriptText("secret=42"), "secret=[REDACTED]");
  assert.equal(redactTranscriptText("token=0"), "token=[REDACTED]");
  for (const untouched of [
    "auth=true", "auth=false", "secret=null", "secret=undefined",
    'password=""', "password=", "password=[REDACTED]",
  ]) {
    assert.equal(redactTranscriptText(untouched), untouched);
  }
});

test("redacts prefixed env vars, headers, camelCase secrets and query keys without touching counters or benign params", () => {
  const secretText = "abcdefghijklmnop";
  for (const input of [
    `OPENAI_API_KEY=${secretText}`,
    `DB_PASSWORD=${secretText}`,
    `AZURE_CLIENT_SECRET=${secretText}`,
    `oauth_token: ${secretText}`,
    `x-api-key: ${secretText}`,
    `DB_PASSWORD = '${secretText}'`,
  ]) {
    const redacted = redactTranscriptText(input);
    assert.ok(redacted.includes("[REDACTED]"), input);
    assert.ok(!redacted.includes(secretText), input);
  }
  assert.equal(
    redactTranscriptText("https://example.test/raw?x_api_key=abcdefghijklmnop&author=alice&authentication=oauth&v=a2301bcbeeffa0ed59d13e766251eb0b&s=readme"),
    "https://example.test/raw?x_api_key=[REDACTED]&author=alice&authentication=oauth&v=a2301bcbeeffa0ed59d13e766251eb0b&s=readme",
  );
  const clean = redactValue({
    DB_PASSWORD: secretText,
    OPENAI_API_KEY: secretText,
    AZURE_CLIENT_SECRET: secretText,
    dbPassword: secretText,
    clientSecret: secretText,
    oauthToken: secretText,
    apiKey: secretText,
    accessToken: secretText,
    privateKey: secretText,
    "x-api-key": secretText,
    input_tokens: "1234567890",
    output_tokens: "1234567890",
    total_tokens: "1234567890",
    cached_input_tokens: "1234567890",
    reasoning_tokens: "1234567890",
    max_tokens: "1234567890",
    tokenCount: "42",
    token_count: "42",
    num_tokens: "42",
    token: 42,
    tokens: 7,
    auth: false,
    author: "alice",
    authentication: "oauth",
    version: "1",
    sourceTool: "codex_dispatch",
  });
  for (const key of [
    "DB_PASSWORD", "OPENAI_API_KEY", "AZURE_CLIENT_SECRET", "dbPassword", "clientSecret",
    "oauthToken", "apiKey", "accessToken", "privateKey", "x-api-key",
  ]) {
    assert.equal(clean[key], "[REDACTED]", key);
  }
  for (const key of ["input_tokens", "output_tokens", "total_tokens", "cached_input_tokens", "reasoning_tokens", "max_tokens"]) {
    assert.equal(clean[key], "1234567890", key);
  }
  assert.equal(clean.tokenCount, "42");
  assert.equal(clean.token_count, "42");
  assert.equal(clean.num_tokens, "42");
  assert.equal(clean.token, "[REDACTED]");
  assert.equal(clean.tokens, 7);
  assert.equal(clean.auth, false);
  assert.equal(clean.author, "alice");
  assert.equal(clean.authentication, "oauth");
  assert.equal(clean.version, "1");
  assert.equal(clean.sourceTool, "codex_dispatch");
  const counters = 'input_tokens: "1234567890" output_tokens=1234567890 tokenCount=42 token_count=42 num_tokens=42 max_tokens=42';
  assert.equal(redactTranscriptText(counters), counters);
  const benign = "https://example.test/raw?author=alice&authentication=oauth&v=a2301bcbeeffa0ed59d13e766251eb0b&s=readme";
  assert.equal(redactTranscriptText(benign), benign);
});

test("redacts private key blocks in linear time without ReDoS", () => {
  const marker = "-----BEGIN PRIVATE KEY-----";
  const payload = marker.repeat(Math.ceil((324 * 1024) / marker.length));
  let elapsedMs = Infinity;
  for (let i = 0; i < 3; i++) {
    const started = process.hrtime.bigint();
    const output = redactTranscriptText(payload);
    elapsedMs = Math.min(elapsedMs, Number(process.hrtime.bigint() - started) / 1e6);
    assert.equal(typeof output, "string");
  }
  assert.ok(elapsedMs < 50, `expected linear scan under 50ms, got ${elapsedMs.toFixed(2)}ms`);
  assert.equal(
    redactTranscriptText("before -----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY----- after"),
    "before [REDACTED] after"
  );
});

test("redacts Authorization, Proxy-Authorization and Cookie headers completely", () => {
  assert.equal(redactTranscriptText("Authorization: Bearer abc123"), "Authorization: Bearer [REDACTED]");
  assert.equal(redactTranscriptText("authorization: bearer abc123"), "authorization: bearer [REDACTED]");
  assert.equal(redactTranscriptText("Authorization: Basic dXNlcjpwYXNzd29yZA=="), "Authorization: [REDACTED]");
  assert.equal(redactTranscriptText("Proxy-Authorization: Token abc123"), "Proxy-Authorization: [REDACTED]");
  assert.equal(
    redactTranscriptText('Proxy-Authorization: Digest username="u", response="r"'),
    "Proxy-Authorization: [REDACTED]"
  );
  assert.equal(redactTranscriptText("Cookie: session=abc; api_key=xyz"), "Cookie: [REDACTED]");
  assert.equal(redactTranscriptText("Set-Cookie: session=abc; HttpOnly; Path=/"), "Set-Cookie: [REDACTED]");
  const headers = "Authorization: Basic dXNlcjpwYXNzd29yZA==\nCookie: a=b\nX-Ok: yes";
  assert.equal(redactTranscriptText(headers), "Authorization: [REDACTED]\nCookie: [REDACTED]\nX-Ok: yes");
  const json = redactTranscriptText('{"Authorization":"Basic dXNlcjpwYXNzd29yZA==","Cookie":"session=abc","ok":true}');
  assert.deepEqual(JSON.parse(json), { Authorization: "[REDACTED]", Cookie: "[REDACTED]", ok: true });
  const escapedHeaders = String.raw`{\"Cookie\":\"session=abc\",\"Set-Cookie\":\"sid=xyz; HttpOnly\",\"ok\":1}`;
  const escapedRedacted = redactTranscriptText(escapedHeaders);
  assert.equal(
    escapedRedacted,
    String.raw`{\"Cookie\":\"[REDACTED]\",\"Set-Cookie\":\"[REDACTED]\",\"ok\":1}`
  );
  assert.deepEqual(
    JSON.parse(JSON.parse('"' + escapedRedacted + '"')),
    { Cookie: "[REDACTED]", "Set-Cookie": "[REDACTED]", ok: 1 }
  );
});

test("redacts escaped JSON, multiline quoted values and percent-encoded query parameters", () => {
  const escapedInput = String.raw`{\"api_key\":\"supersecret\",\"password\": \"abc\"}`;
  const escapedOutput = redactTranscriptText(escapedInput);
  assert.equal(escapedOutput, String.raw`{\"api_key\":\"[REDACTED]\",\"password\": \"[REDACTED]\"}`);
  assert.deepEqual(
    JSON.parse(JSON.parse('"' + escapedOutput + '"')),
    { api_key: "[REDACTED]", password: "[REDACTED]" }
  );
  assert.equal(redactTranscriptText('PRIVATE_KEY="line1\nline2"'), 'PRIVATE_KEY="[REDACTED]"');
  assert.equal(redactTranscriptText("api_key='line1\nline2'"), "api_key='[REDACTED]'");
  assert.equal(
    redactTranscriptText("https://x/raw?api%5Fkey=secret&author=alice&authentication=oauth"),
    "https://x/raw?api%5Fkey=[REDACTED]&author=alice&authentication=oauth"
  );
  assert.equal(redactTranscriptText("https://x/raw?token%3Dsecret"), "https://x/raw?token%3D[REDACTED]");
  assert.equal(
    redactTranscriptText("https://x/raw?access_token=abc%2Fdef&v=a2301bcbeeffa0ed59d13e766251eb0b&s=readme"),
    "https://x/raw?access_token=[REDACTED]&v=a2301bcbeeffa0ed59d13e766251eb0b&s=readme"
  );
});

test("does not treat comparison or arrow operators as secret assignments", () => {
  const preserved = [
    "if (user.password === expectedPassword) return true;",
    'if (user.password === "hunter2") return true;',
    'token == "abc"',
    'token != "abc"',
    "a != b",
    "const check = password => password;",
    "https://x/?token==abc",
    "Authorization==Basic abc",
  ];
  for (const input of preserved) assert.equal(redactTranscriptText(input), input, input);
  assert.equal(redactTranscriptText('password = "hunter2"'), 'password = "[REDACTED]"');
});

test("redacts escaped quotes and multiline quoted headers without leaking tails", () => {
  const jsonInput = String.raw`{"api_key":"abc\"def","x":1}`;
  const jsonOutput = redactTranscriptText(jsonInput);
  assert.equal(jsonOutput, String.raw`{"api_key":"[REDACTED]","x":1}`);
  assert.deepEqual(JSON.parse(jsonOutput), { api_key: "[REDACTED]", x: 1 });

  assert.equal(redactTranscriptText('Authorization: "line1\nsecretline2"'), 'Authorization: "[REDACTED]"');
  assert.equal(
    redactTranscriptText("Proxy-Authorization: 'line1\nsecretline2'"),
    "Proxy-Authorization: '[REDACTED]'"
  );

  const escapedJsonInput = JSON.stringify(JSON.stringify({ api_key: 'abc"def', x: 1 })).slice(1, -1);
  const escapedJsonOutput = redactTranscriptText(escapedJsonInput);
  assert.deepEqual(
    JSON.parse(JSON.parse('"' + escapedJsonOutput + '"')),
    { api_key: "[REDACTED]", x: 1 }
  );
});

test("redacts Authorization, Proxy-Authorization and Cookie assignments with standalone equals", () => {
  assert.equal(redactTranscriptText("Authorization=Basic dXNlcjpwYXNzd29yZA=="), "Authorization=[REDACTED]");
  assert.equal(redactTranscriptText("Proxy-Authorization=Bearer abc123"), "Proxy-Authorization=Bearer [REDACTED]");
  assert.equal(redactTranscriptText("Cookie=session=abc; token=xyz"), "Cookie=[REDACTED]");
  assert.equal(redactTranscriptText("Set-Cookie=session=abc; token=xyz"), "Set-Cookie=[REDACTED]");
  assert.equal(redactTranscriptText('Cookie="session=abc; token=xyz"'), 'Cookie="[REDACTED]"');
});

test("redacts nested secret containers while preserving token counters and non-secret primitives", () => {
  const input = {
    password: 123456,
    secret: 42,
    api_key: { value: "secret", nested: ["x"] },
    token: ["secret"],
    access_token: ["secret"],
    auth: false,
    private_key: null,
    passwd: "",
    input_tokens: 100,
    output_tokens: 20,
    total_tokens: 120,
    cached_input_tokens: 5,
    reasoning_tokens: 7,
    max_tokens: 4096,
    tokenCount: 9,
    token_count: 10,
    num_tokens: 11,
  };
  const clean = redactValue(input);
  for (const key of ["password", "secret", "api_key", "token", "access_token"]) {
    assert.equal(clean[key], "[REDACTED]", key);
  }
  assert.equal(clean.auth, false);
  assert.equal(clean.private_key, null);
  assert.equal(clean.passwd, "");
  for (const key of [
    "input_tokens", "output_tokens", "total_tokens", "cached_input_tokens",
    "reasoning_tokens", "max_tokens", "tokenCount", "token_count", "num_tokens",
  ]) {
    assert.equal(clean[key], input[key], key);
  }
  const sanitized = sanitizeInvocationArg({
    findings: [{ title: "x", password: { value: "secret" }, api_key: 123456, input_tokens: 55 }],
    prompt: { nested: [{ token: ["secret"], secret: 99 }] },
  });
  assert.equal(sanitized.findings[0].password, "[REDACTED]");
  assert.equal(sanitized.findings[0].api_key, "[REDACTED]");
  assert.equal(sanitized.findings[0].input_tokens, 55);
  assert.equal(sanitized.prompt.nested[0].token, "[REDACTED]");
  assert.equal(sanitized.prompt.nested[0].secret, "[REDACTED]");
  const record = buildInvocationRecord({
    args: { findings: [{ title: "x", password: { value: "secret" }, api_key: 123456, input_tokens: 55 }] },
  });
  assert.equal(record.args.findings[0].password, "[REDACTED]");
  assert.equal(record.args.findings[0].api_key, "[REDACTED]");
  assert.equal(record.args.findings[0].input_tokens, 55);
});

test("preserves code assignments while redacting quoted and numeric literal secrets", () => {
  const preserved = [
    "const token = getToken();",
    "const token = foo.bar();",
    "const password = user.password;",
    "const secret = process.env.OPENAI_API_KEY;",
    "const auth = req.headers.authorization;",
    "token = config.secret",
    "token = this.password",
    "let password = user['password'];",
    "const token = a + b;",
    "{token:process.env.OPENAI_API_KEY}",
    "{token:getToken()}",
    "{password:user.password}",
  ];
  for (const input of preserved) assert.equal(redactTranscriptText(input), input, input);
  assert.equal(redactTranscriptText('const token = "sk-abc12345";'), 'const token = "[REDACTED]";');
  assert.equal(redactTranscriptText('DB_PASSWORD="abc123"'), 'DB_PASSWORD="[REDACTED]"');
  assert.equal(redactTranscriptText("password=123456"), "password=[REDACTED]");
  assert.equal(redactTranscriptText("secret=42"), "secret=[REDACTED]");
  assert.equal(redactTranscriptText("token=0"), "token=[REDACTED]");
  for (const untouched of ["auth=true", "auth=false", "secret=null", "secret=undefined", 'password=""', "password=", "password=[REDACTED]"]) {
    assert.equal(redactTranscriptText(untouched), untouched, untouched);
  }
});

test("safeSlice keeps UTF-16 well-formed across truncation paths", () => {
  const emoji = "\uD83D\uDE00";
  const sample = "a" + emoji + "b";
  assert.equal(safeSlice(sample, 0), "");
  assert.equal(safeSlice(sample, 1), "a");
  assert.equal(safeSlice(sample, 2), "a");
  assert.equal(safeSlice(sample, 3), "a" + emoji);
  assert.equal(safeSlice(sample, 4), sample);
  for (let max = 0; max <= sample.length; max++) {
    assert.equal(safeSlice(sample, max).isWellFormed(), true);
  }
  assert.equal(safeSlice(emoji + emoji, 3), emoji);
  assert.equal(safeSlice(emoji + emoji, 3).isWellFormed(), true);
  const argLimit = 16384;
  const record = buildInvocationRecord({
    rawPrompt: "a".repeat(MAX_INVOCATION_TEXT_CHARS - 1) + emoji,
    assembledPrompt: "b".repeat(MAX_INVOCATION_TEXT_CHARS - 1) + emoji,
    title: "c".repeat(399) + emoji,
    files: ["d".repeat(499) + emoji],
    args: { findings: [{ detail: "e".repeat(argLimit - 1) + emoji }] },
  });
  assert.equal(record.rawPrompt.length, MAX_INVOCATION_TEXT_CHARS - 1);
  assert.equal(record.rawPromptTruncated, true);
  assert.equal(record.rawPrompt.isWellFormed(), true);
  assert.equal(record.assembledPrompt.isWellFormed(), true);
  assert.equal(record.title.isWellFormed(), true);
  assert.equal(record.files[0].isWellFormed(), true);
  assert.equal(record.args.findings[0].detail.length, argLimit - 1);
  assert.equal(record.args.findings[0].detail.isWellFormed(), true);
  const summary = sanitizeTaskSummary({ taskId: "cdx_1", promptSummary: "f".repeat(299) + emoji });
  assert.equal(summary.promptSummary.length, 299);
  assert.equal(summary.promptSummary.isWellFormed(), true);
});

test("buildInvocationRecord enforces MAX_INVOCATION_BYTES for adversarial payloads", t => {
  const root = temporary(t);
  const dir = path.join(root, "task");
  const nulBlock = "\0".repeat(MAX_INVOCATION_TEXT_CHARS);
  const record = buildInvocationRecord({
    rawPrompt: nulBlock,
    assembledPrompt: nulBlock,
    acceptanceCriteria: "\0".repeat(8192),
    feedback: "\0".repeat(16384),
    extraContext: "\0".repeat(16384),
    args: {
      findings: Array.from({ length: 10 }, () => ({
        title: "\0".repeat(16384),
        detail: "\0".repeat(16384),
        suggestion: "\0".repeat(16384),
      })),
    },
  });
  assert.ok(Buffer.byteLength(JSON.stringify(record)) <= MAX_INVOCATION_BYTES);
  assert.equal(record.args, undefined);
  assert.doesNotThrow(() => writeTaskInvocation(dir, record, root));
  assert.deepEqual(readTaskInvocation(dir, root), record);
  const direct = buildInvocationRecord({ rawPrompt: nulBlock, assembledPrompt: nulBlock });
  assert.ok(Buffer.byteLength(JSON.stringify(direct)) <= MAX_INVOCATION_BYTES);
  assert.equal(direct.rawPrompt.length, MAX_INVOCATION_TEXT_CHARS);
  assert.equal(direct.rawPrompt.isWellFormed(), true);
});

test("Markdown escapes adversarial titles and metadata without altering fenced prompts or identifiers", () => {
  const adversarial = "foo | bar `baz` *em* [x](y) <tag>";
  const escaped = "foo \\| bar \\`baz\\` \\*em\\* \\[x\\](y) &lt;tag&gt;";
  const rawPrompt = "Keep `this` | *literal* [x](y) <tag>";
  const transcript = buildTaskTranscript({
    taskId: "cdx_1", title: adversarial, sourceTool: "codex_dispatch", promptSummary: rawPrompt,
  });
  const md = formatTranscriptMarkdown([transcript], { exportedAt: adversarial, workspace: adversarial });
  assert.ok(md.includes(`- Exported at: ${escaped}`));
  assert.ok(md.includes(`- Workspace: ${escaped}`));
  assert.ok(md.includes(`## 1. ${escaped} (codex_dispatch)`));
  assert.ok(!md.includes("codex\\_dispatch"));
  assert.ok(md.includes("```\n" + rawPrompt + "\n```"));
});

test("refuses an ancestor directory junction or symlink inside the data directory", t => {
  const root = temporary(t);
  const outside = temporary(t);
  const tasksDir = path.join(root, "tasks");
  fs.symlinkSync(outside, tasksDir, process.platform === "win32" ? "junction" : "dir");
  const taskDir = path.join(tasksDir, "cdx_1");
  const record = buildInvocationRecord({ rawPrompt: "hello" });
  assert.throws(() => writeTaskInvocation(taskDir, record, root));
  assert.equal(readTaskInvocation(taskDir, root), null);
});

test("normalizes a non-array sidecar files field to an empty list", t => {
  const root = temporary(t);
  const taskId = "cdx_1";
  const taskDir = path.join(root, "tasks", taskId);
  const store = { dataDir: root, getTaskDir: id => path.join(root, "tasks", id) };
  writeTaskInvocation(taskDir, { ...buildInvocationRecord({ rawPrompt: "hello" }), files: "not-an-array" }, root);
  const invocation = readTaskInvocation(taskDir, root);
  assert.ok(invocation);
  assert.deepEqual(invocation.files, []);
  const transcript = buildTaskTranscript({ taskId }, store);
  assert.equal(transcript.legacyFallback, false);
  assert.deepEqual(transcript.invocation.files, []);
});

test("sanitizeTaskSummary bounds and redacts promptSummary", () => {
  const summary = sanitizeTaskSummary({
    taskId: "cdx_1",
    promptSummary: "a".repeat(280) + " " + secret + " tail",
  });
  assert.ok(summary.promptSummary.length <= 300);
  assert.ok(summary.promptSummary.includes("[REDACTED]"));
  assert.ok(!summary.promptSummary.includes(token));
});

test("redacts query-string credentials while preserving benign query parameters", () => {
  const input = "https://example.test/raw?api_key=supersecret123&v=a2301bcbeeffa0ed59d13e766251eb0b&token=secretToken99&s=readme";
  assert.equal(
    redactTranscriptText(input),
    "https://example.test/raw?api_key=[REDACTED]&v=a2301bcbeeffa0ed59d13e766251eb0b&token=[REDACTED]&s=readme",
  );
  const benign = "https://example.test/raw?author=alice&authentication=oauth&v=a2301bcbeeffa0ed59d13e766251eb0b&s=readme";
  assert.equal(redactTranscriptText(benign), benign);
  const credentials = "https://example.test/raw?auth=authsecret123&authorization=bearersecret123&secret=topsecret123&client_secret=clientsecret123&access_token=accesssecret123&password=password123";
  assert.equal(
    redactTranscriptText(credentials),
    "https://example.test/raw?auth=[REDACTED]&authorization=[REDACTED]&secret=[REDACTED]&client_secret=[REDACTED]&access_token=[REDACTED]&password=[REDACTED]",
  );
});

test("redacts promptSummary before the 300-character boundary truncation", async t => {
  const root = temporary(t);
  const cwd = path.join(root, "workspace");
  fs.mkdirSync(cwd);
  const store = new TaskStore({ dataDir: path.join(root, "data") });
  const manager = new TaskManager({ store });
  manager._spawnTask = async cfg => ({ ...cfg, status: "running", createdAt: new Date().toISOString() });
  const prompt = "a".repeat(289) + " " + secret + " tail";
  const task = await manager.dispatch({ prompt, cwd, reuseSession: false });
  assert.ok(task.promptSummary.includes("[REDACTED]"));
  assert.ok(!task.promptSummary.includes("sk-proj-"));
  assert.ok(!task.promptSummary.includes(token));
});

test("normalizes, deduplicates and bounds invocation fields after redaction", () => {
  const long = "a".repeat(65536);
  const input = { capturedAt, sourceTool: "codex_ui_rework", title: long, rawPrompt: long + secret,
    assembledPrompt: long, acceptanceCriteria: long, extraContext: long, feedback: long,
    files: [" a ", "a", null, "", long, ...Array.from({ length: 60 }, (_, i) => String(i))],
    worktree: true, reuseSession: false, args: { prompt: "invoke", reuseSession: false }, cwd: secret, unknown: secret };
  const record = buildInvocationRecord(input);
  assert.deepEqual(record, buildInvocationRecord(input));
  assert.equal(record.version, 1);
  assert.equal(record.args.prompt, "invoke");
  assert.equal(record.sourceTool, input.sourceTool);
  assert.equal(record.rawPrompt.length, MAX_INVOCATION_TEXT_CHARS);
  assert.equal(record.rawPromptTruncated, true);
  assert.equal(record.assembledPromptTruncated, false);
  assert.equal(record.title.length, 400);
  assert.equal(record.acceptanceCriteria.length, 8192);
  assert.equal(record.extraContext.length, 16384);
  assert.equal(record.feedback.length, 16384);
  assert.equal(record.files.length, 50);
  assert.deepEqual(record.files.slice(0, 2), ["a", long.slice(0, 500)]);
  assert.equal(record.reuseSession, false);
  assert.equal(record.worktree, true);
  assert.equal(record.cwd, "[REDACTED]");
  assert.ok(!("unknown" in record));
  assert.equal(buildInvocationRecord().reuseSession, null);
  assert.equal(buildInvocationRecord({ args: {} }).args, undefined);
  assert.equal(buildInvocationRecord({ sourceTool: "unknown_tool" }).sourceTool, "unknown");
  assert.equal(VALID_SOURCE_TOOLS.length, 7);
});

test("sidecars round-trip escaped prompts, redact on write and reject corrupt or oversized data", t => {
  const root = temporary(t);
  const dir = path.join(root, "nested", "task");
  const file = path.join(dir, "invocation.json");
  assert.equal(readTaskInvocation(dir, root), null);
  const rawPrompt = "\0".repeat(65536);
  const record = buildInvocationRecord({ rawPrompt, assembledPrompt: rawPrompt });
  writeTaskInvocation(dir, record, root);
  assert.deepEqual(readTaskInvocation(dir, root), record);
  writeTaskInvocation(dir, { ...record, rawPrompt: secret }, root);
  assert.ok(!fs.readFileSync(file, "utf8").includes(token));
  if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  for (const content of ["{", "null", "{}", JSON.stringify(record) + " ".repeat(1600000)]) {
    fs.writeFileSync(file, content);
    assert.equal(readTaskInvocation(dir, root), null);
  }
});

test("refuses linked task and export directories", t => {
  const root = temporary(t);
  const dir = path.join(root, "real");
  const link = path.join(root, "exports");
  const record = buildInvocationRecord();
  writeTaskInvocation(dir, record, root);
  fs.writeFileSync(path.join(dir, "events.jsonl"), "{}");
  fs.symlinkSync(dir, link, "junction");
  assert.equal(readTaskInvocation(link, root), null);
  assert.deepEqual(readTaskFullEvents(link, {}, root).events, []);
  assert.throws(() => writeTaskInvocation(link, record, root));
  assert.throws(() => saveExportFile(root, { content: "no" }));
});

test("readTaskFullEvents honors anchorRoot below a symlinked ancestor", t => {
  const root = temporary(t);
  const realData = path.join(root, "real-data");
  const realTaskDir = path.join(realData, "tasks", "cdx_events");
  fs.mkdirSync(realTaskDir, { recursive: true });
  fs.writeFileSync(path.join(realTaskDir, "events.jsonl"), JSON.stringify({ kind: "message", text: "ok" }) + "\n");
  const linkedData = path.join(root, "linked-data");
  try {
    fs.symlinkSync(realData, linkedData, process.platform === "win32" ? "junction" : "dir");
  } catch (err) {
    if (process.platform === "win32") {
      t.skip("Windows symlink or junction creation unavailable: " + err.message);
      return;
    }
    throw err;
  }
  const linkedTaskDir = path.join(linkedData, "tasks", "cdx_events");
  const result = readTaskFullEvents(linkedTaskDir, { anchorRoot: linkedData });
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].text, "ok");
  assert.equal(readTaskFullEvents(linkedTaskDir, {}, linkedData).events.length, 1);
});

test("unanchored symlink checks allow aliases above the target while rejecting linked task directories", t => {
  const root = temporary(t);
  const realData = path.join(root, "real-data");
  const realTaskDir = path.join(realData, "tasks", "cdx_link");
  fs.mkdirSync(realTaskDir, { recursive: true });
  const record = buildInvocationRecord({ rawPrompt: "hello" });
  writeTaskInvocation(realTaskDir, record, realData);
  const linkedRoot = path.join(root, "linked-root");
  try {
    fs.symlinkSync(realData, linkedRoot, process.platform === "win32" ? "junction" : "dir");
  } catch (err) {
    if (process.platform === "win32") {
      t.skip("Windows symlink or junction creation unavailable: " + err.message);
      return;
    }
    throw err;
  }
  const taskDirViaAlias = path.join(linkedRoot, "tasks", "cdx_link");
  assert.deepEqual(readTaskInvocation(taskDirViaAlias), record);
  const directLink = path.join(root, "linked-task-dir");
  try {
    fs.symlinkSync(realTaskDir, directLink, process.platform === "win32" ? "junction" : "dir");
  } catch (err) {
    if (process.platform === "win32") {
      t.skip("Windows symlink or junction creation unavailable: " + err.message);
      return;
    }
    throw err;
  }
  assert.equal(readTaskInvocation(directLink), null);
  assert.throws(() => writeTaskInvocation(directLink, record));
});

test("refuses linked invocation and event files", t => {
  const dir = temporary(t);
  const file = path.join(dir, "original");
  fs.writeFileSync(file, JSON.stringify(buildInvocationRecord()));
  try {
    for (const name of ["invocation.json", "events.jsonl"]) fs.symlinkSync(file, path.join(dir, name), "file");
  } catch (err) {
    if (err.code !== "EPERM" || process.platform !== "win32") throw err;
    t.diagnostic("Windows denied file symlink creation. Simulating lstat for file links.");
    const lstat = fs.lstatSync;
    const targets = ["invocation.json", "events.jsonl"].map(name => path.join(dir, name));
    for (const target of targets) {
      if (!fs.existsSync(target)) fs.copyFileSync(file, target);
    }
    t.mock.method(fs, "lstatSync", (name, ...args) => targets.includes(name)
      ? { isSymbolicLink: () => true, isFile: () => false }
      : lstat(name, ...args));
  }
  assert.equal(readTaskInvocation(dir), null);
  assert.throws(() => writeTaskInvocation(dir, buildInvocationRecord()));
  assert.deepEqual(readTaskFullEvents(dir).events, []);
});

test("bounds JSONL by bytes and event count, ignores malformed lines and redacts nested fields", t => {
  const dir = temporary(t);
  const file = path.join(dir, "events.jsonl");
  assert.deepEqual(readTaskFullEvents(dir), { events: [], truncated: false, totalLines: 0 });
  const first = JSON.stringify({ text: "你好", command: secret, nested: { password: token } }) + "\r\n";
  fs.writeFileSync(file, first + "broken\n\nnull\n{}\n");
  const result = readTaskFullEvents(dir);
  assert.equal(result.totalLines, 4);
  assert.equal(result.events.length, 2);
  assert.equal(result.truncated, false);
  assert.ok(!JSON.stringify(result).includes(token));
  assert.equal(readTaskFullEvents(dir, { maxEvents: 1 }).truncated, true);
  assert.equal(readTaskFullEvents(dir, { maxBytes: Buffer.byteLength(first) }).events.length, 1);
  assert.equal(readTaskFullEvents(dir, { maxBytes: 5 }).events.length, 0);
  fs.writeFileSync(file, "{}\n".repeat(510));
  assert.equal(readTaskFullEvents(dir, { maxEvents: 900 }).events.length, MAX_EXPORT_EVENTS);
  fs.writeFileSync(file, " ".repeat(MAX_EXPORT_EVENTS_BYTES) + "{}");
  assert.equal(readTaskFullEvents(dir).truncated, true);
});

test("readTaskFullEvents counts only valid parsed event objects toward maxEvents", t => {
  const root = temporary(t);
  const dir = path.join(root, "events");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "events.jsonl");
  const malformed = Array.from({ length: 501 }, () => "{not json").join("\n") + "\n";
  fs.writeFileSync(file, malformed + JSON.stringify({ kind: "message", text: "valid" }) + "\n");
  const result = readTaskFullEvents(dir, { maxEvents: 1 }, root);
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].text, "valid");
  assert.equal(result.truncated, false);
  assert.equal(result.totalLines, 502);
  fs.writeFileSync(
    file,
    JSON.stringify({ kind: "first" }) + "\n" + malformed + JSON.stringify({ kind: "second" }) + "\n"
  );
  const capped = readTaskFullEvents(dir, { maxEvents: 1 }, root);
  assert.equal(capped.events.length, 1);
  assert.equal(capped.events[0].kind, "first");
  assert.equal(capped.truncated, true);
});


test("assembles transcripts from sidecars with task overrides and optional omissions", t => {
  const dir = temporary(t);
  const task = { taskId: "cdx_1", model: "new", durationMs: 0, error: secret, lastMessage: secret,
    reviewResult: { verdict: "pass", detail: secret }, usage: { password: token } };
  const store = { getTaskDir: id => path.join(dir, id) };
  const folder = store.getTaskDir(task.taskId);
  writeTaskInvocation(folder, buildInvocationRecord({ sourceTool: "codex_review", rawPrompt: "review",
    assembledPrompt: "private prompt", role: "reviewer", model: "old" }));
  fs.writeFileSync(path.join(folder, "events.jsonl"), '{}\n{}');
  const full = buildTaskTranscript(task, store, { maxEvents: 1 });
  assert.equal(full.model, "new");
  assert.equal(full.role, "reviewer");
  assert.equal(full.durationMs, 0);
  assert.equal(full.hasFullInvocation, true);
  assert.equal(full.events.length, 1);
  assert.equal(full.eventsTruncated, true);
  assert.ok(!JSON.stringify(full).includes(token));
  assert.equal(task.error, secret);
  const short = buildTaskTranscript(task, store, { includeAssembledPrompt: false, includeEvents: false });
  assert.equal(short.invocation.assembledPromptOmitted, true);
  assert.equal(short.invocation.assembledPrompt, null);
  assert.deepEqual(short.events, []);
  assert.equal(short.eventsTruncated, false);
});

test("legacy source inference and fallback never resolve unsafe task IDs", () => {
  for (const [fields, tool] of [[{}, "dispatch"], [{ kind: "external_ask" }, "ask"],
    [{ role: "second_opinion", ephemeral: true }, "ask"], [{ role: "reviewer" }, "review"],
    [{ resumedFromTaskId: "a" }, "resume"], [{ kind: "fork" }, "fork"], [{ kind: "rework" }, "rework"],
    [{ sourceTool: "codex_ui_rework", role: "reviewer" }, "ui_rework"]]) {
    const result = buildTaskTranscript({ taskId: "../bad", promptSummary: secret, invocationFiles: ["a"], ...fields },
      { getTaskDir: () => assert.fail("unexpected lookup") });
    assert.equal(result.sourceTool, "codex_" + tool);
    assert.ok(result.legacyFallback);
    assert.equal(result.invocation.rawPrompt, "[REDACTED]");
    assert.deepEqual(result.invocation.files, ["a"]);
  }
});

test("legacy auto-reuse resume inference maps to dispatch or ephemeral ask", () => {
  assert.equal(inferSourceTool({ kind: "resume", reusedSession: true }), "codex_dispatch");
  assert.equal(inferSourceTool({ kind: "resume", threadDecision: { mode: "auto_reuse" } }), "codex_dispatch");
  assert.equal(
    inferSourceTool({ kind: "resume", reusedSession: true, ephemeral: true, role: "second_opinion" }),
    "codex_ask"
  );
  assert.equal(
    inferSourceTool({ kind: "resume", threadDecision: { mode: "auto_reuse" }, ephemeral: true, role: "second_opinion" }),
    "codex_ask"
  );
  assert.equal(inferSourceTool({ kind: "resume", reusedSession: false }), "codex_resume");
  assert.equal(
    inferSourceTool({ kind: "resume", threadDecision: { mode: "explicit_resume" }, reusedSession: false }),
    "codex_resume"
  );
});

test("selects by exact ID, ordered unique IDs, inferred tool, session, query and bounded limit", () => {
  const tasks = Array.from({ length: 60 }, (_, i) => ({ taskId: String(i), createdAt: new Date(i * 1000).toISOString() }));
  Object.assign(tasks[2], { role: "reviewer", invocationFiles: ["File.JS"], sessionKey: "session" });
  const ids = filters => selectTasksForExport(tasks, filters).map(task => task.taskId);
  assert.equal(ids().length, 20);
  assert.deepEqual(ids({ limit: 0 }), ["59"]);
  assert.equal(ids({ limit: 100 }).length, 50);
  assert.deepEqual(ids({ taskIds: ["2", "missing", "2", "5", "3"], limit: 2.5 }), ["2", "5"]);
  assert.deepEqual(ids({ taskId: "1", taskIds: ["5"] }), ["1"]);
  assert.deepEqual(ids({ sessionKey: "session", sourceTool: "codex_review", query: "file.js" }), ["2"]);
  assert.deepEqual(ids({ taskIds: ["2"], sessionKey: "other" }), []);
  assert.equal(tasks[0].taskId, "0");
});

test("Markdown and JSON reports preserve fences, optional fields, legacy warnings and redaction", () => {
  const task = buildTaskTranscript({ taskId: "cdx_1", title: "Example", lastMessage: "answer", error: "failed",
    reviewResult: { verdict: "pass" }, parentTaskId: "cdx_0" });
  const full = { ...task, legacyFallback: false, hasFullInvocation: true,
    invocation: buildInvocationRecord({ rawPrompt: "````", assembledPrompt: "full", feedback: "feedback",
      acceptanceCriteria: "criteria", extraContext: "context", reviewScope: "uncommitted", files: ["a.js"] }),
    events: [{ kind: "turn_started", message: secret }] };
  const meta = { exportedAt: capturedAt, workspace: "work", filters: { query: secret } };
  const md = formatTranscriptMarkdown([full, task], meta);
  for (const fragment of ["Tasks: 2", "## 1. Example (codex_review)", "`````\n````\n`````", "<details>",
    "Acceptance Criteria", "Feedback", "Extra Context", "Review Scope", "300-character", "Timeline Events",
    "turn_started", "Review Verdict", "failed", "answer", "cdx_0", "a.js", "work"]) assert.ok(md.includes(fragment), fragment);
  assert.ok(!md.includes(token));
  const json = formatTranscriptJson([full, task], meta);
  assert.ok(!json.includes(token));
  const report = JSON.parse(json);
  assert.equal(report.count, 2);
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.exportedAt, capturedAt);
  assert.equal(report.transcripts[0].invocation.assembledPrompt, "full");
});

test("saves private timestamped UTF-8 exports inside exports only", t => {
  const dir = temporary(t);
  const saved = saveExportFile(dir, { content: "你好 " + secret, filenameHint: "../../x\\y " + "a".repeat(50) });
  assert.equal(path.dirname(saved.filePath), path.join(dir, "exports"));
  assert.match(saved.filename, /^codex-transcript-\d{8}-\d{6}-[\w-]{1,40}-[a-f0-9]{4}\.md$/);
  assert.equal(saved.bytes, fs.statSync(saved.filePath).size);
  assert.equal(fs.readFileSync(saved.filePath, "utf8"), "你好 [REDACTED]");
  const json = saveExportFile(dir, { format: "json", content: JSON.stringify({ apiKey: token }) });
  assert.ok(json.filename.endsWith(".json"));
  assert.equal(JSON.parse(fs.readFileSync(json.filePath, "utf8")).apiKey, "[REDACTED]");
  assert.throws(() => saveExportFile(dir, { format: "html", content: "x" }));
});

test("rework preserves full feedback and findings in invocation sidecar while state stays bounded", async t => {
  const root = temporary(t);
  const cwd = path.join(root, "workspace");
  fs.mkdirSync(cwd);
  const store = new TaskStore({ dataDir: path.join(root, "data") });
  const source = store.putTask({
    taskId: "cdx_source", kind: "exec", status: "completed", codexThreadId: "thread-source",
    title: "Original", promptSummary: "Goal", cwd, model: "gpt-5.3-codex", role: "implementer",
  });
  const manager = new TaskManager({ store });
  manager._spawnTask = async (cfg) => {
    const rec = {
      ...cfg, status: "completed", codexThreadId: "thread-rework", taskId: cfg.taskId,
      createdAt: new Date().toISOString(), finishedAt: new Date().toISOString(), reworkHistory: [],
    };
    store.putTask(rec);
    manager._captureInvocation(rec, cfg.invocationArgs, cfg.sourceTool, cfg.stdinText, cfg.reviewScope);
    return rec;
  };
  const longFeedback = "PREFIX " + "x".repeat(3000) + " SUFFIX_MARKER";
  const findings = Array.from({ length: 25 }, (_, index) => ({
    severity: "high", file: `src/f${index}.js`, line: index + 1,
    title: `Finding ${index}`, detail: "d".repeat(200), suggestion: "s",
  }));
  const reworked = await manager.rework({ taskId: source.taskId, feedback: longFeedback, findings });
  const invocation = readTaskInvocation(store.getTaskDir(reworked.taskId), store.dataDir);
  assert.ok(invocation);
  assert.equal(invocation.feedback, longFeedback);
  assert.equal(invocation.rawPrompt, longFeedback);
  assert.ok(invocation.feedback.includes("SUFFIX_MARKER"));
  assert.equal(invocation.args.findings.length, 25);
  const persistedRoot = store.getTask(source.taskId);
  assert.ok(persistedRoot.reworkHistory[0].feedback.length <= 1250);
  const savedTask = store.getTask(reworked.taskId);
  assert.ok(savedTask.reworkFeedback.length <= 1250);
  assert.equal(savedTask.reworkFindings.length, 20);
});

test("enforces 0o700 on pre-existing task directories on POSIX", t => {
  if (process.platform === "win32") {
    t.skip("POSIX mode bits are not enforced on Windows");
    return;
  }
  const root = temporary(t);
  const taskDir = path.join(root, "tasks", "cdx_perm");
  fs.mkdirSync(taskDir, { recursive: true });
  fs.chmodSync(taskDir, 0o755);
  writeTaskInvocation(taskDir, buildInvocationRecord({ rawPrompt: "hello" }), root);
  assert.equal(fs.statSync(taskDir).mode & 0o777, 0o700);

  const store = new TaskStore({ dataDir: path.join(root, "store-data") });
  const storeTaskDir = store.getTaskDir("cdx_store_perm");
  fs.mkdirSync(storeTaskDir, { recursive: true });
  fs.chmodSync(storeTaskDir, 0o755);
  store.ensureTaskDir("cdx_store_perm");
  assert.equal(fs.statSync(storeTaskDir).mode & 0o777, 0o700);
});
