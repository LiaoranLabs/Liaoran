import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TaskTriggerSchema } from "./index.ts";

describe("TaskTriggerSchema", () => {
  it("round-trips pre-retirement rows without losing their condition", () => {
    const legacy = {
      event: "task.created",
      condition: { status: "inbox", hasDueDate: false },
    };
    const parsed = TaskTriggerSchema.safeParse(legacy);
    assert.equal(parsed.success, true);
    assert.deepEqual(parsed.data, legacy);
    assert.equal(
      TaskTriggerSchema.safeParse({ event: "task.deleted" }).success,
      false,
    );
  });
  it("accepts explicitly enabled task creation and update triggers", () => {
    for (const event of ["task.created", "task.updated"]) {
      assert.deepEqual(TaskTriggerSchema.parse({ event, enabled: true }), { event, enabled: true });
    }
  });
});
