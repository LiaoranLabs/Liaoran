/**
 * task_update — update GTD task fields. The task service stamps the
 * review-state on every agent write (via `actor: "agent"` +
 * `agentTaskId`), so the To-review queue picks the row up
 * immediately regardless of run kind.
 */
import { Type } from "@sinclair/typebox";
import type { Label } from "@liaoran/shared";
import {
  toolOk,
  toolErr,
  type TaskUpdateResult,
} from "@liaoran/shared/agent/tool-results";
import { contextNamesFromLabels } from "@liaoran/shared/util/label-kind";
import { tool } from "ai";
import { typeboxSchema } from "./schema";
import {
  DUE_DATE_INPUT_DESCRIPTION,
  parseDueDateInput,
} from "./due-date-input";
import { RecurrenceInput, parseRecurrenceInput } from "./recurrence-input";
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
        "Move the task into a kanban section within its project (or null to detach).",
    }),
  ),
  assigneeId: Type.Optional(
    Type.Union([Type.String(), Type.Null()], {
      description:
        "Route this task to a public agent (UUID) without dispatching a run. Pass null to clear.",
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

function formatStoredDate(value: unknown): string {
  if (value === undefined || value === null || value === "") return "(none)";
  return new Date(String(value)).toISOString().slice(0, 10);
}

function formatTaskField(
  task: Record<string, unknown>,
  field: string,
): string {
  if (field === "dueDate") return formatStoredDate(task[field]);
  if (field === "contexts") {
    return formatNullable(contextNamesFromLabels(task.labels as Label[] | undefined));
  }
  if (field === "isFocusedToday") return task.isFocusedToday ? "yes" : "no";
  if (field === "recurrence") {
    // recurrence is an object — formatNullable would String() it into
    // "[object Object]". Serialize it so the change reads meaningfully.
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

export function createTaskUpdateTool(deps: ToolDeps) {
  return tool({
    description:
      "Update a GTD task — status, description, contexts, priority, due date, blocker reason, or move it between projects/sections. Use to mark a task done, move to in_progress, set a blocker, or process inbox items.",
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
          })
        | null;
      if (!existing) {
        return toolErr("not_found", `Task ${taskId} not found.`);
      }

      const patch: Parameters<typeof taskService.updateTask>[2] = {};
      if (args.status !== undefined) patch.status = args.status;
      if (args.description !== undefined) patch.description = args.description;
      if (args.blockerReason !== undefined)
        patch.blockerReason = args.blockerReason;
      if (args.priority !== undefined) patch.priority = args.priority;
      if (args.contexts !== undefined) patch.contexts = args.contexts;
      if (args.dueDate !== undefined) {
        if (args.dueDate) {
          const parsed = parseDueDateInput(args.dueDate);
          if (!parsed.ok) return toolErr("invalid_due_date", parsed.error);
          patch.dueDate = parsed.date;
        } else {
          patch.dueDate = null;
        }
      }
      if (args.recurrence !== undefined) {
        if (args.recurrence) {
          const parsed = parseRecurrenceInput(args.recurrence);
          if (!parsed.ok) return toolErr("invalid_recurrence", parsed.error);
          patch.recurrence = parsed.recurrence;
        } else if (args.status === "done") {
          // Marking a recurring task done means "roll to the next
          // occurrence" — updateTask's recurring bump does that only when
          // recurrence is left untouched. Agents routinely tack a stray
          // `recurrence: null` onto a done-mark (task_view didn't used to
          // show them the recurrence, so they guessed null), which both
          // wipes the schedule AND suppresses the roll. Drop the clear
          // and let the roll happen.
        } else if (existing.recurrence != null) {
          // Removing a repeat schedule is a destructive change the user
          // must own — agents don't get to do it unilaterally (they can
          // still set or change a rule). Refuse and route to the user.
          return toolErr(
            "recurrence_locked",
            "Can't clear this task's recurrence — agents aren't allowed to remove a repeat schedule. If the user wants it stopped, ask them to do it in the app (or set a different recurrence rule instead).",
          );
        }
        // else: no existing recurrence → nothing to clear; skip silently.
      }
      if (args.assigneeId !== undefined) patch.assigneeId = args.assigneeId;
      if (args.projectId !== undefined) patch.projectId = args.projectId;
      if (args.sectionId !== undefined) patch.sectionId = args.sectionId;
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

      const updated = (await taskService.updateTask(deps.db, taskId, patch, {
        actor: "agent",
        agentTaskId: deps.agentTaskId,
      })) as Record<string, unknown> | null;
      if (!updated) {
        return toolErr("not_found", `Task ${taskId} not found.`);
      }

      await deps.broadcast({ type: "task.updated", task: updated });

      // Emit a `task_assigned` notification when an agent reassigns a
      // task to a non-agent (i.e. the human owner). Skip self-loops
      // (agent → same agent) and assignments TO another agent — those
      // aren't notifications the human cares about.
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
          // Notifications are HTTP-served — bells refresh on this
          // signal, not on the task.updated broadcast above.
          await deps.broadcast({ type: "notification.changed" });
        }
      }

      const updatedStatus = (updated as { status?: string }).status ?? "";
      // A done-mark that came back "next" means updateTask's recurring
      // bump rolled the task to its next occurrence. The raw change reads
      // "status next→next" (a no-op), which makes agents retry and each
      // retry advances the schedule — so spell out what happened.
      let note: string | undefined;
      if (args.status === "done" && updatedStatus === "next") {
        const due = (updated as { dueDate?: string | Date | null }).dueDate;
        const dueStr = due
          ? new Date(due).toISOString()
          : "its next occurrence";
        note = `Done recorded. This is a recurring task, so completing it rolled the schedule forward — it's back in "next", now due ${dueStr}. That is the expected, successful outcome. Do NOT mark it done again.`;
      }

      const changedFields = Object.keys(patch);
      const payload: TaskUpdateResult = {
        kind: "task_update",
        task: {
          id: taskId,
          title: (updated as { title?: string }).title ?? "",
          status: updatedStatus,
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
