import { describe, expect, it } from "vitest";
import { taskCreateInputForSpace } from "./task-create-input";

describe("task creation ownership", () => {
  it("defaults an organization task to the current person and retains deadline reminders", () => {
    const input = taskCreateInputForSpace(
      {
        title: "Shared task",
        dueDate: "2026-12-01T09:00:00.000Z",
        alarmEnabled: true,
      },
      "person-a",
    );
    expect(input.assigneeId).toBe("person-a");
    expect(input.alarmEnabled).toBe(true);
    expect(input.dueDate).toEqual(new Date("2026-12-01T09:00:00.000Z"));
  });

  it("passes through a bot event trigger", () => {
    const trigger = { event: "task.created" as const, enabled: true };
    const input = taskCreateInputForSpace(
      { title: "Automated", assigneeId: "bot-a", trigger, alarmEnabled: false },
      "person-a",
    );
    expect(input.trigger).toEqual(trigger);
    expect(input.alarmEnabled).toBe(false);
  });

  it("keeps explicit unassigned and bot selections", () => {
    expect(
      taskCreateInputForSpace(
        { title: "Unassigned", assigneeId: null },
        "person-a",
      ).assigneeId,
    ).toBeNull();
    expect(
      taskCreateInputForSpace(
        { title: "Automated", assigneeId: "bot-a" },
        "person-a",
      ).assigneeId,
    ).toBe("bot-a");
  });

  it("preserves the personal default", () => {
    expect(
      taskCreateInputForSpace({ title: "Personal" }).assigneeId,
    ).toBeUndefined();
  });
});
