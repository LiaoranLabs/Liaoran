/**
 * task_update — cloud port of apps/server/src/ai/tools/task-update/index.ts.
 *
 * DB-only path on the cloud side. Liaoran review-state stamping
 * (gtd-* runs touching a user task) inlines the same eq()/update pattern
 * the server tool uses.
 */
import { eq } from "drizzle-orm";
import { Type } from "@sinclair/typebox";
import * as schema from "../../db/user/schema";
import * as taskService from "../../services/task";
import type { CloudToolDef, ToolCtx } from "./types";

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
      description: "ISO date (YYYY-MM-DD) or null to clear.",
    }),
  ),
  reviewAt: Type.Optional(
    Type.Union([Type.String(), Type.Null()], {
      description:
        "ISO date (YYYY-MM-DD) or null to clear. Used by 'someday' tasks to schedule a future review nudge.",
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
        "Route this task to a public agent (UUID) without dispatching a run. The human dispatches when ready. Pass null to clear. Use project_view to find candidate agents.",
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

function formatStoredContexts(value: unknown): string {
  if (!value) return "(none)";
  try {
    const parsed = JSON.parse(String(value));
    if (Array.isArray(parsed))
      return parsed.length > 0 ? parsed.join(", ") : "(none)";
  } catch {
    // Fall through to the stored representation.
  }
  return String(value);
}

function formatExistingValue(
  task: Record<string, unknown>,
  field: string,
): string {
  if (field === "dueDate" || field === "reviewAt")
    return formatStoredDate(task[field]);
  if (field === "contexts") return formatStoredContexts(task.contexts);
  if (field === "isFocusedToday") return task.isFocusedToday ? "yes" : "no";
  return formatNullable(task[field]);
}

function formatUpdatedValue(
  task: Record<string, unknown>,
  field: string,
): string {
  if (field === "dueDate" || field === "reviewAt")
    return formatStoredDate(task[field]);
  if (field === "contexts") return formatStoredContexts(task.contexts);
  if (field === "isFocusedToday") return task.isFocusedToday ? "yes" : "no";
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
    reviewAt: "Review at",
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

export const taskUpdateTool: CloudToolDef<typeof Parameters> = {
  name: "task_update",
  description:
    "Update a GTD task — status, description, contexts, priority, due date, blocker reason, or move it between projects/sections. Use to mark a task done, move to in_progress, set a blocker, or process inbox items.",
  label: "Task Update",
  category: "gtd",
  parameters: Parameters,
  isReadOnly: false,
  prompt: [
    "Use task_update for the task lifecycle: set status='in_progress' when you start, 'blocked'",
    "with a blockerReason when you need information, 'done' when finished. Update the description",
    "before marking done — that text is the handoff for the next agent or human. Other fields",
    "(contexts, priority, dueDate) are optional refinements you should set during inbox/GTD triage.",
    "Use assigneeId to route a task to a specialist agent — set the agent UUID, the human dispatches the run from the task detail dialog. Don't combine routing with status changes the assignee won't expect.",
  ].join(" "),
  createExecute: (ctx: ToolCtx) => async (_id, args) => {
    if (!args.taskId && ctx.requireExplicitTaskId) {
      return {
        content: [
          {
            type: "text",
            text: "Task ID required. This Liaoran run is not attached to a task; pass taskId explicitly.",
          },
        ],
        details: {},
      };
    }

    const taskId = args.taskId ?? ctx.taskId;
    if (!taskId) {
      return {
        content: [
          {
            type: "text",
            text: "Task ID required. This run has no current task; pass taskId explicitly.",
          },
        ],
        details: {},
      };
    }

    const existing = (await taskService.getTask(ctx.db, taskId)) as
      | (Record<string, unknown> & {
          projectId?: string | null;
          blockerReason?: string | null;
        })
      | null;
    if (!existing) {
      return {
        content: [{ type: "text", text: `Task ${taskId} not found.` }],
        details: {},
      };
    }

    const patch: Parameters<typeof taskService.updateTask>[2] = {};
    if (args.status !== undefined) patch.status = args.status;
    if (args.description !== undefined) patch.description = args.description;
    if (args.blockerReason !== undefined)
      patch.blockerReason = args.blockerReason;
    if (args.priority !== undefined) patch.priority = args.priority;
    if (args.contexts !== undefined) patch.contexts = args.contexts;
    if (args.dueDate !== undefined) {
      patch.dueDate = args.dueDate ? new Date(`${args.dueDate}T00:00:00`) : null;
    }
    if (args.reviewAt !== undefined) {
      patch.reviewAt = args.reviewAt
        ? new Date(`${args.reviewAt}T00:00:00`)
        : null;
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
      return {
        content: [
          {
            type: "text",
            text: "Refusing to set status='blocked' without a blockerReason. Pass blockerReason explaining what unblocks this task.",
          },
        ],
        details: {},
      };
    }

    let updated = (await taskService.updateTask(ctx.db, taskId, patch, {
      actor: "agent",
    })) as Record<string, unknown> | null;
    if (!updated) {
      return {
        content: [{ type: "text", text: `Task ${taskId} not found.` }],
        details: {},
      };
    }

    // Real-time Liaoran review-state stamping: when a gtd-* run touches a
    // user task, stamp liaoranLastRunId / liaoranLastTouchedAt right here
    // so the row appears in the To-review queue (and shows the emerald
    // border) the instant Liaoran patches it. Mirrors the server tool.
    if (ctx.agentTaskKind?.startsWith("gtd-") && ctx.agentTaskId) {
      const now = new Date().toISOString();
      const [stamped] = await ctx.db
        .update(schema.tasks)
        .set({
          liaoranLastRunId: ctx.agentTaskId,
          liaoranLastTouchedAt: now,
          updatedAt: now,
        })
        .where(eq(schema.tasks.id, taskId))
        .returning();
      if (stamped) updated = stamped as Record<string, unknown>;
    }

    await ctx.broadcast({ type: "task.updated", task: updated });

    const changedFields = Object.keys(patch);
    const changeLines = changedFields.map((field) => {
      const before = formatChangeValue(
        formatExistingValue(existing as Record<string, unknown>, field),
      );
      const after = formatChangeValue(
        formatUpdatedValue(updated as Record<string, unknown>, field),
      );
      return `- ${labelForField(field)}: ${before} → ${after}`;
    });

    return {
      content: [
        {
          type: "text",
          text: [
            "# Task updated",
            `id: ${taskId}`,
            `title: ${(updated as { title?: string }).title}`,
            `status: ${(updated as { status?: string }).status}`,
            `changed: ${changedFields.join(", ") || "(none)"}`,
            "",
            "## Changes",
            ...(changeLines.length > 0 ? changeLines : ["- No fields changed."]),
          ].join("\n"),
        },
      ],
      details: {
        taskId,
        status: (updated as { status?: string }).status,
        fields: changedFields,
      },
    };
  },
};
