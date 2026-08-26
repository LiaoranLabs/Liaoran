
import type { TaskRecurrence } from "@liaoran/shared";
import {
  toolOk,
  toolErr,
  type TaskCreateResult,
} from "@liaoran/shared/agent/tool-results";
import { Type } from "@sinclair/typebox";
import { tool } from "ai";
import { typeboxSchema } from "./schema";
import {
  DUE_DATE_INPUT_DESCRIPTION,
  parseDueDateInput,
} from "./due-date-input";
import { RecurrenceInput, parseRecurrenceInput } from "./recurrence-input";
import { assertCanCreateTask } from "../billing/plan-features";
import { deriveStableEntityId } from "../stable-entity-id";
import * as taskService from "../../services/task";
import type { ToolDeps } from "./types";
import {
  isOutsideRecurringTaskScope,
  RECURRING_TASK_SCOPE_ERROR,
} from "./recurring-task-scope";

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
  dueDate: Type.Optional(
    Type.String({
      description: DUE_DATE_INPUT_DESCRIPTION,
    }),
  ),
  recurrence: Type.Optional(RecurrenceInput),
  assigneeId: Type.Optional(
    Type.String({
      description:
        "Assign the new task to an agent by id (your own id to schedule yourself follow-up work). Combined with a datetime dueDate, the run starts automatically at that time.",
    }),
  ),
  parentTaskId: Type.Optional(
    Type.String({
      description:
        "Parent task UUID. Defaults to the current task — i.e. creates a subtask of the work you're doing.",
    }),
  ),
});

export function createTaskCreateTool(deps: ToolDeps) {
  return tool({
    description:
      "Create a new GTD task. Defaults to a subtask of your current task, inheriting its project. Use to break work into smaller pieces or capture follow-ups.",
    inputSchema: typeboxSchema(Parameters),
    execute: async (args, { toolCallId }) => {
      await assertCanCreateTask({
        env: deps.billingEnv,
        controlDb: deps.controlDb,
        userId: deps.userId,
        db: deps.db,
      });
      let dueDate: Date | null = null;
      if (args.dueDate) {
        const parsed = parseDueDateInput(args.dueDate);
        if (!parsed.ok) return parsed.error;
        dueDate = parsed.date;
      }
      let recurrence: TaskRecurrence | null = null;
      if (args.recurrence) {
        if (deps.recurringTaskScopeId) {
          return toolErr("recurring_task_scope", RECURRING_TASK_SCOPE_ERROR);
        }
        const parsed = parseRecurrenceInput(args.recurrence);
        if (!parsed.ok) return parsed.error;
        recurrence = parsed.recurrence;
      }
      const parentTaskId = args.parentTaskId ?? deps.taskId ?? null;
      const parent = parentTaskId
        ? ((await taskService
            .getTask(deps.db, parentTaskId)
            .catch(() => null)) as {
            projectId?: string | null;
            recurrence?: unknown;
          } | null)
        : null;
      if (
        parentTaskId &&
        isOutsideRecurringTaskScope(deps, parentTaskId, parent?.recurrence)
      ) {
        return toolErr("recurring_task_scope", RECURRING_TASK_SCOPE_ERROR);
      }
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
          dueDate,
          recurrence,
          assigneeId: args.assigneeId ?? null,
          projectId,
          parentTaskId,
        },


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
      return toolOk(payload);
    },
  });
}
