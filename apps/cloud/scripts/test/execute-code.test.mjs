import assert from "node:assert/strict";
import { test } from "node:test";
import { createExecuteCodeTool } from "../../src/lib/agent-tools/execute-code.ts";

const options = { toolCallId: "call-123", messages: [], context: {} };
const success = {
  status: "completed",
  exitCode: 0,
  stdout: "saved",
  stderr: "",
  value: 42,
};

test("new executions use the SDK's missing-execution code and retain their tool-call ID", async () => {
  const runtime = {
    async getExec(id) {
      assert.equal(id, options.toolCallId);
      throw Object.assign(new Error("no such execution"), { code: "ENOENT" });
    },
    async exec(source, config) {
      assert.match(source, /import \* as tools from "codemode:tools"/);
      assert.equal(config.id, options.toolCallId);
      assert.equal(config.onInterrupt, "replay");
      return { result: async () => success };
    },
  };
  const tool = createExecuteCodeTool({ codemode: { runtime, tools: {} } });
  const result = await tool.execute({ code: "return 42" }, options);
  assert.equal(result.ok, true);
  assert.equal(result.data.value, 42);
});

test("replayed tool calls reattach to the saved execution without running it again", async () => {
  const runtime = {
    getExec: async () => ({ result: async () => success }),
    async exec() {
      assert.fail("Execution must not restart");
    },
  };
  const tool = createExecuteCodeTool({ codemode: { runtime, tools: {} } });
  assert.deepEqual(
    (await tool.execute({ code: "return 42" }, options)).data,
    success,
  );
});

test("storage failures do not create a replacement execution", async () => {
  const runtime = {
    async getExec() {
      throw Object.assign(new Error("storage unavailable"), { code: "EIO" });
    },
    async exec() {
      assert.fail("A storage error is not a missing execution");
    },
  };
  const tool = createExecuteCodeTool({ codemode: { runtime, tools: {} } });
  const result = await tool.execute({ code: "return 42" }, options);
  assert.equal(result.ok, false);
  assert.match(result.error.message, /storage unavailable/);
});

test("cancellation stops a running durable execution", async () => {
  const abort = new AbortController();
  let finish;
  let started;
  const running = new Promise((resolve) => {
    started = resolve;
  });
  const signals = [];
  const runtime = {
    getExec: async () => ({
      result: () => {
        started();
        return new Promise((resolve) => {
          finish = resolve;
        });
      },
      kill: async (signal) => {
        signals.push(signal);
      },
    }),
  };
  const tool = createExecuteCodeTool({ codemode: { runtime, tools: {} } });
  const result = tool.execute(
    { code: "return 42" },
    { ...options, abortSignal: abort.signal },
  );
  await running;
  abort.abort();
  finish({ ...success, exitCode: 143 });
  assert.equal((await result).ok, false);
  assert.deepEqual(signals, ["SIGTERM"]);
});
