/**
 * task_assign — assign a task to the calling agent and queue it for
 * execution as its own run. Single-secretary era: there is no one else
 * to assign to, so the tool takes no agent id at all.
 */
import {
  toolOk,
  toolErr,
  type TaskAssignResult,
} from "@liaoran/shared/agent/tool-results";
import { Type } from "@sinclair/typebox";
import { tool } from "ai";
import { typeboxSchema } from "./schema";
import * as taskService from "../../services/task";
import * as taskWorkflowService from "../../services/task-workflow";
import type { ToolDeps } from "./types";

const Parameters = Type.Object({
  taskId: Type.String({
    description: "Task UUID to assign — typically a subtask you just created.",
  }),
  triggerComment: Type.Optional(
    Type.String({
      description:
        "Optional context note posted as a comment before the agent picks up the task.",
    }),
  ),
});

export function createTaskAssignTool(deps: ToolDeps) {
  return tool({
    description:
      "Assign a task to yourself and queue it for execution as its own run. Use it to spin off a (sub)task you want executed separately from this run.",
    inputSchema: typeboxSchema(Parameters),
    execute: async (args) => {
      const task = (await taskService.getTask(deps.db, args.taskId)) as
        | { projectId?: string | null; assigneeId?: string | null }
        | null;
      if (!task) {
        return toolErr("not_found", `Task ${args.taskId} not found.`);
      }
      if (!task.projectId) {
        return toolErr(
          "no_project",
          `Refusing to dispatch: task ${args.taskId} is not attached to a project. Move it into a project first via task_update(projectId).`,
        );
      }

      // Always self: the calling agent is by definition runnable.
      const agentId = deps.agentId;

      if (task.assigneeId !== agentId) {
        await taskService.updateTask(
          deps.db,
          args.taskId,
          { assigneeId: agentId },
          { actor: "agent", agentTaskId: deps.agentTaskId },
        );
      }

      const result = await taskWorkflowService.queueAgentTaskForTask(deps.db, {
        taskId: args.taskId,
        agentId,
      });

      if (!result.ok) {
        return toolErr(
          "dispatch_failed",
          `Failed to dispatch: ${result.reason} — ${result.message}`,
          true,
        );
      }

      const payload: TaskAssignResult = {
        kind: "task_assign",
        taskId: args.taskId,
        agentId,
        agentTaskId: result.taskId,
      };
      return toolOk(payload);
    },
  });
}
