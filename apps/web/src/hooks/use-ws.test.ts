import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, beforeEach, vi } from "vitest";
import type { CommentWithAuthor, Task, WsServerMessage } from "@liaoran/shared";

// Mock the API client before importing anything that touches the tasksCollection
// singleton — the module-level startSyncImmediate() fetch fires at import time.
vi.mock("@/api/client", () => ({
  api: {
    get: vi.fn().mockResolvedValue([]),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

import { applyRealtimeCacheUpdate } from "./use-ws";
import { tasksCollection } from "@/collections/tasks";

function task(overrides: Partial<Task>): Task {
  return {
    id: "task-1",
    title: "Inbox item",
    status: "inbox",
    kind: "user",
    description: null,
    priority: null,
    energyLevel: null,
    isFocusedToday: null,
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
    blockerReason: null,
    blockedBy: null,
    blocks: null,
    orderNum: null,
    createdAt: new Date("2026-05-01T00:00:00.000Z"),
    updatedAt: new Date("2026-05-01T00:00:00.000Z"),
    ...overrides,
  };
}

/** Reset the singleton collection between tests. */
function clearCollection() {
  for (const t of tasksCollection.toArray) {
    tasksCollection.utils.writeDelete(t.id);
  }
}

describe("applyRealtimeCacheUpdate", () => {
  beforeEach(() => {
    clearCollection();
  });

  it("upserts the task into the collection on task.updated", () => {
    tasksCollection.utils.writeInsert(task({ id: "task-1", title: "old" }));
    const qc = new QueryClient();
    applyRealtimeCacheUpdate(
      {
        type: "task.updated",
        task: {
          id: "task-1",
          title: "Clarified item",
          status: "next",
          description: "Agent clarified it.",
        },
      } as WsServerMessage,
      qc,
    );

    expect(tasksCollection.get("task-1")).toMatchObject({
      title: "Clarified item",
      status: "next",
      description: "Agent clarified it.",
    });
  });

  it("inserts new comments into the open task comments cache", () => {
    const qc = new QueryClient();
    qc.setQueryData<CommentWithAuthor[]>(["comments", { taskId: "task-1" }], []);

    applyRealtimeCacheUpdate(
      {
        type: "comment.created",
        comment: {
          id: "comment-1",
          taskId: "task-1",
          userId: "agent-1",
          text: "Please clarify the project.",
          createdAt: new Date("2026-05-02T00:00:00.000Z"),
          updatedAt: new Date("2026-05-02T00:00:00.000Z"),
          author: {
            id: "agent-1",
            name: "Liaoran",
            avatarUrl: null,
            isBot: true,
          },
        },
      } as WsServerMessage,
      qc,
    );

    expect(qc.getQueryData<CommentWithAuthor[]>(["comments", { taskId: "task-1" }])).toEqual([
      expect.objectContaining({
        id: "comment-1",
        text: "Please clarify the project.",
        author: expect.objectContaining({ name: "Liaoran", isBot: true }),
      }),
    ]);
  });
});

describe("task.updated write-through (collection)", () => {
  beforeEach(() => {
    clearCollection();
  });

  it("upserts the task into the collection", () => {
    const qc = new QueryClient();
    tasksCollection.utils.writeInsert(task({ id: "t1", title: "old" }));
    applyRealtimeCacheUpdate(
      { type: "task.updated", task: task({ id: "t1", title: "new" }) },
      qc,
    );
    expect(tasksCollection.get("t1")?.title).toBe("new");
  });
});

describe("task.created write-through (collection)", () => {
  beforeEach(() => {
    clearCollection();
  });

  it("inserts the new task into the collection", () => {
    const qc = new QueryClient();
    applyRealtimeCacheUpdate(
      { type: "task.created", task: task({ id: "fresh", status: "inbox" }) },
      qc,
    );
    expect(tasksCollection.get("fresh")).toEqual(
      expect.objectContaining({ id: "fresh", status: "inbox" }),
    );
  });

  it("upserts if the id is already present (de-dups against optimistic insert)", () => {
    const qc = new QueryClient();
    tasksCollection.utils.writeInsert(task({ id: "already-here", title: "optimistic" }));

    applyRealtimeCacheUpdate(
      { type: "task.created", task: task({ id: "already-here", title: "from server" }) },
      qc,
    );

    // writeUpsert: server values win; the row is still present and updated.
    expect(tasksCollection.get("already-here")).toMatchObject({ title: "from server" });
  });
});

describe("task.deleted write-through (collection)", () => {
  beforeEach(() => {
    clearCollection();
  });

  it("removes the task from the collection", () => {
    const qc = new QueryClient();
    tasksCollection.utils.writeInsert(task({ id: "doomed" }));
    applyRealtimeCacheUpdate({ type: "task.deleted", taskId: "doomed" }, qc);
    expect(tasksCollection.get("doomed")).toBeUndefined();
  });
});

describe("comment.deleted write-through", () => {
  it("removes the comment from the matching list", () => {
    const qc = new QueryClient();
    const c1: CommentWithAuthor = {
      id: "c1", taskId: "t1", text: "first", userId: "u1",
      author: null, agentTaskId: null,
      createdAt: new Date(), updatedAt: new Date(),
    } as CommentWithAuthor;
    const c2: CommentWithAuthor = {
      id: "c2", taskId: "t1", text: "second", userId: "u1",
      author: null, agentTaskId: null,
      createdAt: new Date(), updatedAt: new Date(),
    } as CommentWithAuthor;
    qc.setQueryData<CommentWithAuthor[]>(["comments", { taskId: "t1" }], [c1, c2]);

    applyRealtimeCacheUpdate(
      { type: "comment.deleted", taskId: "t1", commentId: "c1" },
      qc,
    );

    const remaining = qc.getQueryData<CommentWithAuthor[]>(["comments", { taskId: "t1" }]);
    expect(remaining?.map((c) => c.id)).toEqual(["c2"]);
  });
});

import { projectsCollection } from "@/collections/projects";

describe("project.updated WS branch", () => {
  beforeEach(() => {
    for (const p of projectsCollection.toArray) {
      projectsCollection.utils.writeDelete(p.id);
    }
  });

  it("refetches the projects collection when the event arrives", async () => {
    const qc = new QueryClient();
    const refetchSpy = vi.spyOn(qc, "refetchQueries");

    applyRealtimeCacheUpdate(
      { type: "project.updated", projectId: "p1" },
      qc,
    );

    expect(refetchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ["projects-collection"] }),
    );
  });
});
