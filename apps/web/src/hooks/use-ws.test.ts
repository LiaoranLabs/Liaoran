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
    timeEstimate: null,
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
    areaId: null,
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
            name: "GTD Coach",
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
        author: expect.objectContaining({ name: "GTD Coach", isBot: true }),
      }),
    ]);
  });
});
