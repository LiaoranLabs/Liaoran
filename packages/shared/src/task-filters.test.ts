import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Task } from "./schemas/index.ts";
import {
  DEFAULT_OPEN_TASK_STATUSES,
  DEFAULT_MOBILE_TASK_FILTERS,
  applyTaskFilters,
  groupOverdueVsToday,
  matchesAllTaskFilters,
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
    contexts: null,
    recurrence: null,
    attachments: null,
    checklist: null,
    projectId: null,
    sectionId: null,
    parentTaskId: null,
    assigneeId: null,
    clarifyLastRunId: null,
    clarifyLastTouchedAt: null,
    clarifyReviewedAt: null,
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

function awaitingReview(overrides: Partial<Task> = {}): Task {
  return task({
    clarifyLastRunId: "run-1",
    clarifyLastTouchedAt: new Date("2026-05-04T10:00:00.000Z"),
    clarifyReviewedAt: null,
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

    const defaultFiltered = applyTaskFilters(
      tasks,
      { dueDateBefore: "endOfToday" },
      { statuses: DEFAULT_OPEN_TASK_STATUSES },
      now,
    );
    assert.deepEqual(defaultFiltered.map((row) => row.id), ["open"]);

    const doneFiltered = applyTaskFilters(
      tasks,
      { dueDateBefore: "endOfToday" },
      { statuses: ["done"] },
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
