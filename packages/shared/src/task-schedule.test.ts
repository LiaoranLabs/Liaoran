import assert from "node:assert/strict";
import { test } from "node:test";
import {
  expandRecurrenceInRange,
  nextDueFromRecurrence,
  nextRecurrenceOccurrenceAfter,
} from "./recurrence.ts";
import {
  buildTaskReminderRequests,
  getTaskReminderTriggerAt,
} from "./task-reminders.ts";
import {
  changeTaskRecurrence,
  formatTaskSchedule,
  taskCalendarDate,
  moveTaskToDate,
  recurringSchedulePatch,
  taskDueDate,
  taskScheduleFromPicker,
  taskScheduleForDevice,
  taskSchedulePickerDate,
  timeInTimezone,
} from "./task-schedule.ts";
import { TaskTimeSchema, TaskTimezoneSchema } from "./schemas/index.ts";
import { deviceTimezone } from "./util/timezone.ts";

const daily = { rule: "daily", strategy: "fluid" } as const;

test("date-only interval projections keep the master but advance from its midnight trigger", () => {
  const timezone = deviceTimezone();
  const start = taskDueDate("2026-09-24", null, timezone);
  for (const intervalMinutes of [360, 1440, 2880]) {
    const recurrence = {
      rule: "interval",
      intervalMinutes,
      strategy: "fluid",
    } as const;
    const occurrences = expandRecurrenceInRange(
      recurrence,
      start,
      new Date(2026, 8, 27, 23, 59, 59, 999),
      90,
      { time: null, timezone },
    );
    assert.equal(occurrences[0].getTime(), start.getTime());
    const nextDay = intervalMinutes === 2880 ? 26 : 25;
    assert.equal(
      occurrences[1].getTime(),
      new Date(2026, 8, nextDay).getTime(),
    );
    assert.ok(
      occurrences
        .slice(1)
        .every(
          (date) =>
            date.getMinutes() === 0 &&
            date.getSeconds() === 0 &&
            date.getMilliseconds() === 0,
        ),
    );
  }
});

test("date-only projections include the final visible day across timezones", () => {
  const schedule = { timezone: "America/New_York", time: null };
  const start = taskDueDate("2026-09-23", null, schedule.timezone);
  const rangeEnd = new Date(2026, 8, 24, 23, 59, 59, 999);
  const occurrences = expandRecurrenceInRange(
    daily,
    start,
    rangeEnd,
    90,
    schedule,
  );
  assert.deepEqual(
    occurrences.map((dueDate) =>
      taskCalendarDate({ ...schedule, dueDate })!.getDate(),
    ),
    [23, 24],
  );
  for (const recurrence of [
    daily,
    { rule: "interval", intervalMinutes: 1440, strategy: "fluid" } as const,
  ]) {
    const master = taskDueDate("2026-09-24", null, schedule.timezone);
    const projected = expandRecurrenceInRange(
      recurrence,
      master,
      rangeEnd,
      1,
      schedule,
    );
    assert.equal(projected[0]?.getTime(), master.getTime());
  }
  const timed = { ...schedule, time: "23:59" };
  const timedStart = taskDueDate("2026-09-24", timed.time, timed.timezone);
  assert.equal(
    expandRecurrenceInRange(daily, timedStart, rangeEnd, 90, timed).length,
    timedStart <= rangeEnd ? 1 : 0,
  );
});

test("date-only interval projections retain elapsed-time cadence across DST", () => {
  const schedule = { time: null, timezone: "America/New_York" };
  const occurrences = expandRecurrenceInRange(
    { rule: "interval", intervalMinutes: 1440, strategy: "fluid" },
    taskDueDate("2026-03-07", null, schedule.timezone),
    new Date("2026-03-10T12:00:00Z"),
    3,
    schedule,
  );
  assert.deepEqual(
    occurrences.slice(1).map((date) => date.toISOString()),
    ["2026-03-08T05:00:00.000Z", "2026-03-09T05:00:00.000Z"],
  );
});

test("the master date-only interval occurrence stays date-only until it advances", () => {
  const schedule = {
    time: null,
    timezone: "America/New_York",
    dueDate: taskDueDate("2026-09-24", null, "America/New_York"),
    recurrence: {
      rule: "interval",
      intervalMinutes: 60,
      strategy: "fluid",
    } as const,
  };
  assert.deepEqual(
    recurringSchedulePatch(schedule, new Date(schedule.dueDate)),
    {
      dueDate: schedule.dueDate,
      time: null,
      timezone: schedule.timezone,
    },
  );
  const next = new Date("2026-09-24T05:00:00Z");
  assert.equal(recurringSchedulePatch(schedule, next).time, "01:00");
});

test("recurrence-only changes keep existing and legacy schedule metadata", () => {
  for (const timezone of ["Pacific/Auckland", null]) {
    for (const time of ["09:15", null]) {
      const schedule = {
        dueDate: new Date("2026-09-24T21:15:00Z"),
        time,
        timezone,
      };
      assert.deepEqual(changeTaskRecurrence(schedule, daily), {
        ...schedule,
        recurrence: daily,
      });
      assert.deepEqual(changeTaskRecurrence(schedule, null), {
        ...schedule,
        recurrence: null,
      });
    }
  }
});

test("adding recurrence without a date creates a date-only schedule in the device timezone", () => {
  const schedule = changeTaskRecurrence({}, daily);
  assert.equal(schedule.time, null);
  assert.equal(schedule.timezone, deviceTimezone());
  assert.ok(schedule.dueDate instanceof Date);
  assert.deepEqual(changeTaskRecurrence({}, null), {
    dueDate: null,
    time: null,
    timezone: null,
    recurrence: null,
  });
});

test("daily wall time stays fixed across DST while UTC changes", () => {
  const schedule = { time: "09:00", timezone: "America/New_York" };
  for (const [date, expected] of [
    ["2026-03-07", "2026-03-08T13:00:00.000Z"],
    ["2026-10-31", "2026-11-01T14:00:00.000Z"],
  ]) {
    const due = taskDueDate(date, schedule.time, schedule.timezone);
    assert.equal(
      nextDueFromRecurrence(daily, due, due, schedule)?.toISOString(),
      expected,
    );
  }
});

test("DST gap moves that occurrence forward without changing the intended time", () => {
  const schedule = { time: "02:30", timezone: "America/New_York" };
  const due = taskDueDate("2026-03-07", schedule.time, schedule.timezone);
  const gap = nextDueFromRecurrence(daily, due, due, schedule)!;
  assert.equal(gap.toISOString(), "2026-03-08T07:30:00.000Z");
  assert.equal(
    nextDueFromRecurrence(daily, gap, gap, schedule)?.toISOString(),
    "2026-03-09T06:30:00.000Z",
  );
  assert.equal(
    taskDueDate("2026-11-01", "01:30", schedule.timezone).toISOString(),
    "2026-11-01T05:30:00.000Z",
  );
});

test("date-only runs use the actual start of a 23-hour or 25-hour day", () => {
  const schedule = { time: null, timezone: "America/New_York" };
  for (const [date, expected] of [
    ["2026-03-08", "2026-03-08T05:00:00.000Z"],
    ["2026-11-01", "2026-11-01T04:00:00.000Z"],
  ]) {
    const due = taskDueDate(date, null, schedule.timezone);
    assert.equal(
      getTaskReminderTriggerAt(due, schedule).toISOString(),
      expected,
    );
  }
});

test("None and explicit midnight remain distinct after UTC conversion", () => {
  const task = {
    id: "task",
    title: "Daily",
    status: "next" as const,
    timezone: "Asia/Shanghai",
  };
  const dateOnly = {
    ...task,
    time: null,
    dueDate: taskDueDate("2026-09-24", null, task.timezone),
  };
  const timed = {
    ...task,
    time: "00:00",
    dueDate: taskDueDate("2026-09-24", "00:00", task.timezone),
  };
  assert.equal(
    getTaskReminderTriggerAt(dateOnly.dueDate, dateOnly).getTime(),
    timed.dueDate.getTime(),
  );
  assert.equal(
    buildTaskReminderRequests({ task: dateOnly, futureOnly: false }).length,
    0,
  );
  assert.equal(
    buildTaskReminderRequests({ task: timed, futureOnly: false }).length,
    1,
  );
  assert.equal(formatTaskSchedule(dateOnly), "2026-09-24");
  assert.equal(formatTaskSchedule(timed), "2026-09-24 · 00:00");
});

test("overdue date-only daily schedules skip occurrences whose start has passed", () => {
  const schedule = { time: null, timezone: "Asia/Shanghai" };
  const due = taskDueDate("2026-09-21", null, schedule.timezone);
  const now = new Date("2026-09-23T03:00:00Z");
  const next = nextRecurrenceOccurrenceAfter(daily, due, now, schedule)!;
  assert.equal(next.toISOString(), "2026-09-24T15:59:59.999Z");
  assert.ok(getTaskReminderTriggerAt(next, schedule) > now);
});

test("hourly recurrence uses elapsed time and updates its displayed local clock", () => {
  const schedule = {
    time: "01:30",
    timezone: "America/New_York",
    recurrence: {
      rule: "interval",
      intervalMinutes: 60,
      strategy: "fluid",
    } as const,
  };
  const due = taskDueDate("2026-03-08", schedule.time, schedule.timezone);
  const next = nextDueFromRecurrence(schedule.recurrence, due, due, schedule)!;
  assert.equal(next.getTime() - due.getTime(), 3_600_000);
  assert.deepEqual(recurringSchedulePatch(schedule, next), {
    dueDate: next,
    time: "03:30",
    timezone: schedule.timezone,
  });
});

test("legacy schedules retain their existing trigger and stay without timezone on roll", () => {
  const due = new Date("2026-09-23T15:59:59.999Z");
  assert.equal(
    getTaskReminderTriggerAt(due, { timezone: null }).toISOString(),
    "2026-09-22T16:00:00.000Z",
  );
  assert.equal(
    recurringSchedulePatch({ timezone: null, recurrence: daily }, due).timezone,
    null,
  );
  const timed = new Date("2026-09-23T15:00:00Z");
  assert.equal(getTaskReminderTriggerAt(timed).getTime(), timed.getTime());
});

test("editing a task in a different device zone round trips its date and explicit time", () => {
  const schedule = {
    time: "09:15",
    timezone: "Pacific/Auckland",
    dueDate: taskDueDate("2026-09-28", "09:15", "Pacific/Auckland"),
  };
  assert.deepEqual(
    taskScheduleFromPicker(
      taskSchedulePickerDate(schedule),
      schedule.timezone,
      schedule.time,
    ),
    schedule,
  );
  assert.equal(TaskTimeSchema.safeParse("24:00").success, false);
  assert.equal(TaskTimezoneSchema.safeParse("invalid/place").success, false);
});

test("date-only calendar grouping uses the selected day on any device", () => {
  const timezone = "America/New_York";
  const schedule = {
    timezone,
    time: null,
    dueDate: taskDueDate("2026-09-24", null, timezone),
  };
  const date = taskCalendarDate(schedule)!;
  assert.equal(date.getDate(), 24);
  assert.equal(date.getMonth(), 8);
});

test("moving a scheduled task to another day uses the device clock and timezone", () => {
  const schedule = {
    timezone: "Pacific/Auckland",
    time: "09:15",
    dueDate: taskDueDate("2026-09-24", "09:15", "Pacific/Auckland"),
  };
  const timezone = deviceTimezone();
  const time = timeInTimezone(schedule.dueDate, timezone);
  assert.deepEqual(moveTaskToDate(schedule, new Date(2026, 8, 25)), {
    dueDate: taskDueDate("2026-09-25", time, timezone),
    time,
    timezone,
  });
});

test("device schedule conversion preserves timed instants and date-only calendar days", () => {
  const timezone = deviceTimezone();
  const dueDate = taskDueDate("2026-09-24", "09:15", "Pacific/Auckland");
  assert.deepEqual(
    taskScheduleForDevice({
      dueDate,
      time: "09:15",
      timezone: "Pacific/Auckland",
    }),
    {
      dueDate,
      time: timeInTimezone(dueDate, timezone),
      timezone,
    },
  );
  assert.deepEqual(
    taskScheduleForDevice({
      dueDate: taskDueDate("2026-09-24", null, "Pacific/Auckland"),
      time: null,
      timezone: "Pacific/Auckland",
    }),
    {
      dueDate: taskDueDate("2026-09-24", null, timezone),
      time: null,
      timezone,
    },
  );
});

test("device schedule conversion retains explicit midnight and legacy instants", () => {
  const timezone = deviceTimezone();
  const dueDate = taskDueDate("2026-09-24", "00:00", timezone);
  assert.deepEqual(
    taskScheduleForDevice({ dueDate, time: "00:00", timezone }),
    {
      dueDate,
      time: "00:00",
      timezone,
    },
  );
  assert.deepEqual(
    taskScheduleForDevice({ dueDate, time: null, timezone: null }),
    {
      dueDate,
      time: "00:00",
      timezone,
    },
  );
});
