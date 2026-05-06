/**
 * task_comment — cloud port of apps/server/src/ai/tools/task-comment/index.ts.
 *
 * The server tool routes the current-task case through ctx.addComment so
 * the runner sees a notification path. In the cloud rebuild the agent
 * loop and DB live in the same worker — there's no separate process — so
 * we always go through commentService.createComment + ctx.broadcast for
 * the comment.created event.
 */
import { Type } from "@sinclair/typebox";
import * as commentService from "../../services/comment";
import * as taskService from "../../services/task";
import type { CloudToolDef, ToolCtx } from "./types";

const Parameters = Type.Object({
  taskId: Type.Optional(
    Type.String({
      description: "Task UUID. Defaults to the current task you were assigned.",
    }),
  ),
  text: Type.String({
    description: "Comment body (markdown). Be concise; the user will read this.",
  }),
});

function formatDate(value: unknown): string {
  const date = value ? new Date(value as string) : new Date();
  return Number.isFinite(date.getTime())
    ? date.toISOString()
    : new Date().toISOString();
}

export const taskCommentTool: CloudToolDef<typeof Parameters> = {
  name: "task_comment",
  description:
    "Post a comment on a GTD task. Use to reply to the human, flag something the description can't carry, or hand off context to another agent.",
  label: "Task Comment",
  category: "gtd",
  parameters: Parameters,
  isReadOnly: false,
  prompt: [
    "Use task_comment sparingly. Good comments: a question that needs a human answer, a",
    "warning for the next person, an unexpected finding worth flagging, a reply to a",
    "human comment. Bad comments: 'done', a summary of what you just did (already in the",
    "description and status change), repeat-posting that you're still blocked.",
  ].join(" "),
  createExecute: (ctx: ToolCtx) => async (_id, args) => {
    if (!args.taskId && ctx.requireExplicitTaskId) {
      return {
        content: [
          {
            type: "text",
            text: "Task ID required. This Liaoran run is not attached to a task; pass taskId explicitly.",
          },
        ],
        details: {},
      };
    }

    const taskId = args.taskId ?? ctx.taskId;
    if (!taskId) {
      return {
        content: [
          {
            type: "text",
            text: "Task ID required. This run has no current task; pass taskId explicitly.",
          },
        ],
        details: {},
      };
    }
    const text = args.text.trim();
    if (!text) {
      return {
        content: [{ type: "text", text: "Refusing to post empty comment." }],
        details: {},
      };
    }

    const task = (await taskService.getTask(ctx.db, taskId)) as
      | { title: string; projectId?: string | null }
      | null;
    if (!task) {
      return {
        content: [{ type: "text", text: `Task ${taskId} not found.` }],
        details: {},
      };
    }

    const comment = (await commentService.createComment(ctx.db, {
      taskId,
      userId: ctx.agentId,
      text,
      agentTaskId: ctx.agentTaskId,
    })) as
      | { id: string; createdAt: string | Date; updatedAt?: string | Date }
      | undefined;

    const author = await commentService
      .getUserNameAndBotStatus(ctx.db, ctx.agentId)
      .catch(() => null);

    if (comment?.id) {
      await ctx.broadcast({
        type: "comment.created",
        comment: {
          id: comment.id,
          taskId,
          userId: ctx.agentId,
          text,
          createdAt: comment.createdAt,
          updatedAt: comment.updatedAt ?? comment.createdAt,
          author: author
            ? {
                id: ctx.agentId,
                name: author.name,
                avatarUrl: null,
                isBot: Boolean(author.isBot),
              }
            : null,
        },
      });
    }

    const createdAt = formatDate(comment?.createdAt);
    const commentId = comment?.id ?? "(unknown)";

    return {
      content: [
        {
          type: "text",
          text: [
            "# Comment posted",
            `taskId: ${taskId}`,
            `title: ${task.title}`,
            `commentId: ${commentId}`,
            `author: ${author?.name ?? ctx.agentId}`,
            `authorId: ${ctx.agentId}`,
            `createdAt: ${createdAt}`,
            "",
            "## Comment",
            text,
          ].join("\n"),
        },
      ],
      details: {
        taskId,
        taskTitle: task.title,
        commentId: comment?.id,
        authorId: ctx.agentId,
        authorName: author?.name ?? null,
        createdAt,
      },
    };
  },
};
