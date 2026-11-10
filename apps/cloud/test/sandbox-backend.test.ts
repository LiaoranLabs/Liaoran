import { describe, expect, it } from "vitest";
import { withoutRpcSignals } from "../src/agent/sandbox/backend";

describe("withoutRpcSignals", () => {
  it("never forwards an AbortSignal and still honours it locally", async () => {
    let finish: (response: Response) => void = () => {};
    let cancelled = false;
    const calls: unknown[][] = [];
    const host = {
      start: async (...args: unknown[]) => {
        calls.push(args);
        return { runtimeId: "r" };
      },
      fetchPort: (...args: unknown[]) => {
        calls.push(args);
        return new Promise<Response>((resolve) => {
          finish = resolve;
        });
      },
    };
    const wrapped = withoutRpcSignals(host);

    expect(await Promise.resolve(wrapped)).toBe(wrapped);
    expect(await wrapped.start({ image: "x" })).toEqual({ runtimeId: "r" });

    const controller = new AbortController();
    const pending = wrapped.fetchPort(8080, "http://container/health", {
      method: "HEAD",
      signal: controller.signal,
    });
    controller.abort(new Error("timed out"));
    await expect(pending).rejects.toThrow("timed out");

    finish(
      new Response(
        new ReadableStream({
          cancel() {
            cancelled = true;
          },
        }),
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(calls).toEqual([
      [{ image: "x" }],
      [8080, "http://container/health", { method: "HEAD" }],
    ]);
    expect(cancelled).toBe(true);
  });
});
