import { describe, expect, it } from "vitest";

import { createFetchUrlTool } from "../src/lib/agent-tools/fetch-url";
import type { ToolDeps } from "../src/lib/agent-tools/types";

// The string-tolerant toModelOutput is the fix for a documented
// run-bricking failure: a legacy plan-gate block substituted a reason STRING
// as the tool result, and every later turn's transcript conversion
// feeds it back through this toModelOutput — Think's own converter
// reads `.ok`/`.message` off it and emits
// `{type:"error-text", value: undefined}`, which fails streamText's
// ModelMessage schema validation forever. These tests pin the
// passthrough contract across think upgrades.
describe("fetch_url toModelOutput", () => {
  const tool = createFetchUrlTool({
    nativeWorkspace: undefined,
  } as unknown as Pick<ToolDeps, "nativeWorkspace">);

  it("keeps legacy block-reason strings readable in persisted runs", async () => {
    const out = await tool.toModelOutput?.({
      toolCallId: "t1",
      input: {},
      output: "[plan-upgrade-required] feature=webAccess\nblocked",
    } as never);
    expect(out).toEqual({
      type: "text",
      value: "[plan-upgrade-required] feature=webAccess\nblocked",
    });
  });

  it("serializes structured outputs as JSON for the model", async () => {
    // Envelope contract: the model reads the serialized object (our
    // toolErr envelope in practice), not Think's error-text conversion.
    const out = (await tool.toModelOutput?.({
      toolCallId: "t2",
      input: {},
      output: { ok: false, message: "fetch failed" },
    } as never)) as { type: string; value: unknown };
    expect(out.type).toBe("text");
    expect(JSON.parse(String(out.value))).toEqual({
      ok: false,
      message: "fetch failed",
    });
  });
});
