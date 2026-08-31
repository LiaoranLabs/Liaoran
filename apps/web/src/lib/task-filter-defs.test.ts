import type { Task } from "@liaoran/shared";
import { describe, expect, it } from "vitest";
import {
  FILTERS,
  FILTERS_BY_KEY,
  isAwaitingReviewTask,
  isKnownFilterKey,
} from "./task-filter-defs";

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "t1",
    title: "Task",
    status: "next",
    priority: null,
    projectId: null,
    labels: [],
    dueDate: null,
    assigneeId: null,
    blockerReason: null,
    blocks: null,
    blockedBy: null,
    energy: null,
    agentLastRunId: null,
    agentLastTouchedAt: null,
    agentReviewedAt: null,
    createdAt: new Date("2026-05-01T00:00:00Z"),
    updatedAt: new Date("2026-05-01T00:00:00Z"),
    ...overrides,
  } as Task;
}

describe("built-in task filter definitions", () => {
  it("exports a lookup entry for each filter key", () => {
    expect(Object.keys(FILTERS_BY_KEY).sort()).toEqual(
      FILTERS.map((filter) => filter.key).sort(),
    );
    expect(isKnownFilterKey("high-priority")).toBe(true);
    expect(isKnownFilterKey("unknown")).toBe(false);
  });

  it("matches high-priority only for open urgent or high-priority tasks", () => {
    const highPriority = FILTERS_BY_KEY["high-priority"];
    expect(highPriority.match(makeTask({ priority: "urgent" }))).toBe(true);
    expect(highPriority.match(makeTask({ priority: "high" }))).toBe(true);
    expect(highPriority.match(makeTask({ priority: "medium" }))).toBe(false);
    expect(
      highPriority.match(makeTask({ priority: "high", status: "done" })),
    ).toBe(false);
    expect(
      highPriority.match(makeTask({ priority: "high", status: "archived" })),
    ).toBe(false);
  });

  it("matches state-specific filters exactly", () => {
    expect(
      FILTERS_BY_KEY["in-progress"].match(makeTask({ status: "in_progress" })),
    ).toBe(true);
    expect(
      FILTERS_BY_KEY["in-progress"].match(makeTask({ status: "next" })),
    ).toBe(false);
    expect(FILTERS_BY_KEY.blocked.match(makeTask({ status: "blocked" }))).toBe(
      true,
    );
    expect(FILTERS_BY_KEY.blocked.match(makeTask({ status: "waiting" }))).toBe(
      false,
    );
  });

  it("matches no-date only for open tasks without a due date", () => {
    const noDate = FILTERS_BY_KEY["no-date"];
    expect(noDate.match(makeTask({ dueDate: null }))).toBe(true);
    expect(
      noDate.match(makeTask({ dueDate: new Date("2026-05-10T00:00:00Z") })),
    ).toBe(false);
    expect(noDate.match(makeTask({ status: "done", dueDate: null }))).toBe(
      false,
    );
    expect(noDate.match(makeTask({ status: "archived", dueDate: null }))).toBe(
      false,
    );
  });

  it("matches to-review only when a Liaoran change is still unreviewed", () => {
    expect(isAwaitingReviewTask(makeTask({ agentLastRunId: null }))).toBe(
      false,
    );
    expect(
      isAwaitingReviewTask(
        makeTask({ agentLastRunId: "run-1", agentReviewedAt: null }),
      ),
    ).toBe(true);
    expect(
      isAwaitingReviewTask(
        makeTask({
          agentLastRunId: "run-1",
          agentLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
          agentReviewedAt: new Date("2026-05-04T09:00:00Z"),
        }),
      ),
    ).toBe(true);
    expect(
      isAwaitingReviewTask(
        makeTask({
          agentLastRunId: "run-1",
          agentLastTouchedAt: new Date("2026-05-04T08:00:00Z"),
          agentReviewedAt: new Date("2026-05-04T09:00:00Z"),
        }),
      ),
    ).toBe(false);
    expect(
      isAwaitingReviewTask(
        makeTask({
          agentLastRunId: "run-1",
          agentLastTouchedAt: null,
          agentReviewedAt: new Date("2026-05-04T09:00:00Z"),
        }),
      ),
    ).toBe(false);
  });
});
