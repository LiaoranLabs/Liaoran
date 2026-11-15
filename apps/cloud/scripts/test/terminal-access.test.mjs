import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const { outputText } = ts.transpileModule(
  readFileSync(new URL("../../src/agent/sandbox/terminal.ts", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
);
const flush = () => new Promise((resolve) => setImmediate(resolve));

async function fixture() {
  let allowed = true;
  let killed = false;
  let stdout;
  let resolveExit;
  let checkpoint;
  let checks = 0;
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
  const response = await exports.openTerminal({ exec: async () => process },
    new Request("https://liaoran.test/api/sandbox/terminal", { headers: { Upgrade: "websocket" } }), {
      cwd: "/workspace",
      authorize: async () => {
        checks++;
        if (!allowed) throw new Error("Membership revoked");
      },
      synchronize: async () => {},
    });
  assert.equal(response.status, 101);
  return {
    server, writes, resizes,
    get checks() { return checks; },
    get killed() { return killed; },
    revoke: () => { allowed = false; },
    input: (data) => server.dispatchEvent(new MessageEvent("message", { data })),
    output: (bytes) => stdout.enqueue(new Uint8Array(bytes)),
    checkpoint: () => checkpoint?.(),
  };
}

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
