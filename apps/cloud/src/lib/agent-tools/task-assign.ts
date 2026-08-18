/**
 * task_assign — assign a task to a public agent and queue it for execution.
 */
import {
  toolOk,
  toolErr,
  type TaskAssignResult,
} from "@liaoran/shared/agent/tool-results";
import { Type } from "@sinclair/typebox";
import { tool } from "ai";
import { typeboxSchema } from "./schema";
import * as agentService from "../../services/agent";
import * as taskService from "../../services/task";
import * as taskWorkflowService from "../../services/task-workflow";
import type { ToolDeps } from "./types";

const Parameters = Type.Object({
  taskId: Type.String({
    description: "Task UUID to assign — typically a subtask you just created.",
  }),
  agentId: Type.String({
    description:
      "Public agent (bot user) UUID to assign and dispatch. Normally this is yourself; only pass another id when the user explicitly named an agent that exists in their workspace.",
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
      "Assign a task to a public agent and queue it for execution. Use to dispatch independent subtasks to specialized agents.",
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

      const agent = await agentService.getAgentUser(deps.db, args.agentId);
      if (!agent) {
        return toolErr(
          "not_public_agent",
          `Refusing to dispatch: ${args.agentId} is not a runnable agent in this workspace. Assign to yourself, or ask the user via task_comment.`,
        );
      }

      if (task.assigneeId !== args.agentId) {
        await taskService.updateTask(
          deps.db,
          args.taskId,
          { assigneeId: args.agentId },
          { actor: "agent", agentTaskId: deps.agentTaskId },
        );
      }

      const result = await taskWorkflowService.queueAgentTaskForTask(deps.db, {
        taskId: args.taskId,
        agentId: args.agentId,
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
        agentId: args.agentId,
        agentTaskId: result.taskId,
      };
      return toolOk(payload);
    },
  });
}
