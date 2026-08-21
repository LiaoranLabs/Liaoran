import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TaskTriggerSchema } from "./index.ts";

describe("TaskTriggerSchema (vestigial)", () => {
  it("round-trips pre-retirement rows without losing their condition", () => {
    // The column is inert but still syncs; a legacy condition blob
    // must survive parse → write-back untouched.
    const legacy = {
      event: "task.created",
      condition: { status: "inbox", hasDueDate: false },
    };
    const parsed = TaskTriggerSchema.safeParse(legacy);
    assert.equal(parsed.success, true);
    assert.deepEqual(parsed.data, legacy);
    assert.equal(
      TaskTriggerSchema.safeParse({ event: "task.updated" }).success,
      false,
    );
  });
});
