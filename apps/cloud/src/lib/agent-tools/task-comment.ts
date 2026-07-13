/**
 * task_comment — post a comment on a GTD task. Broadcasts comment.created
 * so apps/web's task view refreshes.
 */
import {
  gtdToModelOutput,
  type TaskCommentResult,
} from "@liaoran/shared/agent/tool-results";
import { Type, type Static } from "@sinclair/typebox";
import { jsonSchema, tool } from "ai";
import { postAgentComment } from "../agent-comment";
import { deriveStableEntityId } from "../stable-entity-id";
import type { ToolDeps } from "./types";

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
    execute: async (args, { toolCallId }) => {
      if (!args.taskId && deps.requireExplicitTaskId) {
        return "Task ID required. This Liaoran run is not attached to a task; pass taskId explicitly.";
      }

      const taskId = args.taskId ?? deps.taskId;
      if (!taskId) {
        return "Task ID required. This run has no current task; pass taskId explicitly.";
      }

      const result = await postAgentComment(
        deps.db,
        {
          taskId,
          commentId: await deriveStableEntityId(
            "agent-comment",
            deps.agentTaskId,
            toolCallId,
          ),
          agentId: deps.agentId,
          agentTaskId: deps.agentTaskId,
          linkCommentToRun: deps.linkCommentsToRun,
          ownerUserId: deps.userId,
          text: args.text,
        },
        deps.broadcast,
      );

      if (result.ok) deps.noteCommentPosted?.();
      if (!result.ok) {
        return result.reason === "empty"
          ? "Refusing to post empty comment."
          : `Task ${taskId} not found.`;
      }

      const payload: TaskCommentResult = {
        kind: "task_comment",
        taskId,
        taskTitle: result.taskTitle,
        commentId: result.id,
        author: result.authorName,
        authorId: deps.agentId,
        createdAt: formatDate(result.createdAt),
        text: args.text.trim(),
      };
      return payload;
    },
    toModelOutput: gtdToModelOutput,
  });
}
