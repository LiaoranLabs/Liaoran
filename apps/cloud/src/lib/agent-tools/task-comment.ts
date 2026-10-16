import {
  toolOk,
  toolErr,
  type TaskCommentResult,
} from "@liaoran/shared/agent/tool-results";
import { Type } from "@sinclair/typebox";
import { tool } from "ai";
import { SCHEDULED_RUN_FINISH_TOOL } from "../../agent/scheduled-automation";
import { typeboxSchema } from "./schema";
import { postAgentComment } from "../agent-comment";
import { deriveStableEntityId } from "../stable-entity-id";
import * as taskService from "../../services/task";
import {
  isOutsideRecurringTaskScope,
  RECURRING_TASK_SCOPE_ERROR,
} from "./recurring-task-scope";
import type { ToolDeps } from "./types";

const Parameters = Type.Object({
  taskId: Type.Optional(
    Type.String({
      description: "Task UUID. Defaults to the current task you were assigned.",
    }),
  ),
  text: Type.String({
    description:
      "Comment body (markdown). Be concise; the user will read this.",
  }),
});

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
    inputSchema: typeboxSchema(Parameters),
    execute: async (args, { toolCallId }) => {
      if (!args.taskId && deps.requireExplicitTaskId) {
        return toolErr(
          "task_id_required",
          "Task ID required. This Liaoran run is not attached to a task; pass taskId explicitly.",
        );
      }

      const taskId = args.taskId ?? deps.taskId;
      if (!taskId) {
        return toolErr(
          "task_id_required",
          "Task ID required. This run has no current task; pass taskId explicitly.",
        );
      }
      if (taskId === deps.blockedCommentTaskId) {
        return toolErr(
          "control_task_comment_blocked",
          `Do not comment on the recurring control task. Put a genuinely useful result on its relevant target task, or call ${SCHEDULED_RUN_FINISH_TOOL} when there is nothing to report.`,
        );
      }
      if (deps.recurringTaskScopeId && taskId !== deps.recurringTaskScopeId) {
        const task = await taskService.getTask(deps.db, taskId);
        if (isOutsideRecurringTaskScope(deps, taskId, task?.recurrence)) {
          return toolErr("recurring_task_scope", RECURRING_TASK_SCOPE_ERROR);
        }
      }

      const commentId = await deriveStableEntityId(
        "agent-comment",
        deps.agentTaskId,
        toolCallId,
      );
      await deps.noteCommentIntent?.({
        commentId,
        taskId,
        text: args.text,
      });

      const result = await postAgentComment(
        deps.db,
        {
          taskId,
          commentId,
          agentId: deps.agentId,
          agentTaskId: deps.agentTaskId,
          linkCommentToRun: deps.linkCommentsToRun,
          ownerUserId: deps.userId,
          text: args.text,
        },
        deps.broadcast,
      );

      if (!result.ok) {
        return result.reason === "empty"
          ? toolErr("empty_comment", "Refusing to post empty comment.")
          : toolErr("not_found", `Task ${taskId} not found.`);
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
      return toolOk(payload);
    },
  });
}
