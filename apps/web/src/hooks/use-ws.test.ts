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

import { applyRealtimeUpdate } from "@liaoran/shared";
import { commentsCollection } from "@/collections/comments";
import { labelsCollection } from "@/collections/labels";
import { projectsCollection } from "@/collections/projects";
import { sectionsCollection } from "@/collections/sections";
import { tasksCollection } from "@/collections/tasks";
import { invalidateByType } from "@/hooks/use-ws";

/** Build the RealtimeContext expected by the shared applyRealtimeUpdate.
 *  Web tests use the real singleton collections; the QueryClient is
 *  per-test so refetch/invalidate spies don't leak. */
function ctx(qc: QueryClient) {
  return {
    queryClient: qc,
    collections: {
      tasks: tasksCollection,
      projects: projectsCollection,
      sections: sectionsCollection,
      labels: labelsCollection,
      comments: commentsCollection,
      loaders: { loadCommentsForTask: async () => {} },
    },
  };
}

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
    orderNums: null,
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

describe("applyRealtimeUpdate", () => {
  beforeEach(() => {
    clearCollection();
  });

  it("upserts the task into the collection on task.updated", () => {
    tasksCollection.utils.writeInsert(task({ id: "task-1", title: "old" }));
    const qc = new QueryClient();
    applyRealtimeUpdate(
      {
        type: "task.updated",
        task: {
          id: "task-1",
          title: "Clarified item",
          status: "next",
          description: "Agent clarified it.",
        },
      } as WsServerMessage,
      ctx(qc),
    );

    expect(tasksCollection.get("task-1")).toMatchObject({
      title: "Clarified item",
      status: "next",
      description: "Agent clarified it.",
    });
  });

  it("inserts new comments into the comments collection", () => {
    const qc = new QueryClient();

    applyRealtimeUpdate(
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
      ctx(qc),
    );

    expect(commentsCollection.get("comment-1")).toEqual(
      expect.objectContaining({
        id: "comment-1",
        text: "Please clarify the project.",
        author: expect.objectContaining({ name: "Liaoran", isBot: true }),
      }),
    );
  });
});

describe("task.updated write-through (collection)", () => {
  beforeEach(() => {
    clearCollection();
  });

  it("upserts the task into the collection", () => {
    const qc = new QueryClient();
    tasksCollection.utils.writeInsert(task({ id: "t1", title: "old" }));
    applyRealtimeUpdate(
      { type: "task.updated", task: task({ id: "t1", title: "new" }) },
      ctx(qc),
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
    applyRealtimeUpdate(
      { type: "task.created", task: task({ id: "fresh", status: "inbox" }) },
      ctx(qc),
    );
    expect(tasksCollection.get("fresh")).toEqual(
      expect.objectContaining({ id: "fresh", status: "inbox" }),
    );
  });

  it("upserts if the id is already present (de-dups against optimistic insert)", () => {
    const qc = new QueryClient();
    tasksCollection.utils.writeInsert(task({ id: "already-here", title: "optimistic" }));

    applyRealtimeUpdate(
      { type: "task.created", task: task({ id: "already-here", title: "from server" }) },
      ctx(qc),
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
    applyRealtimeUpdate({ type: "task.deleted", taskId: "doomed" }, ctx(qc));
    expect(tasksCollection.get("doomed")).toBeUndefined();
  });
});

describe("comment.deleted write-through", () => {
  it("removes the comment from the collection", () => {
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
    commentsCollection.utils.writeInsert(c1);
    commentsCollection.utils.writeInsert(c2);

    applyRealtimeUpdate(
      { type: "comment.deleted", taskId: "t1", commentId: "c1" },
      ctx(qc),
    );

    expect(commentsCollection.get("c1")).toBeUndefined();
    expect(commentsCollection.get("c2")?.text).toBe("second");
  });
});

describe("project.updated WS branch", () => {
  beforeEach(() => {
    for (const p of projectsCollection.toArray) {
      projectsCollection.utils.writeDelete(p.id);
    }
  });

  it("refetches the projects collection when the event arrives", async () => {
    const qc = new QueryClient();
    const refetchSpy = vi.spyOn(qc, "refetchQueries");

    applyRealtimeUpdate(
      { type: "project.updated", projectId: "p1" },
      ctx(qc),
    );

    expect(refetchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ["projects-collection"] }),
    );
  });
});

describe("notification.created invalidation", () => {
  it("invalidates notification queries", () => {
    const qc = new QueryClient();
    const invalidateSpy = vi.spyOn(qc, "invalidateQueries");

    invalidateByType("notification.created", qc, new Set());

    expect(invalidateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ["notifications"] }),
    );
  });
});
