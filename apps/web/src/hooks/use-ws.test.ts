import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import type { CommentWithAuthor, Task, WsServerMessage } from "@liaoran/shared";
import { applyRealtimeCacheUpdate } from "./use-ws";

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

describe("applyRealtimeCacheUpdate", () => {
  it("patches task detail and task-list caches immediately", () => {
    const qc = new QueryClient();
    qc.setQueryData(["tasks", "task-1"], task({}));
    qc.setQueryData(["tasks", { status: "inbox" }], [task({})]);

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

    expect(qc.getQueryData<Task>(["tasks", "task-1"])).toMatchObject({
      title: "Clarified item",
      status: "next",
      description: "Agent clarified it.",
    });
    expect(qc.getQueryData<Task[]>(["tasks", { status: "inbox" }])?.[0]).toMatchObject({
      title: "Clarified item",
      status: "next",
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

describe("task.created write-through", () => {
  it("prepends the new task to matching cached lists", () => {
    const qc = new QueryClient();
    qc.setQueryData<Task[]>(["tasks", { status: "inbox" }], [task({ id: "existing" })]);

    applyRealtimeCacheUpdate(
      { type: "task.created", task: task({ id: "fresh", status: "inbox" }) },
      qc,
    );

    expect(qc.getQueryData<Task[]>(["tasks", { status: "inbox" }])).toEqual([
      task({ id: "fresh", status: "inbox" }),
      task({ id: "existing" }),
    ]);
  });

  it("is a no-op if the id is already present (de-dups against optimistic insert)", () => {
    const qc = new QueryClient();
    qc.setQueryData<Task[]>(["tasks", { status: "inbox" }], [
      task({ id: "already-here" }),
    ]);

    applyRealtimeCacheUpdate(
      { type: "task.created", task: task({ id: "already-here", title: "from server" }) },
      qc,
    );

    expect(qc.getQueryData<Task[]>(["tasks", { status: "inbox" }])).toEqual([
      task({ id: "already-here" }),
    ]);
  });
});

describe("task.deleted write-through", () => {
  it("removes the task from every cached list", () => {
    const qc = new QueryClient();
    qc.setQueryData<Task[]>(["tasks", { status: "inbox" }], [
      task({ id: "doomed" }),
      task({ id: "kept" }),
    ]);

    applyRealtimeCacheUpdate({ type: "task.deleted", taskId: "doomed" }, qc);

    expect(qc.getQueryData<Task[]>(["tasks", { status: "inbox" }])).toEqual([
      task({ id: "kept" }),
    ]);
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
