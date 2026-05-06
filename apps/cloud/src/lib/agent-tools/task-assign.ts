/**
 * task_assign — cloud port of apps/server/src/ai/tools/task-assign/index.ts.
 *
 * Server's queueAgentTaskForTask exists in cloud's services/task-workflow.ts;
 * mirror that path. broadcastTaskUpdated is replaced with ctx.broadcast.
 */
import { Type } from "@sinclair/typebox";
import * as agentService from "../../services/agent";
import * as taskService from "../../services/task";
import * as taskWorkflowService from "../../services/task-workflow";
import type { CloudToolDef, ToolCtx } from "./types";

const Parameters = Type.Object({
  taskId: Type.String({
    description: "Task UUID to assign — typically a subtask you just created.",
  }),
  agentId: Type.String({
    description:
      "Public agent (bot user) UUID to assign and dispatch. Use project_view to see candidate agents.",
  }),
  triggerComment: Type.Optional(
    Type.String({
      description:
        "Optional context note posted as a comment before the agent picks up the task.",
    }),
  ),
});

export const taskAssignTool: CloudToolDef<typeof Parameters> = {
  name: "task_assign",
  description:
    "Assign a task to a public agent and queue it for execution. Use to dispatch independent subtasks to specialized agents.",
  label: "Task Assign",
  category: "gtd",
  parameters: Parameters,
  isReadOnly: false,
  prompt: [
    "Use task_assign after task_create when a subtask should be picked up by a different",
    "public agent (e.g., a frontend specialist for a UI subtask). Dispatching only makes sense",
    "when the subtask is unblocked — its blockedBy set should be empty or already done.",
  ].join(" "),
  createExecute: (ctx: ToolCtx) => async (_id, args) => {
    const task = (await taskService.getTask(ctx.db, args.taskId)) as
      | { projectId?: string | null; assigneeId?: string | null }
      | null;
    if (!task) {
      return {
        content: [
          { type: "text", text: `Task ${args.taskId} not found.` },
        ],
        details: {},
      };
    }
    if (!task.projectId) {
      return {
        content: [
          {
            type: "text",
            text: `Refusing to dispatch: task ${args.taskId} is not attached to a project. Move it into a project first via task_update(projectId).`,
          },
        ],
        details: { taskId: args.taskId, reason: "no_project" },
      };
    }

    const agent = await agentService.getAgentUser(ctx.db, args.agentId);
    if (!agent) {
      return {
        content: [
          {
            type: "text",
            text: `Refusing to dispatch: ${args.agentId} is not a public agent. Use project_view to see candidate agents, or create one in Settings → Agents.`,
          },
        ],
        details: {
          taskId: args.taskId,
          agentId: args.agentId,
          reason: "target_not_public_agent",
        },
      };
    }

    if (task.assigneeId !== args.agentId) {
      await taskService.updateTask(ctx.db, args.taskId, {
        assigneeId: args.agentId,
      });
    }

    const result = await taskWorkflowService.queueAgentTaskForTask(ctx.db, {
      taskId: args.taskId,
      agentId: args.agentId,
    });

    if (!result.ok) {
      return {
        content: [
          {
            type: "text",
            text: `Failed to dispatch: ${result.reason} — ${result.message}`,
          },
        ],
        details: {
          taskId: args.taskId,
          agentId: args.agentId,
          reason: result.reason,
        },
      };
    }

    return {
      content: [
        {
          type: "text",
          text: `Assigned task ${args.taskId} to agent ${args.agentId}; queued agent-task ${result.taskId}.`,
        },
      ],
      details: {
        taskId: args.taskId,
        agentId: args.agentId,
        agentTaskId: result.taskId,
      },
    };
  },
};
