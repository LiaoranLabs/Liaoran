import {
  buildInsertStatement,
  isAwaitingReviewTask,
  type LocalFirstSyncRuntime,
  type Task,
} from "@liaoran/shared";
import { QueryClient } from "@tanstack/react-query";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/api/client", () => ({
  api: {
    get: vi.fn().mockResolvedValue([]),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock("@/lib/local-first", async () => {
  const shared = await import("@liaoran/shared");
  const { createNodeSqliteTestAdapter } = await import(
    "@liaoran/shared/local-db/node-sqlite-test-adapter"
  );
  const db = shared.createLocalDb({
    adapter: createNodeSqliteTestAdapter(),
  });
  const refetches = new Set<() => void | Promise<void>>();
  const sync = {
    status: shared.createSyncStatusStore(),
    async pull() {},
    async enqueueStatements(statements) {
      await db.execute(statements);
      for (const refetch of refetches) await refetch();
    },
    requestDrain() {},
    async drain() {},
    reconcile() {},
    notifyWsConnected() {},
    async start() {},
    async clear() {
      await db.clear();
    },
    subscribeRefetch(refetch) {
      refetches.add(refetch);
      return () => refetches.delete(refetch);
    },
  } satisfies LocalFirstSyncRuntime;
  return {
    localFirstClient: shared.createLocalFirstClient({ db, sync }),
  };
});

import { localFirstClient } from "@/lib/local-first";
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

function taskToSqlRow(row: Task): Record<string, unknown> {
  const { labels, ...rest } = row;
  return rest;
}

async function clearLocalTasks() {
  await localFirstClient.db.clear().catch(() => undefined);
}

async function writeLocalTask(row: Task) {
  await localFirstClient.db
    .execute([buildInsertStatement("tasks", taskToSqlRow(row))])
    .catch(() => undefined);
}

describe("applyAckClarifyReviewResult", () => {
  afterAll(async () => {
    await localFirstClient.db.close();
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    await clearLocalTasks();
    useTaskOverridesStore.setState({ overrides: new Map() });
  });

  it("writes the returned reviewed task into the shared local DB without refetching derived queries", async () => {
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await writeLocalTask(task());

    await applyAckClarifyReviewResult(
      {
        ok: true,
        task: task({
          clarifyReviewedAt: "2026-05-04T10:00:01.000Z" as unknown as Date,
          updatedAt: "2026-05-04T10:00:01.000Z" as unknown as Date,
        }),
      },
      queryClient,
    );

    const updated = localFirstClient.db
      .listTasks()
      .find((row) => row.id === "t1");
    expect(updated?.clarifyReviewedAt).toBeInstanceOf(Date);
    expect(isAwaitingReviewTask(updated!)).toBe(false);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("pulls local sync data when the response has no task payload", async () => {
    const queryClient = new QueryClient();
    const pull = vi
      .spyOn(localFirstClient.sync, "pull")
      .mockResolvedValue(undefined);
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    await applyAckClarifyReviewResult({ ok: true }, queryClient);

    expect(pull).toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["tasks-query"] });
  });

  it("stamps a review override so to-review lists clear before live query catches up", async () => {
    const queryClient = new QueryClient();
    const stale = task();

    await applyAckClarifyReviewResult(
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
