/**
 * task_create — create a new GTD task (defaults to a subtask of the
 * current task). Broadcasts `task.created` so the apps/web cache
 * picks up the new row — `task.updated` would silently no-op the
 * surgical client-side patch (the new row doesn't exist in any
 * cached list yet), and the prefix-invalidation fallback is
 * suppressed by that handler's `handled.add("tasks")`.
 */
import {
  gtdToModelOutput,
  type TaskCreateResult,
} from "@liaoran/shared/agent/tool-results";
import { Type, type Static } from "@sinclair/typebox";
import { jsonSchema, tool } from "ai";
import { assertCanCreateTask } from "../billing/plan-features";
import { deriveStableEntityId } from "../stable-entity-id";
import * as taskService from "../../services/task";
import type { ToolDeps } from "./types";

const Parameters = Type.Object({
  title: Type.String({ description: "Short title (one line)." }),
  description: Type.Optional(
    Type.String({
      description:
        "Markdown description. Reference specific files/functions when this becomes a subtask.",
    }),
  ),
  status: Type.Optional(
    Type.Union(
      [
        Type.Literal("inbox"),
        Type.Literal("next"),
        Type.Literal("waiting"),
        Type.Literal("someday"),
      ],
      {
        description:
          "Initial status. Default: 'inbox'. Use 'next' if it's actionable now.",
      },
    ),
  ),
  parentTaskId: Type.Optional(
    Type.String({
      description:
        "Parent task UUID. Defaults to the current task — i.e. creates a subtask of the work you're doing.",
    }),
  ),
});
type Args = Static<typeof Parameters>;

export function createTaskCreateTool(deps: ToolDeps) {
  return tool({
    description:
      "Create a new GTD task. Defaults to a subtask of your current task, inheriting its project. Use to break work into smaller pieces or capture follow-ups.",
    inputSchema: jsonSchema<Args>(Parameters),
    execute: async (args, { toolCallId }) => {
      await assertCanCreateTask({
        env: deps.billingEnv,
        controlDb: deps.controlDb,
        userId: deps.userId,
        db: deps.db,
      });
      const parentTaskId = args.parentTaskId ?? deps.taskId ?? null;
      const parent = parentTaskId
        ? ((await taskService
            .getTask(deps.db, parentTaskId)
            .catch(() => null)) as { projectId?: string | null } | null)
        : null;
      const projectId = parent?.projectId ?? deps.projectId ?? null;

      const task = await taskService.createTask(
        deps.db,
        {
          id: await deriveStableEntityId(
            "agent-task-create",
            deps.agentTaskId,
            toolCallId,
          ),
          title: args.title,
          description: args.description ?? null,
          status: args.status ?? "inbox",
          projectId,
          parentTaskId,
        },
        // Agent-born rows start in the To-review queue, same as any
        // other agent write to a task.
        { actor: "agent", agentTaskId: deps.agentTaskId },
      );

      await deps.broadcast({ type: "task.created", task });

      const payload: TaskCreateResult = {
        kind: "task_create",
        task: {
          id: task.id,
          title: task.title,
          status: task.status,
          parentTaskId,
        },
      };
      return payload;
    },
    toModelOutput: gtdToModelOutput,
  });
}
