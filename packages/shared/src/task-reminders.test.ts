import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildTaskReminderRequests } from "./task-reminders.ts";

const now = new Date("2035-06-01T00:00:00.000Z");
const dueDate = new Date("2035-06-02T09:00:00.000Z");

function reminderTask({
  status,
  assigneeId = null,
}: {
  status: "blocked" | "someday";
  assigneeId?: string | null;
}) {
  return {
    id: `task-${status}-${assigneeId ?? "unassigned"}`,
    title: "Follow up",
    status,
    dueDate,
    assigneeId,
  } as const;
}

describe("buildTaskReminderRequests automation pause semantics", () => {
  it("does not schedule blocked or someday automation tasks", () => {
    for (const status of ["blocked", "someday"] as const) {
      assert.deepEqual(
        buildTaskReminderRequests({
          task: reminderTask({ status, assigneeId: "liaoran-agent" }),
          now,
          isAutomation: true,
        }),
        [],
      );
    }
  });

  it("keeps a trigger through the delivery grace boundary", () => {
    const triggerAtGrace = new Date(now.getTime() - 60 * 60 * 1000);
    const task = {
      id: "task-at-grace",
      title: "Run at the grace boundary",
      status: "next" as const,
      dueDate: triggerAtGrace,
      assigneeId: "liaoran-agent",
    };

    assert.deepEqual(buildTaskReminderRequests({ task, now }), [
      {
        taskId: task.id,
        title: task.title,
        source: "dueDate",
        triggerAt: triggerAtGrace,
      },
    ]);
    assert.deepEqual(
      buildTaskReminderRequests({
        task: {
          ...task,
          dueDate: new Date(triggerAtGrace.getTime() - 1),
        },
        now,
      }),
      [],
    );
  });

  it("keeps reminders for unassigned blocked or someday tasks by default", () => {
    for (const status of ["blocked", "someday"] as const) {
      const task = reminderTask({ status });

      assert.deepEqual(buildTaskReminderRequests({ task, now }), [
        {
          taskId: task.id,
          title: task.title,
          source: "dueDate",
          triggerAt: dueDate,
        },
      ]);
    }
  });

  it("keeps reminders for human-assigned blocked or someday tasks", () => {
    for (const status of ["blocked", "someday"] as const) {
      const task = reminderTask({ status, assigneeId: "human-user" });

      assert.deepEqual(
        buildTaskReminderRequests({ task, now, isAutomation: false }),
        [
          {
            taskId: task.id,
            title: task.title,
            source: "dueDate",
            triggerAt: dueDate,
          },
        ],
      );
    }
  });
});
