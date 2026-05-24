import type { Task } from "@liaoran/shared";
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/api/client", () => ({
  api: {
    // Default to [] so the module-level tasksCollection singleton's
    // eager startSyncImmediate() fetch (which fires at import time)
    // doesn't trip TanStack Query's "data cannot be undefined" guard.
    // Per-test mockResolvedValue calls override this default.
    get: vi.fn().mockResolvedValue([]),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

import { api } from "@/api/client";
import { createTasksCollection } from "./tasks";

function task(over: Partial<Task> = {}): Task {
  const now = new Date();
  return {
    id: "t1",
    title: "x",
    status: "inbox",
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
    ...over,
  } as Task;
}

describe("tasksCollection", () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
  });

  it("loads all user-visible tasks via GET /tasks on first read", async () => {
    const mockTasks = [task({ id: "a" }), task({ id: "b", status: "next" })];
    vi.mocked(api.get).mockResolvedValue(mockTasks);

    const qc = new QueryClient();
    const collection = createTasksCollection(qc);
    await collection.utils.refetch();

    expect(api.get).toHaveBeenCalledWith(
      expect.stringContaining("/tasks"),
    );
    const url = vi.mocked(api.get).mock.calls[0][0] as string;
    expect(url).toContain("kind=all");
    expect(url).toContain("includeArchived=true");

    expect(collection.toArray).toHaveLength(2);
    expect(collection.toArray.map((t) => t.id).sort()).toEqual(["a", "b"]);
  });

  it("uses task.id as the collection key", async () => {
    vi.mocked(api.get).mockResolvedValue([task({ id: "abc" })]);
    const qc = new QueryClient();
    const collection = createTasksCollection(qc);
    await collection.utils.refetch();

    expect(collection.get("abc")).toEqual(expect.objectContaining({ id: "abc" }));
  });
});

describe("tasksCollection onInsert handler", () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.post).mockReset();
  });

  it("calls api.post('/tasks', body) when insert() is called", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    vi.mocked(api.post).mockImplementation(async (_url, body) =>
      task({ ...(body as Partial<Task>), id: (body as { id: string }).id }),
    );

    const qc = new QueryClient();
    const collection = createTasksCollection(qc);
    await collection.utils.refetch();

    const tx = collection.insert({
      id: "new-1",
      title: "Buy milk",
      status: "inbox",
      kind: "user",
    } as Task);
    await tx.isPersisted.promise;

    expect(api.post).toHaveBeenCalledWith(
      "/tasks",
      expect.objectContaining({ id: "new-1", title: "Buy milk" }),
    );
  });
});

describe("tasksCollection onUpdate handler", () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.patch).mockReset();
  });

  it("calls api.patch('/tasks/:id', changes) when update() is called", async () => {
    const initial = task({ id: "t1", title: "old" });
    vi.mocked(api.get).mockResolvedValue([initial]);
    vi.mocked(api.patch).mockImplementation(async (_url, body) => ({
      ...initial,
      ...(body as Partial<Task>),
    }));

    const qc = new QueryClient();
    const collection = createTasksCollection(qc);
    await collection.utils.refetch();

    const tx = collection.update("t1", (draft) => {
      draft.title = "new";
    });
    await tx.isPersisted.promise;

    expect(api.patch).toHaveBeenCalledWith(
      "/tasks/t1",
      expect.objectContaining({ title: "new" }),
    );
  });
});

describe("tasksCollection onDelete handler", () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.delete).mockReset();
  });

  it("calls api.delete('/tasks/:id') when delete() is called", async () => {
    const initial = task({ id: "t1" });
    vi.mocked(api.get).mockResolvedValue([initial]);
    vi.mocked(api.delete).mockResolvedValue({ ok: true, action: "deleted" });

    const qc = new QueryClient();
    const collection = createTasksCollection(qc);
    await collection.utils.refetch();

    const tx = collection.delete("t1");
    await tx.isPersisted.promise;

    expect(api.delete).toHaveBeenCalledWith("/tasks/t1");
  });
});
