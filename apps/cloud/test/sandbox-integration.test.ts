/**
 * Real-container integration test — needs a Docker host and the
 * sandbox image build, so it only runs when explicitly asked:
 *
 *   RUN_SANDBOX_IT=1 pnpm --dir apps/cloud exec vitest run test/sandbox-integration.test.ts
 *
 * Exercises the SDK surface our modules depend on (exec streaming,
 * file round-trip, destroy) against a real container via wrangler's
 * local runtime.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import {
  getSandbox,
  parseSSEStream,
  type ExecEvent,
} from "@cloudflare/sandbox";

const enabled = !!process.env.RUN_SANDBOX_IT;

describe.skipIf(!enabled)("sandbox container integration", () => {
  const id = `it-${crypto.randomUUID()}`;

  it("execs a command and streams stdout to completion", async () => {
    const sandbox = getSandbox(
      (env as { Sandbox: DurableObjectNamespace }).Sandbox as never,
      id,
    );
    const stream = await sandbox.execStream("echo hi");
    let stdout = "";
    let exitCode: number | null = null;
    for await (const event of parseSSEStream<ExecEvent>(stream)) {
      if (event.type === "stdout") stdout += event.data ?? "";
      if (event.type === "complete") exitCode = event.exitCode ?? null;
    }
    expect(stdout.trim()).toBe("hi");
    expect(exitCode).toBe(0);
  });

  it("round-trips a file write/read", async () => {
    const sandbox = getSandbox(
      (env as { Sandbox: DurableObjectNamespace }).Sandbox as never,
      id,
    );
    await sandbox.mkdir("/workspace/it", { recursive: true });
    await sandbox.writeFile("/workspace/it/hello.txt", "workbench");
    const { content } = await sandbox.readFile("/workspace/it/hello.txt");
    expect(content).toBe("workbench");
  });

  it("destroys cleanly", async () => {
    const sandbox = getSandbox(
      (env as { Sandbox: DurableObjectNamespace }).Sandbox as never,
      id,
    );
    await expect(sandbox.destroy()).resolves.not.toThrow();
  });
});
