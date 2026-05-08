import type { Task } from "@liaoran/shared";
import { describe, expect, it } from "vitest";
import { deriveTaskFilterChipOptions } from "./task-filter-chip-rows";

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    title: "Task",
    status: "next",
    priority: null,
    projectId: "project-1",
    contexts: null,
    labels: [],
    dueDate: null,
    assigneeId: null,
    blockerReason: null,
    blocks: null,
    blockedBy: null,
    energy: null,
    clarifyLastRunId: null,
    clarifyLastTouchedAt: null,
    clarifyReviewedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as Task;
}

describe("deriveTaskFilterChipOptions", () => {
  it("derives label and context chips from project tasks", () => {
    const result = deriveTaskFilterChipOptions([
      makeTask({
        id: "a",
        labels: [{ name: "BBB", color: "#22c55e" } as any],
        contexts: JSON.stringify(["@computer"]),
      }),
      makeTask({
        id: "b",
        labels: [{ name: "BBB", color: "#22c55e" } as any],
        contexts: JSON.stringify(["computer", "@anywhere"]),
      }),
    ]);

    expect(result.labels).toEqual([
      { name: "BBB", color: "#22c55e", taskCount: 2 },
    ]);
    expect(result.contextLabels).toEqual([
      { name: "@anywhere", color: "blue", taskCount: 1 },
      { name: "@computer", color: "blue", taskCount: 2 },
    ]);
  });

  it("keeps done-only labels visible with zero open-task count", () => {
    const result = deriveTaskFilterChipOptions([
      makeTask({
        id: "done",
        status: "done",
        labels: [{ name: "Done label", color: null } as any],
        contexts: JSON.stringify(["@archive"]),
      }),
    ]);

    expect(result.labels).toEqual([
      { name: "Done label", color: null, taskCount: 0 },
    ]);
    expect(result.contextLabels).toEqual([
      { name: "@archive", color: "blue", taskCount: 0 },
    ]);
  });
});
