import {
  describeTaskSchedule,
  parseTaskScheduleInput,
  TaskScheduleInput,
} from "./task-schedule-input";
import type { TaskRecurrence } from "@liaoran/shared";
import {
  toolErr,
  toolOk,
  type TaskCreateResult,
} from "@liaoran/shared/agent/tool-results";
import { Type } from "@sinclair/typebox";
import { tool } from "ai";
import * as taskService from "../../services/task";
import { assertCanCreateTask } from "../billing/plan-features";
import { deriveStableEntityId } from "../stable-entity-id";
import { DUE_DATE_INPUT_DESCRIPTION } from "./due-date-input";
import { parseRecurrenceInput, RecurrenceInput } from "./recurrence-input";
import {
  isOutsideRecurringTaskScope,
  RECURRING_TASK_SCOPE_ERROR,
} from "./recurring-task-scope";
import { typeboxSchema } from "./schema";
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
  dueDate: Type.Optional(
    Type.String({
      description: DUE_DATE_INPUT_DESCRIPTION,
    }),
  ),
  ...TaskScheduleInput,
  recurrence: Type.Optional(RecurrenceInput),
  assigneeId: Type.Optional(
    Type.String({
      description:
        "Assign to an active organization member or an agent by id. Agent assignments with a datetime dueDate run automatically; human assignments remain human tasks.",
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
        postgres: deps.postgres,
        userId: deps.userId,
        db: deps.db,
      });
      let recurrence: TaskRecurrence | null = null;
      if (args.recurrence) {
        if (deps.recurringTaskScopeId) {
          return toolErr("recurring_task_scope", RECURRING_TASK_SCOPE_ERROR);
        }
        const parsed = parseRecurrenceInput(args.recurrence);
        if (!parsed.ok) return toolErr("invalid_recurrence", parsed.error);
        recurrence = parsed.recurrence;
      }
      const parentTaskId = args.parentTaskId ?? deps.taskId ?? null;
      const parent = parentTaskId
        ? ((await taskService
            .getTask(deps.db, parentTaskId)
            .catch(() => null)) as {
            projectId?: string | null;
            timezone?: string | null;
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
      const schedule = parseTaskScheduleInput(
        args,
        { timezone: parent?.timezone },
        { defaultTimezone: deps.userTimezone },
      );
      if (!schedule.ok) return toolErr("invalid_schedule", schedule.error);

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
          ...schedule.schedule,
          recurrence,
          assigneeId: args.assigneeId,
          projectId,
          parentTaskId,
        },

        { actor: "agent", agentTaskId: deps.agentTaskId, actorUserId: deps.actorUserId },
      );

      await deps.broadcast({ type: "task.created", task });

      const due = describeTaskSchedule(schedule.schedule);
      const payload: TaskCreateResult = {
        kind: "task_create",
        task: {
          id: task.id,
          title: task.title,
          status: task.status,
          parentTaskId,
          ...(due ? { due } : {}),
        },
      };
      return toolOk(payload);
    },
  });
}
