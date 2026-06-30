import type { Task } from "@liaoran/shared";
import { describe, expect, it } from "vitest";
import { filterTaskQueryTasks } from "./task-query";

function makeTask(overrides: Partial<Task> = {}): Task {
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
  return makeTask({
    clarifyLastRunId: "run-1",
    clarifyLastTouchedAt: new Date("2026-05-04T10:00:00.000Z"),
    clarifyReviewedAt: null,
    ...overrides,
  });
}

describe("filterTaskQueryTasks", () => {
  it("keeps awaiting-review tasks when the status filter excludes their status", () => {
    const tasks = [
      awaitingReview({ id: "review-done", status: "done" }),
      makeTask({ id: "done", status: "done" }),
      makeTask({ id: "next", status: "next" }),
    ];

    const filtered = filterTaskQueryTasks(
      tasks,
      { statuses: ["next"] },
      { projects: [], sections: [] },
    );

    expect(filtered.map((task) => task.id)).toEqual(["review-done", "next"]);
  });

  it("applies the to-review built-in filter across task statuses", () => {
    const tasks = [
      awaitingReview({ id: "review-archived", status: "archived" }),
      awaitingReview({ id: "review-next", status: "next" }),
      makeTask({ id: "plain-next", status: "next" }),
    ];

    const filtered = filterTaskQueryTasks(
      tasks,
      { builtInFilterKey: "to-review", statuses: ["next"] },
      { projects: [], sections: [] },
    );

    expect(filtered.map((task) => task.id)).toEqual([
      "review-archived",
      "review-next",
    ]);
  });

  it("still applies non-status filters to awaiting-review tasks", () => {
    const tasks = [
      awaitingReview({ id: "review-p1", projectId: "p1", status: "done" }),
      awaitingReview({ id: "review-p2", projectId: "p2", status: "done" }),
      makeTask({ id: "next-p1", projectId: "p1", status: "next" }),
    ];

    const filtered = filterTaskQueryTasks(
      tasks,
      { projectIds: ["p1"], statuses: ["next"] },
      { projects: [], sections: [] },
    );

    expect(filtered.map((task) => task.id)).toEqual(["review-p1", "next-p1"]);
  });
});
