import {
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
  const { createNodeSqliteTestAdapter } =
    await import("@liaoran/shared/local-db/node-sqlite-test-adapter");
  const db = shared.createLocalDb({
    adapter: createNodeSqliteTestAdapter(),
  });
  const refetches = new Set<() => void | Promise<void>>();
  const sync = {
    status: shared.createSyncStatusStore(),
    async pull() {},
    async enqueueChanges() {
      throw new Error("enqueueChanges is not used by these tests");
    },
    requestDrain() {},
    async drain() {},
    reconcile() {},
    notifyWsConnected() {},
    async start() {},
    stop() {},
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
import {
  DEFAULT_TASK_FILTER_STATE,
  applyTaskFilterState,
} from "@/lib/task-filters";
import {
  mergeTaskOverrides,
  useTaskOverridesStore,
} from "@/stores/task-overrides";
import { applyAckAgentReviewResult } from "./use-agent-review";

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
    recurrence: null,
    attachments: null,
    checklist: null,
    projectId: null,
    sectionId: null,
    parentTaskId: null,
    assigneeId: null,
    agentLastRunId: "run-1",
    agentLastTouchedAt: new Date("2026-05-04T10:00:00.000Z"),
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

async function clearLocalTasks() {
  await localFirstClient.db.clear().catch(() => undefined);
}

describe("applyAckAgentReviewResult", () => {
  afterAll(async () => {
    await localFirstClient.db.close();
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    await clearLocalTasks();
    useTaskOverridesStore.setState({ overrides: new Map() });
  });

  it("pulls canonical state and applies an immediate review override", async () => {
    const queryClient = new QueryClient();
    const pull = vi
      .spyOn(localFirstClient.sync, "pull")
      .mockResolvedValue(undefined);
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    await applyAckAgentReviewResult(
      {
        ok: true,
        task: task({
          agentReviewedAt: "2026-05-04T10:00:01.000Z" as unknown as Date,
          updatedAt: "2026-05-04T10:00:01.000Z" as unknown as Date,
        }),
      },
      queryClient,
    );

    const override = useTaskOverridesStore.getState().overrides.get("t1");
    expect(override?.patch.agentReviewedAt).toBeInstanceOf(Date);
    expect(pull).toHaveBeenCalledOnce();
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("pulls local sync data when the response has no task payload", async () => {
    const queryClient = new QueryClient();
    const pull = vi
      .spyOn(localFirstClient.sync, "pull")
      .mockResolvedValue(undefined);
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    await applyAckAgentReviewResult({ ok: true }, queryClient);

    expect(pull).toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["tasks-query"] });
  });

  it("stamps a review override so to-review lists clear before live query catches up", async () => {
    const queryClient = new QueryClient();
    const stale = task();

    await applyAckAgentReviewResult(
      {
        ok: true,
        task: task({
          agentReviewedAt: "2026-05-04T10:00:01.000Z" as unknown as Date,
          updatedAt: "2026-05-04T10:00:01.000Z" as unknown as Date,
        }),
      },
      queryClient,
    );

    const effective = mergeTaskOverrides(
      [stale],
      useTaskOverridesStore.getState().overrides,
    );
    const toReview = applyTaskFilterState(
      effective,
      { builtInFilterKey: "to-review" },
      DEFAULT_TASK_FILTER_STATE,
      new Date("2026-05-04T10:00:02.000Z"),
    );

    expect(toReview).toEqual([]);

    const laterReview = mergeTaskOverrides(
      [
        task({
          agentLastRunId: "run-2",
          agentLastTouchedAt: new Date("2026-05-04T11:00:00.000Z"),
          agentReviewedAt: null,
        }),
      ],
      useTaskOverridesStore.getState().overrides,
    );
    expect(
      applyTaskFilterState(
        laterReview,
        { builtInFilterKey: "to-review" },
        DEFAULT_TASK_FILTER_STATE,
        new Date("2026-05-04T11:00:02.000Z"),
      ).map((row) => row.id),
    ).toEqual(["t1"]);
  });
});
