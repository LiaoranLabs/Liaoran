/**
 * task_comment — post a comment on a GTD task. Broadcasts comment.created
 * so apps/web's task view refreshes.
 */
import { Type, type Static } from "@sinclair/typebox";
import { jsonSchema, tool } from "ai";
import * as commentService from "../../services/comment";
import * as notificationService from "../../services/notification";
import * as taskService from "../../services/task";
import type { ToolDeps } from "./types";

// Match `@<token>` where token is the DB-owner's user id (UUID-ish).
// Per-user D1 has exactly one human (the owner), so a mention IS a
// reference to them. Cross-user mentions aren't a thing here.
function mentionsOwner(text: string, ownerUserId: string): boolean {
  if (!ownerUserId) return false;
  return new RegExp(`@${ownerUserId}\\b`).test(text);
}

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
type Args = Static<typeof Parameters>;

function formatDate(value: unknown): string {
  const date = value ? new Date(value as string) : new Date();
  return Number.isFinite(date.getTime())
    ? date.toISOString()
    : new Date().toISOString();
}

export function createTaskCommentTool(deps: ToolDeps) {
  return tool({
    description:
      "Post a comment on a GTD task. Use to reply to the human, flag something the description can't carry, or hand off context to another agent.",
    inputSchema: jsonSchema<Args>(Parameters),
    execute: async (args) => {
      if (!args.taskId && deps.requireExplicitTaskId) {
        return "Task ID required. This Liaoran run is not attached to a task; pass taskId explicitly.";
      }

      const taskId = args.taskId ?? deps.taskId;
      if (!taskId) {
        return "Task ID required. This run has no current task; pass taskId explicitly.";
      }
      const text = args.text.trim();
      if (!text) {
        return "Refusing to post empty comment.";
      }

      const task = (await taskService.getTask(deps.db, taskId)) as
        | { title: string; projectId?: string | null }
        | null;
      if (!task) {
        return `Task ${taskId} not found.`;
      }

      const comment = (await commentService.createComment(deps.db, {
        taskId,
        userId: deps.agentId,
        text,
        agentTaskId: deps.agentTaskId,
      })) as
        | { id: string; createdAt: string | Date; updatedAt?: string | Date }
        | undefined;

      const author = await commentService
        .getUserNameAndBotStatus(deps.db, deps.agentId)
        .catch(() => null);

      if (comment?.id) {
        await deps.broadcast({
          type: "comment.created",
          comment: {
            id: comment.id,
            taskId,
            userId: deps.agentId,
            text,
            createdAt: comment.createdAt,
            updatedAt: comment.updatedAt ?? comment.createdAt,
            author: author
              ? {
                  id: deps.agentId,
                  name: author.name,
                  avatarUrl: null,
                  isBot: Boolean(author.isBot),
                }
              : null,
          },
        });

        const preview = text.slice(0, 200);
        const agentName = author?.name ?? "Agent";
        await notificationService.createNotification(deps.db, {
          kind: "agent_comment",
          taskId,
          entityId: comment.id,
          actorId: deps.agentId,
          payload: {
            agentName,
            taskTitle: task.title,
            preview,
            commentId: comment.id,
          },
        });
        if (mentionsOwner(text, deps.userId)) {
          await notificationService.createNotification(deps.db, {
            kind: "mention",
            taskId,
            entityId: comment.id,
            actorId: deps.agentId,
            payload: {
              agentName,
              taskTitle: task.title,
              preview,
              commentId: comment.id,
            },
          });
        }
      }

      const createdAt = formatDate(comment?.createdAt);
      const commentId = comment?.id ?? "(unknown)";

      return [
        "# Comment posted",
        `taskId: ${taskId}`,
        `title: ${task.title}`,
        `commentId: ${commentId}`,
        `author: ${author?.name ?? deps.agentId}`,
        `authorId: ${deps.agentId}`,
        `createdAt: ${createdAt}`,
        "",
        "## Comment",
        text,
      ].join("\n");
    },
  });
}
