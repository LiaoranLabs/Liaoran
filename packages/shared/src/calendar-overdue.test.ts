import assert from "node:assert/strict";
import { test } from "node:test";
import type { Task } from "./schemas/index.ts";
import { calendarOverdueDropPatch } from "./calendar-overdue.ts";
import { sortTasksByManualOrder, taskOrderScope } from "./task-order.ts";
import { taskDueDate } from "./task-schedule.ts";
import { deviceTimezone } from "./util/timezone.ts";

const now = new Date(2026, 8, 26, 12);
const scope = taskOrderScope.calendarOverdue();

function task(id: string, time: string | null, day = "2026-09-24"): Task {
  const timezone = deviceTimezone();
  return {
    id,
    title: id,
    kind: "user",
    status: "next",
    createdAt: now,
    updatedAt: now,
    dueDate: taskDueDate(day, time, timezone),
    time,
    timezone,
  };
}

test("overdue reordering persists independently of the scheduled clock", () => {
  const nine = task("nine", "09:00");
  const ten = task("ten", "10:00");
  const noon = task("noon", "12:00");
  const ordered = [nine, noon, ten];
  const patch = calendarOverdueDropPatch(noon, ordered, now)!;
  assert.ok(patch.orderNums?.[scope]);
  assert.equal(patch.dueDate, undefined);
  assert.equal(patch.time, undefined);
  assert.equal(patch.timezone, undefined);
  const saved = { ...noon, ...patch };
  const after = sortTasksByManualOrder([nine, ten, saved], scope);
  assert.deepEqual(
    after.map((t) => t.id),
    ["nine", "noon", "ten"],
  );
  assert.equal(saved.dueDate?.getTime(), noon.dueDate?.getTime());
  assert.equal(saved.time, "12:00");
  assert.equal(calendarOverdueDropPatch(saved, after, now), null);
});

test("moving into overdue keeps the clock and requested insertion position", () => {
  for (const time of ["01:00", "12:00", null]) {
    const nine = task("nine", "09:00");
    const ten = task("ten", "10:00");
    const future = task("future", time, "2026-09-28");
    const patch = calendarOverdueDropPatch(future, [nine, future, ten], now)!;
    assert.equal(patch.time, time);
    assert.equal(patch.timezone, deviceTimezone());
    assert.equal(
      patch.dueDate?.getTime(),
      taskDueDate("2026-09-24", time, deviceTimezone()).getTime(),
    );
    const saved = { ...future, ...patch };
    assert.deepEqual(
      sortTasksByManualOrder([nine, ten, saved], scope).map((t) => t.id),
      ["nine", "future", "ten"],
    );
  }
});
