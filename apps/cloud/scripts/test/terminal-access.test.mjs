import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { createTestSourceLoader } from "../lib/test-source-loader.mjs";

const { outputText } = ts.transpileModule(
  readFileSync(new URL("../../src/agent/sandbox/terminal.ts", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
);
const flush = () => new Promise((resolve) => setImmediate(resolve));

async function fixture({ beforeOpen = () => {}, onExec = () => {}, lifetime } = {}) {
  let allowed = true;
  let killed = false;
  let stdout;
  let resolveExit;
  let checkpoint;
  let checks = 0;
  let syncs = 0;
  let touches = 0;
  const writes = [];
  const resizes = [];
  const process = {
    stdin: new WritableStream({ write: (bytes) => writes.push([...bytes]) }),
    stdout: new ReadableStream({ start: (controller) => { stdout = controller; } }),
    exitCode: new Promise((resolve) => { resolveExit = resolve; }),
    resize: (...size) => resizes.push(size),
    kill: () => {
      if (killed) return;
      killed = true;
      stdout.close();
      resolveExit(0);
    },
  };
  class Socket extends EventTarget {
    readyState = 1;
    sent = [];
    code;
    accept() {}
    send(bytes) { this.sent.push([...bytes]); }
    close(code) {
      if (this.readyState !== 1) return;
      this.readyState = 3;
      this.code = code;
      this.dispatchEvent(new Event("close"));
    }
  }
  const client = new Socket();
  const server = new Socket();
  const exports = {};
  new Function("exports", "require", "WebSocketPair", "WebSocket", "Response", "setInterval", "clearInterval", outputText)(
    exports,
    () => ({ killWhileRunning: () => () => process.kill() }),
    function () { return { 0: client, 1: server }; },
    { OPEN: 1 },
    class { constructor(_body, options) { Object.assign(this, options); } },
    (callback) => { checkpoint = callback; return 1; },
    () => { checkpoint = undefined; },
  );
  const response = await exports.openTerminal({ exec: async () => { onExec(); return process; } },
    new Request("https://liaoran.test/api/sandbox/terminal", { headers: { Upgrade: "websocket" } }), {
      cwd: "/workspace",
      beforeOpen,
      lifetime,
      authorize: async () => {
        checks++;
        if (!allowed) throw new Error("Membership revoked");
      },
      synchronize: async () => { syncs++; },
      touch: async () => { touches++; },
    });
  assert.equal(response.status, 101);
  return {
    server, writes, resizes,
    get syncs() { return syncs; },
    get touches() { return touches; },
    get checks() { return checks; },
    get killed() { return killed; },
    revoke: () => { allowed = false; },
    input: (data) => server.dispatchEvent(new MessageEvent("message", { data })),
    output: (bytes) => stdout.enqueue(new Uint8Array(bytes)),
    checkpoint: () => checkpoint?.(),
  };
}

test("a terminal cannot open after shutdown begins during authorization", async () => {
  const stopping = new Error("Sandbox is stopping");
  await assert.rejects(fixture({
    beforeOpen: () => { throw stopping; },
    onExec: () => assert.fail("The terminal process must wait for a new connection"),
  }), stopping);
});

test("sandbox shutdown closes the terminal and stops its background sync", async () => {
  const lifetime = new AbortController();
  const terminal = await fixture({ lifetime: lifetime.signal });
  lifetime.abort();
  terminal.checkpoint();
  await flush();
  assert.equal(terminal.server.code, 1000);
  assert.equal(terminal.killed, true);
  assert.equal(terminal.syncs, 0);
});

test("terminal upgrades report a shutdown conflict and accept a later retry", async () => {
  const load = createTestSourceLoader(fileURLToPath(new URL("../../..", import.meta.url)));
  const provision = load("cloud/src/agent/sandbox/provision.ts", { "./registry": {} });
  const { SANDBOX_STOPPING_MESSAGE: stopping, SANDBOX_NOT_READY_MESSAGE: notReady } = provision;
  const errors = [];
  let phase = "prepare";
  const sandbox = {
    runtimeStatus: async () => ({ status: "stopping", activeInstanceType: null }),
    fetch: async (request) => {
      if (phase === "upgrade") throw new Error(stopping);
      assert.equal(request.headers.get("x-actor-user-id"), "actor");
      return new Response("terminal");
    },
  };
  const { sandboxRouter } = load("cloud/src/routes/sandbox.ts", {
    "../agent/sandbox/gc": {},
    "../agent/sandbox/provision": provision,
    "../agent/sandbox/registry": {},
    "../agent/sandbox/snapshot": {},
    "../agent/sandbox/tool-deps": { ensureWorkbenchReady: async () => {
      if (phase === "prepare") throw new Error(stopping);
      if (phase === "timeout") throw new Error(notReady);
      if (phase === "failed") throw new Error("Restore failed");
      return sandbox;
    } },
    "../lib/billing/errors": { asBillingLimitError: () => null },
    "../lib/billing/plan-features": { assertCanUseBillingFeature: async () => {} },
    "../lib/tenant-context": { ACTOR_USER_ID_HEADER: "x-actor-user-id", assertTenantWritable() {} },
    "../lib/with-auth": { withAuthedTenantDb: (_, run) => run({ id: "actor" }, { userId: "space" }) },
  });
  sandboxRouter.onError((error, c) => { errors.push(error.message); return c.text("Internal server error", 500); });
  const env = { Sandbox: { getByName: () => sandbox } };
  const connect = () => sandboxRouter.request("/terminal", { headers: { Upgrade: "websocket" } }, env);

  for (const stage of ["prepare", "upgrade"]) {
    phase = stage;
    const response = await connect();
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, "sandbox_stopping");
  }
  assert.equal((await sandboxRouter.request("/restart", { method: "POST" }, env)).status, 409);

  phase = "timeout";
  const timedOut = await connect();
  assert.equal(timedOut.status, 503);
  assert.equal((await timedOut.json()).code, "sandbox_not_ready");

  phase = "ready";
  assert.equal(await (await connect()).text(), "terminal");
  assert.deepEqual(errors, []);

  phase = "failed";
  assert.equal((await connect()).status, 500);
  assert.deepEqual(errors, ["Restore failed"]);
});

test("terminal rechecks membership before input and blocks removed or demoted members", async () => {
  const terminal = await fixture();
  terminal.input(new Uint8Array([1, 2]).buffer);
  await flush();
  assert.deepEqual(terminal.writes, [[1, 2]]);
  terminal.revoke();
  terminal.input(new Uint8Array([3, 4]).buffer);
  terminal.input(JSON.stringify({ cols: 90, rows: 30 }));
  await flush();
  assert.deepEqual(terminal.writes, [[1, 2]]);
  assert.deepEqual(terminal.resizes, []);
  assert.equal(terminal.server.code, 1008);
  assert.equal(terminal.killed, true);
});

test("terminal output cannot disclose organization data after membership revocation", async () => {
  const terminal = await fixture();
  terminal.output([7]);
  await flush();
  assert.deepEqual(terminal.server.sent, [[7]]);
  terminal.revoke();
  terminal.output([8]);
  await flush();
  assert.deepEqual(terminal.server.sent, [[7]]);
  assert.equal(terminal.server.code, 1008);
  assert.equal(terminal.killed, true);
});

test("only terminal input keeps the sandbox active and quiet terminals sync less often", async () => {
  const realNow = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  try {
    const terminal = await fixture();
    const tick = async (elapsed) => {
      now += elapsed;
      terminal.checkpoint();
      await flush();
    };
    await tick(2000);
    await tick(2000);
    assert.deepEqual([terminal.touches, terminal.syncs], [1, 2]);
    terminal.input(new Uint8Array([1]).buffer);
    await flush();
    await tick(2000);
    assert.deepEqual([terminal.touches, terminal.syncs], [2, 3]);
    terminal.output([7]);
    await flush();
    await tick(40_000);
    await tick(2000);
    assert.deepEqual([terminal.touches, terminal.syncs], [2, 4]);
    await tick(15_000);
    assert.deepEqual([terminal.touches, terminal.syncs], [2, 5]);
  } finally {
    Date.now = realNow;
  }
});

test("idle terminals are closed by the authorization checkpoint", async () => {
  const terminal = await fixture();
  const previousChecks = terminal.checks;
  terminal.revoke();
  terminal.checkpoint();
  await flush();
  assert.ok(terminal.checks > previousChecks);
  assert.equal(terminal.server.code, 1008);
  assert.equal(terminal.killed, true);
});
