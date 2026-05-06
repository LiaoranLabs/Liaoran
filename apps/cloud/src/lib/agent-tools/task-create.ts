/**
 * task_create — cloud port of apps/server/src/ai/tools/task-create/index.ts.
 *
 * DB-only. Broadcasts task.updated so apps/web's kanban refreshes when a
 * subtask appears under the active project.
 */
import { Type } from "@sinclair/typebox";
import * as taskService from "../../services/task";
import type { CloudToolDef, ToolCtx } from "./types";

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

export const taskCreateTool: CloudToolDef<typeof Parameters> = {
  name: "task_create",
  description:
    "Create a new GTD task. Defaults to a subtask of your current task, inheriting its project. Use to break work into smaller pieces or capture follow-ups.",
  label: "Task Create",
  category: "gtd",
  parameters: Parameters,
  isReadOnly: false,
  prompt: [
    "Use task_create when the work splits into genuinely independent pieces (different",
    "skill areas, parallelizable, or each needs a different agent). Don't manufacture",
    "subtasks for a single coherent change — surgical fixes stay one task. Each subtask's",
    "description should reference specific files/functions, not vague goals.",
  ].join(" "),
  createExecute: (ctx: ToolCtx) => async (_id, args) => {
    const parentTaskId = args.parentTaskId ?? ctx.taskId ?? null;
    const parent = parentTaskId
      ? ((await taskService.getTask(ctx.db, parentTaskId).catch(() => null)) as
          | { projectId?: string | null }
          | null)
      : null;
    const projectId = parent?.projectId ?? ctx.projectId ?? null;

    const task = (await taskService.createTask(ctx.db, {
      title: args.title,
      description: args.description ?? null,
      status: args.status ?? "inbox",
      projectId,
      parentTaskId,
    })) as { id: string; title: string; status: string };

    await ctx.broadcast({ type: "task.updated", task });

    return {
      content: [
        {
          type: "text",
          text: `Created task ${task.id} ("${task.title}", status=${task.status}, parent=${parentTaskId ?? "(none)"}).`,
        },
      ],
      details: { taskId: task.id, parentTaskId },
    };
  },
};
