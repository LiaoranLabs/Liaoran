import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Task } from "./schemas/index.ts";
import {
  DEFAULT_OPEN_TASK_STATUSES,
  DEFAULT_MOBILE_TASK_FILTERS,
  applyTaskFilterState,
  groupOverdueVsToday,
  matchesAllTaskFilters,
  matchesTaskContexts,
  overdueDropDueDate,
  rescheduleDateForTodayBucket,
  type MobileTaskFilterState,
} from "./task-filters.ts";

function task(overrides: Partial<Task> = {}): Task {
  const now = new Date("2026-05-01T00:00:00.000Z");
  return {
    id: "t1",
    title: "Task",
    status: "next",
    kind: "user",
    description: null,
    priority: null,
    energyLevel: null,
    isFocusedToday: false,
    dueDate: null,
    startDate: null,
    reviewAt: null,
    completedAt: null,
    recurrence: null,
    attachments: null,
    checklist: null,
    projectId: null,
    sectionId: null,
    parentTaskId: null,
    assigneeId: null,
    agentLastRunId: null,
    agentLastTouchedAt: null,
    agentReviewedAt: null,
    blockerReason: null,
    blockedBy: null,
    blocks: null,
    orderNums: null,
    createdAt: now,
    updatedAt: now,
    labels: [],
    ...overrides,
  } as Task;
}

function contextLabel(name: string): NonNullable<Task["labels"]>[number] {
  const now = new Date("2026-05-01T00:00:00.000Z");
  return {
    name,
    kind: "context",
    color: null,
    createdAt: now,
    updatedAt: now,
  };
}

function awaitingReview(overrides: Partial<Task> = {}): Task {
  return task({
    agentLastRunId: "run-1",
    agentLastTouchedAt: new Date("2026-05-04T10:00:00.000Z"),
    agentReviewedAt: null,
    ...overrides,
  });
}

function filters(overrides: Partial<MobileTaskFilterState>): MobileTaskFilterState {
  return {
    ...DEFAULT_MOBILE_TASK_FILTERS,
    ...overrides,
  };
}

describe("matchesAllTaskFilters", () => {
  it("keeps awaiting-review tasks when status filters exclude their status", () => {
    assert.equal(
      matchesAllTaskFilters(
        awaitingReview({ status: "done" }),
        filters({ statuses: ["next"] }),
      ),
      true,
    );
    assert.equal(
      matchesAllTaskFilters(
        task({ status: "done" }),
        filters({ statuses: ["next"] }),
      ),
      false,
    );
  });

  it("still applies non-status filters to awaiting-review tasks", () => {
    assert.equal(
      matchesAllTaskFilters(
        awaitingReview({ projectId: "p1", status: "done" }),
        filters({ projectIds: ["p1"], statuses: ["next"] }),
      ),
      true,
    );
    assert.equal(
      matchesAllTaskFilters(
        awaitingReview({ projectId: "p2", status: "done" }),
        filters({ projectIds: ["p1"], statuses: ["next"] }),
      ),
      false,
    );
  });

  it("matches contexts from context labels", () => {
    assert.equal(
      matchesTaskContexts(
        task({ labels: [contextLabel("@home")] }),
        ["home"],
      ),
      true,
    );
    assert.equal(
      matchesTaskContexts(
        task({ labels: [contextLabel("@office")] }),
        ["home"],
      ),
      false,
    );
  });
});

describe("Today filtering", () => {
  const now = new Date(2026, 4, 3, 12);
  const dueYesterday = new Date(2026, 4, 2, 10);
  const dueToday = new Date(2026, 4, 3, 10);

  it("lets done tasks due today show without treating done overdue as overdue", () => {
    const tasks = [
      task({ id: "open", status: "next", dueDate: dueToday }),
      task({ id: "done", status: "done", dueDate: dueToday }),
      task({ id: "doneOverdue", status: "done", dueDate: dueYesterday }),
    ];

    const defaultFiltered = applyTaskFilterState(
      tasks,
      { dueDateBefore: "endOfToday" },
      { ...DEFAULT_MOBILE_TASK_FILTERS, statuses: DEFAULT_OPEN_TASK_STATUSES },
      now,
    );
    assert.deepEqual(defaultFiltered.map((row) => row.id), ["open"]);

    const doneFiltered = applyTaskFilterState(
      tasks,
      { dueDateBefore: "endOfToday" },
      { ...DEFAULT_MOBILE_TASK_FILTERS, statuses: ["done"] },
      now,
    );
    assert.deepEqual(doneFiltered.map((row) => row.id), [
      "done",
      "doneOverdue",
    ]);

    const { overdue, today } = groupOverdueVsToday(doneFiltered, now);
    assert.deepEqual(overdue.map((row) => row.id), []);
    assert.deepEqual(today.map((row) => row.id), ["done"]);
  });
});

describe("rescheduleDateForTodayBucket", () => {
  it("re-dates so each bucket's drop reclassifies there, at noon", () => {
    const now = new Date(2026, 4, 1, 15, 30); // May 1, 15:30 local
    const dueOverdue = rescheduleDateForTodayBucket("overdue", now);
    const dueToday = rescheduleDateForTodayBucket("today", now);

    // Noon of the right day — never a boundary that can roll to an adjacent UTC day.
    assert.equal(dueToday.getHours(), 12);
    assert.equal(dueOverdue.getHours(), 12);
    assert.equal(dueToday.getDate(), 1);
    assert.equal(dueOverdue.getDate(), 30); // April 30

    const { overdue, today } = groupOverdueVsToday(
      [
        task({ id: "o", dueDate: dueOverdue }),
        task({ id: "t", dueDate: dueToday }),
      ],
      now,
    );
    assert.deepEqual(overdue.map((r) => r.id), ["o"]);
    assert.deepEqual(today.map((r) => r.id), ["t"]);
  });
});

describe("overdueDropDueDate", () => {
  const now = new Date(2026, 4, 10, 9, 0); // May 10
  const overdue = (id: string, day: number) =>
    task({ id, dueDate: new Date(2026, 4, day, 12, 0) });

  it("lands between the dropped neighbours' due times", () => {
    const ordered = [overdue("a", 3), overdue("m", 99), overdue("b", 7)];
    const due = overdueDropDueDate(ordered, "m", now);
    assert.equal(
      due.getTime(),
      (ordered[0].dueDate!.getTime() + ordered[2].dueDate!.getTime()) / 2,
    );
    assert.ok(due < new Date(2026, 4, 10));
  });

  it("stays before today with no next neighbour or no neighbours", () => {
    assert.ok(overdueDropDueDate([overdue("a", 3), overdue("m", 99)], "m", now) < new Date(2026, 4, 10));
    assert.ok(overdueDropDueDate([overdue("m", 99)], "m", now) < new Date(2026, 4, 10));
  });
});
