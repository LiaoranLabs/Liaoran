import { isAwaitingReviewTask, type Task } from "@liaoran/shared";
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/api/client", () => ({
  api: {
    get: vi.fn().mockResolvedValue([]),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

import { tasksCollection } from "@/collections/tasks";
import { applyFilters, EMPTY_USER_FILTER_STATE } from "@/lib/task-filters";
import {
  mergeTaskOverrides,
  useTaskOverridesStore,
} from "@/stores/task-overrides";
import { applyAckClarifyReviewResult } from "./use-clarify";

function task(overrides: Partial<Task> = {}): Task {
  const now = new Date("2026-05-01T00:00:00.000Z");
  return {
    id: "t1",
    title: "Review me",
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
    clarifyLastRunId: "run-1",
    clarifyLastTouchedAt: new Date("2026-05-04T10:00:00.000Z"),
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

function clearTasksCollection() {
  for (const row of tasksCollection.toArray) {
    tasksCollection.utils.writeDelete(row.id);
  }
}

describe("applyAckClarifyReviewResult", () => {
  beforeEach(() => {
    clearTasksCollection();
    useTaskOverridesStore.setState({ overrides: new Map() });
  });

  it("writes the returned reviewed task into the local collection without refetching derived queries", () => {
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    tasksCollection.utils.writeInsert(task());

    applyAckClarifyReviewResult(
      {
        ok: true,
        task: task({
          clarifyReviewedAt: "2026-05-04T10:00:01.000Z" as unknown as Date,
          updatedAt: "2026-05-04T10:00:01.000Z" as unknown as Date,
        }),
      },
      queryClient,
    );

    const updated = tasksCollection.get("t1");
    expect(updated?.clarifyReviewedAt).toBeInstanceOf(Date);
    expect(isAwaitingReviewTask(updated!)).toBe(false);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("refetches the task collection when the response has no task payload", () => {
    const queryClient = new QueryClient();
    const refetch = vi.spyOn(queryClient, "refetchQueries");

    applyAckClarifyReviewResult({ ok: true }, queryClient);

    expect(refetch).toHaveBeenCalledWith({ queryKey: ["tasks-collection"] });
  });

  it("stamps a review override so to-review lists clear before live query catches up", () => {
    const queryClient = new QueryClient();
    const stale = task();

    applyAckClarifyReviewResult(
      {
        ok: true,
        task: task({
          clarifyReviewedAt: "2026-05-04T10:00:01.000Z" as unknown as Date,
          updatedAt: "2026-05-04T10:00:01.000Z" as unknown as Date,
        }),
      },
      queryClient,
    );

    const effective = mergeTaskOverrides(
      [stale],
      useTaskOverridesStore.getState().overrides,
    );
    const toReview = applyFilters(
      effective,
      { builtInFilterKey: "to-review" },
      EMPTY_USER_FILTER_STATE,
      new Date("2026-05-04T10:00:02.000Z"),
    );

    expect(toReview).toEqual([]);

    const laterReview = mergeTaskOverrides(
      [
        task({
          clarifyLastRunId: "run-2",
          clarifyLastTouchedAt: new Date("2026-05-04T11:00:00.000Z"),
          clarifyReviewedAt: null,
        }),
      ],
      useTaskOverridesStore.getState().overrides,
    );
    expect(
      applyFilters(
        laterReview,
        { builtInFilterKey: "to-review" },
        EMPTY_USER_FILTER_STATE,
        new Date("2026-05-04T11:00:02.000Z"),
      ).map((row) => row.id),
    ).toEqual(["t1"]);
  });
});
