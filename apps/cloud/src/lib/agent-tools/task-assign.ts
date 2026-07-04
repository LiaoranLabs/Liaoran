/**
 * task_assign — assign a task to a public agent and queue it for execution.
 */
import {
  gtdToModelOutput,
  type TaskAssignResult,
} from "@liaoran/shared/agent/tool-results";
import { Type, type Static } from "@sinclair/typebox";
import { jsonSchema, tool } from "ai";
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
      "Public agent (bot user) UUID to assign and dispatch. There's no tool to enumerate agents — if you don't already know the candidate, ask the user via task_comment.",
  }),
  triggerComment: Type.Optional(
    Type.String({
      description:
        "Optional context note posted as a comment before the agent picks up the task.",
    }),
  ),
});
type Args = Static<typeof Parameters>;

export function createTaskAssignTool(deps: ToolDeps) {
  return tool({
    description:
      "Assign a task to a public agent and queue it for execution. Use to dispatch independent subtasks to specialized agents.",
    inputSchema: jsonSchema<Args>(Parameters),
    execute: async (args) => {
      const task = (await taskService.getTask(deps.db, args.taskId)) as
        | { projectId?: string | null; assigneeId?: string | null }
        | null;
      if (!task) {
        return `Task ${args.taskId} not found.`;
      }
      if (!task.projectId) {
        return `Refusing to dispatch: task ${args.taskId} is not attached to a project. Move it into a project first via task_update(projectId).`;
      }

      const agent = await agentService.getAgentUser(deps.db, args.agentId);
      if (!agent) {
        return `Refusing to dispatch: ${args.agentId} is not a public agent. Ask the user via task_comment which agent to route to, or create one from Agents.`;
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
        return `Failed to dispatch: ${result.reason} — ${result.message}`;
      }

      const payload: TaskAssignResult = {
        kind: "task_assign",
        taskId: args.taskId,
        agentId: args.agentId,
        agentTaskId: result.taskId,
      };
      return payload;
    },
    toModelOutput: gtdToModelOutput,
  });
}
