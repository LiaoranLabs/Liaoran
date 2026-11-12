import { describe, expect, it, vi } from "vitest";
import { createSandboxTool } from "../src/lib/agent-tools/sandbox";

function ndjsonStream(events: object[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(c) {
      for (const e of events)
        c.enqueue(new TextEncoder().encode(`${JSON.stringify(e)}\n`));
      c.close();
    },
  });
}

function depsWith(events: object[], broadcasts: unknown[] = []) {
  return {
    agentTaskId: "run-1",
    broadcast: async (e: unknown) => {
      broadcasts.push(e);
    },
    sandbox: {
      getExec: async () => ({ execStream: async () => ndjsonStream(events) }),
    },
  } as never;
}

describe("exec tool", () => {
  it("propagates Sandbox credit exhaustion as a billing block", async () => {
    const tool = createSandboxTool({
      agentTaskId: "run-1",
      broadcast: async () => {},
      sandbox: {
        getExec: async () => ({
          execStream: async () => { throw new Error("AI credit quota exhausted"); },
        }),
      },
    } as never)!;
    await expect(tool.execute!({ command: "ls" }, {} as never))
      .rejects.toMatchObject({ code: "ai_credits_exhausted" });
  });

  it("returns the blocked reason as data when no workbench exists", async () => {
    // Cost control: tools never provision — the stub only reports.
    const tool = createSandboxTool({
      agentTaskId: "run-1",
      broadcast: async () => {},
      sandbox: { blockedReason: "no workbench — start it first" },
    } as never)!;
    const result = await tool.execute!({ command: "ls" }, {} as never);
    // Envelope contract: blocked runs come back as a structured error.
    expect(result).toMatchObject({
      ok: false,
      error: {
        code: "sandbox_disabled",
        message: "no workbench — start it first",
      },
    });
  });

  it("accumulates stdout/stderr and returns the exit code as data", async () => {
    const broadcasts: unknown[] = [];
    const tool = createSandboxTool(
      depsWith(
        [
          { type: "start" },
          { type: "stdout", data: "hello\n" },
          { type: "stderr", data: "warn\n" },
          { type: "complete", exitCode: 3 },
        ],
        broadcasts,
      ),
    )!;
    const result = await tool.execute!({ command: "false" }, {} as never);
    // Non-zero exits are data, not errors — ok:true with the exec
    // result in the envelope's data.
    expect(result).toMatchObject({
      ok: true,
      data: {
        kind: "sandbox",
        command: "false",
        exitCode: 3,
        stdout: "hello\n",
        stderr: "warn\n",
        truncated: false,
      },
    });
    expect(
      broadcasts.some(
        (b) => (b as { type: string }).type === "sandbox.exec.done",
      ),
    ).toBe(true);
  });

  it("reports stream errors as error text, not a throw", async () => {
    const tool = createSandboxTool(
      depsWith([{ type: "error", error: "container died" }]),
    )!;
    const result = await tool.execute!({ command: "x" }, {} as never);
    expect(result).toMatchObject({
      ok: true,
      data: { kind: "sandbox", exitCode: null, error: "container died" },
    });
  });

  it("returns null builder without deps.sandbox (opt-in off)", () => {
    expect(createSandboxTool({} as never)).toBeNull();
  });

  it("aborts and returns when the stream never completes", async () => {
    vi.useFakeTimers();
    try {
      const tool = createSandboxTool({
        agentTaskId: "run-1",
        broadcast: async () => {},
        sandbox: {
          getExec: async () => ({
            // One stdout event, then the stream stays open forever —
            // simulates a container that ignores its timeout.
            execStream: async () =>
              new ReadableStream<Uint8Array>({
                start(c) {
                  c.enqueue(
                    new TextEncoder().encode(
                      `${JSON.stringify({ type: "stdout", data: "started\n" })}\n`,
                    ),
                  );
                },
              }),
          }),
        },
      } as never)!;
      const pending = tool.execute!(
        { command: "sleep infinity", timeoutSeconds: 1 },
        {} as never,
      );
      await vi.advanceTimersByTimeAsync(1000 + 10_000);
      const result = await pending;
      expect(result).toMatchObject({
        ok: true,
        data: { kind: "sandbox", exitCode: null, stdout: "started\n" },
      });
      expect((result as { data?: { error?: string } }).data?.error).toMatch(
        /timed out after 1s/,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders a real exec result through toModelOutput (AI SDK wraps as { output })", async () => {
    const tool = createSandboxTool(
      depsWith([
        { type: "stdout", data: "hello\n" },
        { type: "complete", exitCode: 0 },
      ]),
    )!;
    const result = await tool.execute!({ command: "echo hello" }, {} as never);
    // AI SDK hands toModelOutput the WRAPPED result, not the bare value.
    // The model reads the serialized envelope: structured stdout /
    // exitCode it can branch on, not formatted display text.
    const out = tool.toModelOutput!({ output: result } as never);
    expect(out.type).toBe("text");
    const parsed = JSON.parse(String(out.value)) as {
      ok: boolean;
      data: { command: string; stdout: string; exitCode: number };
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.data.command).toBe("echo hello");
    expect(parsed.data.stdout).toContain("hello");
    expect(parsed.data.exitCode).toBe(0);
  });

  it("tolerates a plan-gate block string in toModelOutput", () => {
    const tool = createSandboxTool(depsWith([]))!;
    const out = tool.toModelOutput!({
      output: "[plan-upgrade-required] feature=sandbox",
    } as never);
    expect(out).toEqual({
      type: "text",
      value: "[plan-upgrade-required] feature=sandbox",
    });
  });

  it("serializes concurrent exec calls — second command starts after the first stream drains", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const calls: string[] = [];
    const tool = createSandboxTool({
      agentTaskId: "run-1",
      broadcast: async () => {},
      sandbox: {
        getExec: async () => ({
          execStream: async (cmd: string) => {
            calls.push(cmd);
            return new ReadableStream<Uint8Array>({
              async start(c) {
                if (cmd === "first") await gate; // hold the first stream open
                c.enqueue(
                  new TextEncoder().encode(
                    `data: ${JSON.stringify({ type: "complete", exitCode: 0 })}\n\n`,
                  ),
                );
                c.close();
              },
            });
          },
        }),
      },
    } as never)!;

    const first = tool.execute!({ command: "first" }, {} as never);
    const second = tool.execute!({ command: "second" }, {} as never);
    await new Promise((r) => setTimeout(r, 10));
    expect(calls).toEqual(["first"]); // second not dispatched yet
    release();
    await Promise.all([first, second]);
    expect(calls).toEqual(["first", "second"]);
  });
});
