import { describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/with-auth", () => ({
  withAuthedUserDb: async (
    _c: unknown,
    fn: (user: { id: string }, db: unknown) => Promise<Response>,
  ) => fn({ id: "user-1" }, {}),
}));

vi.mock("../src/lib/broadcast", () => ({
  broadcastToUser: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../src/lib/task-reminder-sync", () => ({
  deleteTaskReminder: vi.fn().mockResolvedValue(undefined),
  reconcileTaskReminder: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../src/services/clarify", () => ({
  ackClarifyReview: vi.fn(),
  listClarifyHistoryForTask: vi.fn(),
}));

vi.mock("../src/services/task", () => ({
  getTask: vi.fn(),
}));

import { broadcastToUser } from "../src/lib/broadcast";
import { tasksRouter } from "../src/routes/tasks";
import * as clarifyService from "../src/services/clarify";
import * as taskService from "../src/services/task";

const staleTask = {
  id: "task-1",
  title: "Needs review",
  status: "next",
  kind: "user",
  clarifyLastRunId: "run-1",
  clarifyLastTouchedAt: "2026-06-01T10:00:00.000Z",
  clarifyReviewedAt: null,
  createdAt: "2026-06-01T09:00:00.000Z",
  updatedAt: "2026-06-01T09:00:00.000Z",
};

describe("POST /:taskId/ack-review", () => {
  it("returns the row updated by ack even if a follow-up task read is stale", async () => {
    const reviewedAt = "2026-06-01T10:00:01.000Z";
    const updatedRow = {
      ...staleTask,
      clarifyReviewedAt: reviewedAt,
    };
    vi.mocked(clarifyService.ackClarifyReview).mockResolvedValue(updatedRow);
    vi.mocked(taskService.getTask).mockResolvedValue(staleTask);
    const executionCtx = { waitUntil: vi.fn() };

    const response = await tasksRouter.request(
      "https://example.test/task-1/ack-review",
      { method: "POST" },
      { UserOpLog: {} } as Env,
      executionCtx as unknown as ExecutionContext,
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      task: {
        id: "task-1",
        clarifyReviewedAt: reviewedAt,
      },
    });
    expect(broadcastToUser).toHaveBeenCalledWith(
      {},
      "user-1",
      expect.objectContaining({
        type: "task.updated",
        task: expect.objectContaining({ clarifyReviewedAt: reviewedAt }),
      }),
    );
  });
});
