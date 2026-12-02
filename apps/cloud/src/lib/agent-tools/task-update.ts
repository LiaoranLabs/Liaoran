import {
  describeTaskSchedule,
  parseTaskScheduleInput,
  TaskScheduleInput,
} from "./task-schedule-input";
import { Type } from "@sinclair/typebox";
import type { Label, TaskSchedule } from "@liaoran/shared";
import {
  toolOk,
  toolErr,
  type TaskUpdateResult,
} from "@liaoran/shared/agent/tool-results";
import { contextNamesFromLabels } from "@liaoran/shared/util/label-kind";
import { tool } from "ai";
import { typeboxSchema } from "./schema";
import { DUE_DATE_INPUT_DESCRIPTION } from "./due-date-input";
import { RecurrenceInput, parseRecurrenceInput } from "./recurrence-input";
import {
  isOutsideRecurringTaskScope,
  RECURRING_TASK_SCOPE_ERROR,
} from "./recurring-task-scope";
import * as agentService from "../../services/agent";
import * as notificationService from "../../services/notification";
import * as taskService from "../../services/task";
import type { ToolDeps } from "./types";

const Parameters = Type.Object({
  taskId: Type.Optional(
    Type.String({
      description: "Task UUID. Defaults to the current task you were assigned.",
    }),
  ),
  status: Type.Optional(
    Type.Union(
      [
        Type.Literal("inbox"),
        Type.Literal("next"),
        Type.Literal("waiting"),
        Type.Literal("in_progress"),
        Type.Literal("blocked"),
        Type.Literal("someday"),
        Type.Literal("reference"),
        Type.Literal("done"),
        Type.Literal("archived"),
      ],
      { description: "GTD status." },
    ),
  ),
  description: Type.Optional(
    Type.Union([Type.String(), Type.Null()], {
      description:
        "Replace the task description. This is the handoff: write what changed, decisions made, and what the next person/agent needs.",
    }),
  ),
  blockerReason: Type.Optional(
    Type.Union([Type.String(), Type.Null()], {
      description:
        "Why the task is blocked. Required when moving to status='blocked'.",
    }),
  ),
  priority: Type.Optional(
    Type.Union(
      [
        Type.Literal("low"),
        Type.Literal("medium"),
        Type.Literal("high"),
        Type.Literal("urgent"),
        Type.Null(),
      ],
      { description: "GTD priority." },
    ),
  ),
  contexts: Type.Optional(
    Type.Union([
      Type.Array(Type.String(), {
        description:
          "GTD contexts as @-tags, e.g. ['@computer', '@phone']. Pass [] to clear.",
      }),
      Type.Null(),
    ]),
  ),
  dueDate: Type.Optional(
    Type.Union([Type.String(), Type.Null()], {
      description: `${DUE_DATE_INPUT_DESCRIPTION} Null clears it. For status='someday', this is the parked/revisit date; otherwise it is the active due date.`,
    }),
  ),
  ...TaskScheduleInput,
  recurrence: Type.Optional(
    Type.Union([RecurrenceInput, Type.Null()], {
      description:
        "Repeat schedule — set or change the rule. You CANNOT remove an existing recurrence: don't pass null to stop a repeat (that's the user's call — tell them to do it in the app). Completing a recurring task auto-advances its dueDate and reopens it, so never pass recurrence when marking one done.",
    }),
  ),
  projectId: Type.Optional(
    Type.Union([Type.String(), Type.Null()], {
      description:
        "Move the task into a project (or null to detach). Useful when processing the inbox.",
    }),
  ),
  sectionId: Type.Optional(
    Type.Union([Type.String(), Type.Null()], {
      description:
        "Existing section ID from data.sections in the destination project's project_view result. Pass null to clear the section. Use sectionTitle to select or create a section by name.",
    }),
  ),
  sectionTitle: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 255,
      description:
        "Move the task to an active section by title, ignoring case and surrounding whitespace. Create the section if it is missing. Uses this task's project unless projectId is supplied. Choose either sectionTitle or sectionId.",
    }),
  ),
  assigneeId: Type.Optional(
    Type.Union([Type.String(), Type.Null()], {
      description:
        "Assign to an active organization member or an agent by id without dispatching a run. Pass null to clear. Human assignments preserve reminders and recurrence.",
    }),
  ),
  isFocusedToday: Type.Optional(
    Type.Union([Type.Boolean(), Type.Null()], {
      description:
        "Add (true) or remove (false/null) the task from today's focus list.",
    }),
  ),
});

function formatNullable(value: unknown): string {
  if (value === undefined || value === null || value === "") return "(none)";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (Array.isArray(value))
    return value.length > 0 ? value.join(", ") : "(none)";
  if (typeof value === "string") return value.trim() || "(none)";
  if (typeof value === "boolean") return value ? "yes" : "no";
  return String(value);
}

function formatTaskField(task: Record<string, unknown>, field: string): string {
  if (field === "dueDate")
    return describeTaskSchedule(task as TaskSchedule) ?? "(none)";
  if (field === "contexts") {
    return formatNullable(
      contextNamesFromLabels(task.labels as Label[] | undefined),
    );
  }
  if (field === "isFocusedToday") return task.isFocusedToday ? "yes" : "no";
  if (field === "recurrence") {
    const value = task[field];
    return value == null ? "(none)" : JSON.stringify(value);
  }
  return formatNullable(task[field]);
}

function labelForField(field: string): string {
  const labels: Record<string, string> = {
    blockerReason: "Blocker",
    contexts: "Contexts",
    description: "Description",
    dueDate: "Due",
    isFocusedToday: "Today",
    priority: "Priority",
    projectId: "Project",
    sectionId: "Section",
    status: "Status",
  };
  return labels[field] ?? field;
}

function formatChangeValue(value: string): string {
  return value
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\n/g, "\\n");
}

const SECTION_ERROR_GUIDANCE: Partial<
  Record<taskService.TaskSectionError["code"], string>
> = {
  invalid_section: "Choose a section by sectionId or sectionTitle.",
  section_project_required:
    "Choose an existing project before setting a section.",
  section_not_found:
    "Use a sectionId from project_view for the destination project, or pass sectionTitle to create a section.",
  ambiguous_section:
    "Multiple active sections share that title. Choose a sectionId from project_view.",
};

export function createTaskUpdateTool(deps: ToolDeps) {
  return tool({
    description:
      "Update a GTD task's status, description, contexts, priority, due date, blocker reason, project, or section. Move to a section by ID or by title. A new section title creates the section in the destination project.",
    inputSchema: typeboxSchema(Parameters),
    execute: async (args) => {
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

      const existing = (await taskService.getTask(deps.db, taskId)) as
        | (Record<string, unknown> & {
            projectId?: string | null;
            blockerReason?: string | null;
            dueDate?: string | null;
            time?: string | null;
            timezone?: string | null;
          })
        | null;
      if (!existing) {
        return toolErr("not_found", `Task ${taskId} not found.`);
      }
      if (
        isOutsideRecurringTaskScope(
          deps,
          taskId,
          existing.recurrence ?? args.recurrence,
        )
      ) {
        return toolErr("recurring_task_scope", RECURRING_TASK_SCOPE_ERROR);
      }

      const patch: Parameters<typeof taskService.updateTask>[2] = {};
      if (args.status !== undefined) patch.status = args.status;
      if (args.description !== undefined) patch.description = args.description;
      if (args.blockerReason !== undefined)
        patch.blockerReason = args.blockerReason;
      if (args.priority !== undefined) patch.priority = args.priority;
      if (args.contexts !== undefined) patch.contexts = args.contexts;
      if (
        args.dueDate !== undefined ||
        args.time !== undefined ||
        args.timezone !== undefined
      ) {
        const schedule = parseTaskScheduleInput(args, existing, {
          defaultTimezone: deps.userTimezone,
        });
        if (!schedule.ok) return toolErr("invalid_due_date", schedule.error);
        Object.assign(patch, schedule.schedule);
      }
      if (args.recurrence !== undefined) {
        if (args.recurrence) {
          const parsed = parseRecurrenceInput(args.recurrence);
          if (!parsed.ok) return toolErr("invalid_recurrence", parsed.error);
          patch.recurrence = parsed.recurrence;
        } else if (args.status === "done") {
        } else if (existing.recurrence != null) {
          return toolErr(
            "recurrence_locked",
            "Can't clear this task's recurrence — agents aren't allowed to remove a repeat schedule. If the user wants it stopped, ask them to do it in the app (or set a different recurrence rule instead).",
          );
        }
      }
      if (args.assigneeId !== undefined) patch.assigneeId = args.assigneeId;
      if (args.projectId !== undefined) patch.projectId = args.projectId;
      if (args.sectionId !== undefined) patch.sectionId = args.sectionId;
      if (args.sectionTitle !== undefined) patch.sectionTitle = args.sectionTitle;
      if (args.isFocusedToday !== undefined)
        patch.isFocusedToday = args.isFocusedToday;

      if (
        args.status === "blocked" &&
        !patch.blockerReason &&
        !existing.blockerReason
      ) {
        return toolErr(
          "blocker_required",
          "Refusing to set status='blocked' without a blockerReason. Pass blockerReason explaining what unblocks this task.",
        );
      }

      let updated: Record<string, unknown> | null;
      try {
        updated = await taskService.updateTask(deps.db, taskId, patch, {
          actor: "agent",
          agentTaskId: deps.agentTaskId,
        });
      } catch (error) {
        if (error instanceof taskService.TaskSectionError)
          return toolErr(
            error.code,
            SECTION_ERROR_GUIDANCE[error.code] ?? error.message,
          );
        throw error;
      }
      if (!updated) {
        return toolErr("not_found", `Task ${taskId} not found.`);
      }

      await deps.broadcast({ type: "task.updated", task: updated });

      const previousAssigneeId =
        typeof existing.assigneeId === "string" ? existing.assigneeId : null;
      if (
        args.assigneeId !== undefined &&
        args.assigneeId !== previousAssigneeId &&
        args.assigneeId
      ) {
        const assigneeAgent = await agentService.getAgent(
          deps.db,
          args.assigneeId,
        );
        if (!agentService.agentIsRunnable(assigneeAgent?.botConfig)) {
          const actorAgent = await agentService.getAgent(deps.db, deps.agentId);
          await notificationService.createNotification(deps.db, {
            kind: "task_assigned",
            taskId,
            entityId: taskId,
            actorId: deps.agentId,
            payload: {
              agentName: actorAgent?.name ?? "Agent",
              taskTitle: (existing.title as string | undefined) ?? "Task",
              assigneeId: args.assigneeId,
            },
          });

          await deps.broadcast({ type: "notification.changed" });
        }
      }

      const updatedStatus = (updated as { status?: string }).status ?? "";

      let note: string | undefined;
      if (args.status === "done" && updatedStatus === "next") {
        const dueStr =
          describeTaskSchedule(updated as TaskSchedule) ??
          "its next occurrence";
        note = `Done recorded. This is a recurring task, so completing it rolled the schedule forward — it's back in "next", now due ${dueStr}. That is the expected, successful outcome. Do NOT mark it done again.`;
      }

      const changedFields = Object.keys(patch).filter(
        (field) => field !== "sectionId" && field !== "sectionTitle",
      );
      if ((existing.sectionId ?? null) !== (updated.sectionId ?? null))
        changedFields.push("sectionId");
      const payload: TaskUpdateResult = {
        kind: "task_update",
        task: {
          id: taskId,
          title: (updated as { title?: string }).title ?? "",
          status: updatedStatus,
          sectionId:
            typeof updated.sectionId === "string" ? updated.sectionId : null,
        },
        changes: changedFields.map((field) => ({
          field,
          label: labelForField(field),
          before: formatChangeValue(
            formatTaskField(existing as Record<string, unknown>, field),
          ),
          after: formatChangeValue(
            formatTaskField(updated as Record<string, unknown>, field),
          ),
        })),
        ...(note ? { note } : {}),
      };
      return toolOk(payload);
    },
  });
}
