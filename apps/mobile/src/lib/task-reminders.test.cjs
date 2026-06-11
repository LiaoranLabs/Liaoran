const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function loadTaskReminders() {
  const source = readFileSync(
    resolve(mobileRoot, "../../packages/shared/src/task-reminders.ts"),
    "utf8",
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  vm.runInNewContext(
    outputText,
    { module: mod, exports: mod.exports, Date },
    { filename: "task-reminders.ts" },
  );
  return mod.exports;
}

function task(overrides) {
  return {
    id: "task-1",
    title: "Pay rent",
    status: "next",
    dueDate: new Date("2026-06-01T09:30:00.000Z"),
    ...overrides,
  };
}

function normalize(value) {
  return JSON.parse(JSON.stringify(value));
}

function withTimezone(tz, fn) {
  const previous = process.env.TZ;
  process.env.TZ = tz;
  try {
    return fn();
  } finally {
    if (previous === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = previous;
    }
  }
}

test("plans a reminder for an open task with a future explicit due time", () => {
  const { buildTaskReminderPlan } = loadTaskReminders();

  const plan = buildTaskReminderPlan({
    tasks: [task()],
    scheduled: [],
    now: new Date("2026-06-01T08:00:00.000Z"),
  });

  assert.deepEqual(normalize(plan.cancelIds), []);
  assert.equal(plan.schedule.length, 1);
  assert.equal(plan.schedule[0].taskId, "task-1");
  assert.equal(plan.schedule[0].triggerAt.toISOString(), "2026-06-01T09:30:00.000Z");
  assert.equal(plan.schedule[0].title, "Pay rent");
});

test("does not schedule date-only due dates", () => {
  withTimezone("Asia/Shanghai", () => {
    const { buildTaskReminderPlan } = loadTaskReminders();

    const plan = buildTaskReminderPlan({
      tasks: [
        task({
          dueDate: new Date("2026-06-01T23:59:59.999Z"),
        }),
      ],
      scheduled: [],
      now: new Date("2026-06-01T08:00:00.000Z"),
    });

    assert.deepEqual(normalize(plan), { cancelIds: [], schedule: [] });
  });
});

test("does not schedule parser date-only due dates at midnight", () => {
  withTimezone("Asia/Shanghai", () => {
    const { buildTaskReminderPlan } = loadTaskReminders();

    const plan = buildTaskReminderPlan({
      tasks: [
        task({
          dueDate: new Date("2026-06-02T00:00:00.000Z"),
        }),
      ],
      scheduled: [],
      now: new Date("2026-06-01T08:00:00.000Z"),
    });

    assert.deepEqual(normalize(plan), { cancelIds: [], schedule: [] });
  });
});

test("cancels stale reminders when a task is closed or no longer eligible", () => {
  const { buildTaskReminderPlan } = loadTaskReminders();

  const plan = buildTaskReminderPlan({
    tasks: [task({ status: "done" })],
    scheduled: [
      {
        id: "notification-1",
        taskId: "task-1",
        dueTime: "2026-06-01T09:30:00.000Z",
      },
    ],
    now: new Date("2026-06-01T08:00:00.000Z"),
  });

  assert.deepEqual(normalize(plan), { cancelIds: ["notification-1"], schedule: [] });
});

test("replaces stale reminders when the due time changes", () => {
  const { buildTaskReminderPlan } = loadTaskReminders();

  const plan = buildTaskReminderPlan({
    tasks: [
      task({
        dueDate: new Date("2026-06-01T10:00:00.000Z"),
      }),
    ],
    scheduled: [
      {
        id: "notification-1",
        taskId: "task-1",
        dueTime: "2026-06-01T09:30:00.000Z",
      },
    ],
    now: new Date("2026-06-01T08:00:00.000Z"),
  });

  assert.deepEqual(normalize(plan.cancelIds), ["notification-1"]);
  assert.equal(plan.schedule.length, 1);
  assert.equal(plan.schedule[0].triggerAt.toISOString(), "2026-06-01T10:00:00.000Z");
});

test("defaults to dueDate only and ignores reviewAt unless requested", () => {
  const { buildTaskReminderPlan } = loadTaskReminders();

  const plan = buildTaskReminderPlan({
    tasks: [
      task({
        dueDate: null,
        reviewAt: new Date("2026-06-01T11:00:00.000Z"),
      }),
    ],
    scheduled: [],
    now: new Date("2026-06-01T08:00:00.000Z"),
  });

  assert.deepEqual(normalize(plan), { cancelIds: [], schedule: [] });
});

test("can plan reviewAt reminders when the caller opts in", () => {
  const { buildTaskReminderPlan } = loadTaskReminders();

  const plan = buildTaskReminderPlan({
    tasks: [
      task({
        dueDate: null,
        reviewAt: new Date("2026-06-01T11:00:00.000Z"),
      }),
    ],
    scheduled: [],
    sources: ["reviewAt"],
    now: new Date("2026-06-01T08:00:00.000Z"),
  });

  assert.equal(plan.schedule.length, 1);
  assert.equal(plan.schedule[0].taskId, "task-1");
  assert.equal(plan.schedule[0].source, "reviewAt");
  assert.equal(plan.schedule[0].triggerAt.toISOString(), "2026-06-01T11:00:00.000Z");
});

test("uses source-aware keys when dueDate and reviewAt both exist", () => {
  const { buildTaskReminderPlan } = loadTaskReminders();

  const plan = buildTaskReminderPlan({
    tasks: [
      task({
        dueDate: new Date("2026-06-01T09:30:00.000Z"),
        reviewAt: new Date("2026-06-01T11:00:00.000Z"),
      }),
    ],
    scheduled: [
      {
        id: "notification-1",
        taskId: "task-1",
        source: "dueDate",
        dueTime: "2026-06-01T09:30:00.000Z",
        title: "Pay rent",
      },
    ],
    sources: ["dueDate", "reviewAt"],
    now: new Date("2026-06-01T08:00:00.000Z"),
  });

  assert.deepEqual(normalize(plan.cancelIds), []);
  assert.equal(plan.schedule.length, 1);
  assert.equal(plan.schedule[0].source, "reviewAt");
});
