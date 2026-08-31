import { describe, expect, it } from "vitest";
import { deriveStableEntityId } from "../src/lib/stable-entity-id";

describe("deriveStableEntityId", () => {
  it("is stable for one workflow identity and separates different tool calls", async () => {
    const first = await deriveStableEntityId(
      "agent-task-create",
      "run-1",
      "call-1",
    );
    const retry = await deriveStableEntityId(
      "agent-task-create",
      "run-1",
      "call-1",
    );
    const sibling = await deriveStableEntityId(
      "agent-task-create",
      "run-1",
      "call-2",
    );

    expect(retry).toBe(first);
    expect(sibling).not.toBe(first);
    expect(first).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
});
