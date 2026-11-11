import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getTaskEventTrigger,
  taskEventScheduleChange,
  taskEventTriggerMatches,
} from "./task-events.ts";

test("only explicitly enabled supported triggers activate event automation", () => {
  for (const value of [
    null,
    "invalid",
    {},
    { event: "task.created" },
    { event: "task.updated", enabled: false },
    { event: "task.deleted", enabled: true },
  ]) {
    assert.equal(getTaskEventTrigger(value), null);
  }
  const trigger = { event: "task.updated", enabled: true };
  assert.deepEqual(getTaskEventTrigger(trigger), trigger);
  assert.deepEqual(getTaskEventTrigger(JSON.stringify(trigger)), trigger);
});

test("event schedules replace time, repeat and alarm settings", () => {
  assert.deepEqual(taskEventScheduleChange("task.created"), {
    trigger: { event: "task.created", enabled: true },
    dueDate: null,
    time: null,
    timezone: null,
    recurrence: null,
    alarmEnabled: false,
  });
  assert.equal(taskEventScheduleChange(null).trigger, null);
});

test("task events match any other task but exclude paused and unassigned controls", () => {
  const control = {
    id: "control",
    assigneeId: "agent",
    status: "next",
    trigger: { event: "task.created", enabled: true },
  };
  const event = {
    taskId: "unrelated-project-task",
    event: "task.created",
  } as const;
  assert.equal(taskEventTriggerMatches(control, event), true);
  assert.equal(
    taskEventTriggerMatches(control, { ...event, taskId: control.id }),
    false,
  );
  assert.equal(
    taskEventTriggerMatches(control, { ...event, event: "task.updated" }),
    false,
  );
  assert.equal(
    taskEventTriggerMatches({ ...control, assigneeId: null }, event),
    false,
  );
  for (const status of ["done", "archived", "blocked", "someday"]) {
    assert.equal(taskEventTriggerMatches({ ...control, status }, event), false);
  }
});
