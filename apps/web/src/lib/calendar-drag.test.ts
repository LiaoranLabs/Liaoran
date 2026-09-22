import { expect, it } from "vitest";
import {
  deviceTimezone,
  formatLocalDate,
  formatLocalTime,
  taskDueDate,
  type Task,
} from "@liaoran/shared";
import {
  calendarDropTargetIso,
  calendarReschedulePatch,
} from "./calendar-drag";

function task(schedule: Partial<Task>): Task {
  return {
    id: "task",
    title: "Calendar task",
    kind: "user",
    status: "next",
    createdAt: new Date("2026-09-01T00:00:00Z"),
    updatedAt: new Date("2026-09-01T00:00:00Z"),
    ...schedule,
  };
}

it("saves a cross-timezone drop on the device-local destination date", () => {
  const source = task({
    dueDate: taskDueDate("2026-09-24", "09:15", "Pacific/Auckland"),
    time: "09:15",
    timezone: "Pacific/Auckland",
  });
  const patch = calendarReschedulePatch(source, "2026-09-25");
  expect(formatLocalDate(patch.dueDate)).toBe("2026-09-25");
  expect(patch.time).toBe(formatLocalTime(source.dueDate!));
  expect(patch.timezone).toBe(deviceTimezone());
});

it("uses the displayed day for a date-only task-row drop target", () => {
  const target = task({
    dueDate: taskDueDate("2026-09-24", null, "America/New_York"),
    time: null,
    timezone: "America/New_York",
  });
  expect(calendarDropTargetIso({ type: "task", task: target })).toBe(
    "2026-09-24",
  );
  expect(
    calendarDropTargetIso({
      type: "task",
      task: target,
      group: "calendar:day:2026-09-24",
    }),
  ).toBe("2026-09-24");
  expect(
    calendarDropTargetIso({
      type: "task",
      task: target,
      group: "calendar:day:2026-09-26",
    }),
  ).toBe("2026-09-26");
  expect(
    calendarDropTargetIso({
      type: "task",
      task: target,
      group: "calendar:overdue",
    }),
  ).toBe("overdue");
});

it("keeps date-only drops without a clock while adopting the device timezone", () => {
  const source = task({
    dueDate: taskDueDate("2026-09-24", null, "America/New_York"),
    time: null,
    timezone: "America/New_York",
  });
  expect(calendarReschedulePatch(source, "2026-09-25")).toEqual({
    dueDate: taskDueDate("2026-09-25", null, deviceTimezone()),
    time: null,
    timezone: deviceTimezone(),
  });
});
