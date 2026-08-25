import { describe, expect, it, vi } from "vitest";

import { postAgentComment } from "../src/lib/agent-comment";
import { createTaskCommentTool } from "../src/lib/agent-tools/task-comment";
import type { ToolDeps } from "../src/lib/agent-tools/types";
import type { UserDb } from "../src/lib/user-db";
import * as agentService from "../src/services/agent";
import * as agentTaskService from "../src/services/agent-task";
import {
  resolvePersistedTaskComments,
  settleTaskRunQuestion,
  type PostedTaskComment,
} from "../src/services/agent-question-settlement";
import * as commentService from "../src/services/comment";
import * as taskService from "../src/services/task";
import { provisionTestUser } from "./user-fixture";

interface Fixture {
  db: UserDb;
  userId: string;
  agentId: string;
  agentTaskId: string;
  sourceTaskId: string;
}

async function createRunningTaskRun(): Promise<Fixture> {
  const { db, userId } = await provisionTestUser();
  const agent = await agentService.createAgent(db, {
    name: "Question Agent",
    persona: "assistant",
    systemPrompt: "Help the user.",
    tools: ["task_comment"],
  });
  const sourceTask = await taskService.createTask(db, {
    title: "Source task",
    status: "next",
  });
  const run = await agentTaskService.createAgentTask(db, {
    agentId: agent.id,
    taskId: sourceTask.id,
    kind: "task",
  });
  await agentTaskService.markAgentTaskRunning(db, run.id);
  return {
    db,
    userId,
    agentId: agent.id,
    agentTaskId: run.id,
    sourceTaskId: sourceTask.id,
  };
}

async function postTurnComment(
  fixture: Fixture,
  taskId: string,
  text: string,
) {
  const result = await postAgentComment(
    fixture.db,
    {
      taskId,
      agentId: fixture.agentId,
      agentTaskId: fixture.agentTaskId,
      ownerUserId: fixture.userId,
      text,
    },
    async () => {},
  );
  if (!result.ok) {
    throw new Error(`Unable to post fixture comment: ${result.reason}`);
  }
  return { commentId: result.id, taskId, text };
}

async function settleQuestion(
  fixture: Fixture,
  input: {
    summary: string;
    postedComments?: PostedTaskComment[];
    broadcast?: (event: Record<string, unknown>) => Promise<void>;
  },
) {
  return settleTaskRunQuestion(fixture.db, {
    agentTaskId: fixture.agentTaskId,
    agentId: fixture.agentId,
    ownerUserId: fixture.userId,
    sourceTaskId: fixture.sourceTaskId,
    summary: input.summary,
    postedComments: input.postedComments ?? [],
    turnCount: 0,
    broadcast: input.broadcast ?? (async () => {}),
  });
}

describe("task-run question settlement", () => {
  it("accepts only comment intents that have a matching durable row", async () => {
    const fixture = await createRunningTaskRun();
    const persisted = await postTurnComment(
      fixture,
      fixture.sourceTaskId,
      "Which option should I use?",
    );

    await expect(
      resolvePersistedTaskComments(fixture.db, {
        agentTaskId: fixture.agentTaskId,
        agentId: fixture.agentId,
        comments: [
          persisted,
          {
            commentId: crypto.randomUUID(),
            taskId: fixture.sourceTaskId,
            text: "This intent was never inserted.",
          },
        ],
      }),
    ).resolves.toEqual([persisted]);
  });

  it("writes a closing-summary question to the source task before parking", async () => {
    const fixture = await createRunningTaskRun();
    const statusWhenCommentBecameVisible: string[] = [];

    const parked = await settleQuestion(fixture, {
      summary: "Which option should I use?",
      broadcast: async (event) => {
        if (event.type !== "comment.created") return;
        const run = await agentTaskService.getAgentTask(
          fixture.db,
          fixture.agentTaskId,
        );
        statusWhenCommentBecameVisible.push(run?.status ?? "missing");
      },
    });

    expect(parked).toBe("parked");
    expect(statusWhenCommentBecameVisible).toEqual(["running"]);
    await expect(
      commentService.listComments(fixture.db, fixture.sourceTaskId),
    ).resolves.toEqual([
      expect.objectContaining({
        agentTaskId: fixture.agentTaskId,
        text: "Which option should I use?",
      }),
    ]);
    await expect(
      agentTaskService.getAgentTask(fixture.db, fixture.agentTaskId),
    ).resolves.toMatchObject({ status: "discussion" });
  });

  it("parks when the comment row persisted before a broadcast failure", async () => {
    const fixture = await createRunningTaskRun();

    const parked = await settleQuestion(fixture, {
      summary: "Which option should I use?",
      broadcast: async () => {
        throw new Error("socket unavailable");
      },
    });

    expect(parked).toBe("parked");
    await expect(
      commentService.listComments(fixture.db, fixture.sourceTaskId),
    ).resolves.toEqual([
      expect.objectContaining({ text: "Which option should I use?" }),
    ]);
    await expect(
      agentTaskService.getAgentTask(fixture.db, fixture.agentTaskId),
    ).resolves.toMatchObject({ status: "discussion" });
  });

  it("does not let an earlier plain comment swallow a closing question", async () => {
    const fixture = await createRunningTaskRun();
    const plainComment = await postTurnComment(
      fixture,
      fixture.sourceTaskId,
      "I checked the available options.",
    );

    const parked = await settleQuestion(fixture, {
      summary: "Which option should I use?",
      postedComments: [plainComment],
    });

    expect(parked).toBe("parked");
    const comments = await commentService.listComments(
      fixture.db,
      fixture.sourceTaskId,
    );
    expect(comments.map((comment) => comment.text)).toEqual([
      "I checked the available options.",
      "Which option should I use?",
    ]);
    await expect(
      agentTaskService.getAgentTask(fixture.db, fixture.agentTaskId),
    ).resolves.toMatchObject({ status: "discussion" });
  });

  it("parks without duplicating a question already posted on the source task", async () => {
    const fixture = await createRunningTaskRun();
    const question = "Which option should I use?";
    const postedQuestion = await postTurnComment(
      fixture,
      fixture.sourceTaskId,
      question,
    );

    const parked = await settleQuestion(fixture, {
      summary: "Would you like me to continue with the recommended option?",
      postedComments: [postedQuestion],
    });

    expect(parked).toBe("parked");
    const comments = await commentService.listComments(
      fixture.db,
      fixture.sourceTaskId,
    );
    expect(comments.map((comment) => comment.text)).toEqual([question]);
  });

  it("does not park the source run for a question posted only to another task", async () => {
    const fixture = await createRunningTaskRun();
    const otherTask = await taskService.createTask(fixture.db, {
      title: "Other task",
      status: "next",
    });
    const otherQuestion = await postTurnComment(
      fixture,
      otherTask.id,
      "Which option do you want?",
    );

    const parked = await settleQuestion(fixture, {
      summary: "I asked for input on the other task.",
      postedComments: [otherQuestion],
    });

    expect(parked).toBe("none");
    await expect(
      commentService.listComments(fixture.db, fixture.sourceTaskId),
    ).resolves.toEqual([]);
    await expect(
      commentService.listComments(fixture.db, otherTask.id),
    ).resolves.toEqual([
      expect.objectContaining({ text: "Which option do you want?" }),
    ]);
    await expect(
      agentTaskService.getAgentTask(fixture.db, fixture.agentTaskId),
    ).resolves.toMatchObject({ status: "running" });
  });

  it("does not revive a run stopped after the question comment was committed", async () => {
    const fixture = await createRunningTaskRun();

    const settled = await settleQuestion(fixture, {
      summary: "Which option should I use?",
      broadcast: async (event) => {
        if (event.type === "comment.created") {
          await agentTaskService.stopAgentTask(
            fixture.db,
            fixture.agentTaskId,
          );
        }
      },
    });

    expect(settled).toBe("no-longer-running");
    await expect(
      agentTaskService.getAgentTask(fixture.db, fixture.agentTaskId),
    ).resolves.toMatchObject({ status: "stopped" });
    await expect(
      commentService.listComments(fixture.db, fixture.sourceTaskId),
    ).resolves.toEqual([
      expect.objectContaining({ text: "Which option should I use?" }),
    ]);
  });
});

describe("task_comment turn bookkeeping", () => {
  it("reports the resolved target task instead of only the comment text", async () => {
    const fixture = await createRunningTaskRun();
    const otherTask = await taskService.createTask(fixture.db, {
      title: "Other task",
      status: "next",
    });
    const noteCommentIntent = vi.fn();
    const tool = createTaskCommentTool({
      db: fixture.db,
      userId: fixture.userId,
      agentId: fixture.agentId,
      agentTaskId: fixture.agentTaskId,
      taskId: fixture.sourceTaskId,
      blockedCommentTaskId: fixture.sourceTaskId,
      broadcast: async () => {},
      noteCommentIntent,
    } as unknown as ToolDeps);

    const result = await (
      tool.execute as (args: unknown, options: unknown) => Promise<unknown>
    )(
      { taskId: otherTask.id, text: "Which option do you want?" },
      { toolCallId: "other-task-question" },
    );

    expect(result).toMatchObject({
      ok: true,
      data: { taskId: otherTask.id, text: "Which option do you want?" },
    });
    expect(noteCommentIntent).toHaveBeenCalledWith({
      commentId: expect.any(String),
      taskId: otherTask.id,
      text: "Which option do you want?",
    });
    await expect(
      commentService.listComments(fixture.db, otherTask.id),
    ).resolves.toEqual([
      expect.objectContaining({ text: "Which option do you want?" }),
    ]);
    await expect(
      commentService.listComments(fixture.db, fixture.sourceTaskId),
    ).resolves.toEqual([]);
    await expect(
      taskService.getTask(fixture.db, otherTask.id),
    ).resolves.toMatchObject({ agentLastRunId: fixture.agentTaskId });
    await expect(
      taskService.getTask(fixture.db, fixture.sourceTaskId),
    ).resolves.toMatchObject({
      agentLastRunId: null,
      agentLastTouchedAt: null,
    });
  });

  it.each([false, true])(
    "does not write quiet status comments to a recurring control task (explicit=%s)",
    async (explicitTaskId) => {
      const fixture = await createRunningTaskRun();
      const noteCommentIntent = vi.fn();
      const broadcast = vi.fn();
      const tool = createTaskCommentTool({
        db: fixture.db,
        userId: fixture.userId,
        agentId: fixture.agentId,
        agentTaskId: fixture.agentTaskId,
        taskId: fixture.sourceTaskId,
        blockedCommentTaskId: fixture.sourceTaskId,
        broadcast,
        noteCommentIntent,
      } as unknown as ToolDeps);

      const result = await (
        tool.execute as (args: unknown, options: unknown) => Promise<unknown>
      )(
        {
          ...(explicitTaskId ? { taskId: fixture.sourceTaskId } : {}),
          text: "无用户新活动、无收件箱、无回复。安静收尾。",
        },
        { toolCallId: "quiet-control-status" },
      );

      expect(result).toMatchObject({
        ok: false,
        error: { code: "control_task_comment_blocked" },
      });
      expect(noteCommentIntent).not.toHaveBeenCalled();
      expect(broadcast).not.toHaveBeenCalled();
      await expect(
        commentService.listComments(fixture.db, fixture.sourceTaskId),
      ).resolves.toEqual([]);
      await expect(
        taskService.getTask(fixture.db, fixture.sourceTaskId),
      ).resolves.toMatchObject({
        agentLastRunId: null,
        agentLastTouchedAt: null,
      });
    },
  );

  it("waits for turn bookkeeping before returning the tool result", async () => {
    const fixture = await createRunningTaskRun();
    let releaseBookkeeping!: () => void;
    const bookkeeping = new Promise<void>((resolve) => {
      releaseBookkeeping = resolve;
    });
    const noteCommentIntent = vi.fn(() => bookkeeping);
    const tool = createTaskCommentTool({
      db: fixture.db,
      userId: fixture.userId,
      agentId: fixture.agentId,
      agentTaskId: fixture.agentTaskId,
      taskId: fixture.sourceTaskId,
      broadcast: async () => {},
      noteCommentIntent,
    } as unknown as ToolDeps);

    let completed = false;
    const execution = (
      tool.execute as (args: unknown, options: unknown) => Promise<unknown>
    )(
      { text: "Which option should I use?" },
      { toolCallId: "durable-question" },
    ).then((result) => {
      completed = true;
      return result;
    });

    await vi.waitFor(() => expect(noteCommentIntent).toHaveBeenCalledOnce());
    await Promise.resolve();
    expect(completed).toBe(false);
    await expect(
      commentService.listComments(fixture.db, fixture.sourceTaskId),
    ).resolves.toEqual([]);

    releaseBookkeeping();
    await execution;
    expect(completed).toBe(true);
    await expect(
      commentService.listComments(fixture.db, fixture.sourceTaskId),
    ).resolves.toEqual([
      expect.objectContaining({ text: "Which option should I use?" }),
    ]);
  });
});
