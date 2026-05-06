/**
 * tasks_list — cloud port of apps/server/src/ai/tools/tasks-list/index.ts.
 *
 * DB-driven; no sandbox usage. Markdown shape mirrors the server's
 * tool exactly so apps/web users see identical output.
 */
import { Type } from "@sinclair/typebox";
import * as taskService from "../../services/task";
import type { CloudToolDef, ToolCtx } from "./types";

const Parameters = Type.Object({
  view: Type.Optional(
    Type.Union(
      [Type.Literal("available"), Type.Literal("all")],
      {
        description:
          "Broad list preset when status is omitted. Use 'available' to list every non-done, non-archived task across projects. Use 'all' to include done and archived tasks too. Default: 'available'.",
        default: "available",
      },
    ),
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
      {
        description:
          "Filter to a single status. Most useful: 'inbox' to triage capture, 'blocked' / 'waiting' for review, 'next' for what's actionable, 'archived' to inspect archived tasks.",
      },
    ),
  ),
  projectId: Type.Optional(
    Type.String({
      description:
        "Filter to one project. Omit to span all projects (and unrouted tasks).",
    }),
  ),
  assigneeId: Type.Optional(
    Type.String({
      description: "Filter to tasks assigned to this user/agent UUID.",
    }),
  ),
  limit: Type.Optional(
    Type.Number({
      description: "Max rows to return. Default 50, capped at 200.",
      minimum: 1,
      maximum: 200,
    }),
  ),
});

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

export const tasksListTool: CloudToolDef<typeof Parameters> = {
  name: "tasks_list",
  description:
    "List GTD tasks across one or all projects, filtered by status / project / assignee. Use to summarize the inbox, drive a weekly review, or find candidate work.",
  label: "Tasks List",
  category: "gtd",
  parameters: Parameters,
  isReadOnly: true,
  prompt: [
    "Use tasks_list when you need a cross-project view — typically inbox processing",
    "(status='inbox'), weekly review (status='blocked' or 'waiting'), or finding the",
    "next actionable items (status='next'). To list all available tasks, call",
    "tasks_list({view: 'available'}); this excludes done and archived tasks. Use",
    "tasks_list({view: 'all'}) only when you need done and archived tasks too. For a",
    "single project, project_view is more compact. For one specific task, task_view",
    "returns full detail including comments.",
  ].join(" "),
  createExecute: (ctx: ToolCtx) => async (_id, args) => {
    const limit = Math.min(args.limit ?? DEFAULT_LIMIT, MAX_LIMIT);
    const view = args.status ? undefined : (args.view ?? "available");

    const rows = await taskService.listTasks(ctx.db, {
      status: args.status,
      projectId: args.projectId,
      assigneeId: args.assigneeId,
      includeArchived: args.status === "archived" || view === "all",
    });
    const visibleRows =
      view === "available"
        ? rows.filter(
            (task: { status: string }) =>
              task.status !== "done" && task.status !== "archived",
          )
        : rows;

    const shown = visibleRows.slice(0, limit);
    const lines: string[] = [];
    const filterParts: string[] = [];
    if (view) filterParts.push(`view=${view}`);
    if (args.status) filterParts.push(`status=${args.status}`);
    if (args.projectId) filterParts.push(`projectId=${args.projectId}`);
    if (args.assigneeId) filterParts.push(`assigneeId=${args.assigneeId}`);
    const filterDesc =
      filterParts.length > 0 ? `(${filterParts.join(", ")})` : "(no filters)";

    lines.push(
      `# Tasks ${filterDesc} — ${shown.length} of ${visibleRows.length} total`,
    );
    if (shown.length === 0) {
      lines.push("");
      lines.push("(no matching tasks)");
    } else {
      for (const t of shown as Array<{
        id: string;
        title: string;
        status: string;
        projectId?: string | null;
        dueDate?: string | Date | null;
        priority?: string | null;
        blockerReason?: string | null;
        createdAt?: string | Date | null;
        updatedAt?: string | Date | null;
      }>) {
        const project = t.projectId ? ` proj:${t.projectId.slice(0, 8)}` : "";
        const due = t.dueDate
          ? ` due:${new Date(t.dueDate).toISOString().slice(0, 10)}`
          : "";
        const priority = t.priority ? ` p:${t.priority}` : "";
        const blocker =
          t.status === "blocked" && t.blockerReason
            ? ` — ${t.blockerReason.slice(0, 80)}`
            : "";
        const created = t.createdAt
          ? ` created:${new Date(t.createdAt).toISOString().slice(0, 10)}`
          : "";
        const updated = t.updatedAt
          ? ` updated:${new Date(t.updatedAt).toISOString().slice(0, 10)}`
          : "";
        lines.push(
          `- [${t.status}] ${t.id} — ${t.title}${project}${due}${priority}${blocker}${created}${updated}`,
        );
      }
      if (visibleRows.length > shown.length) {
        lines.push(
          `… ${visibleRows.length - shown.length} more not shown (raise the limit to see them).`,
        );
      }
    }

    return {
      content: [{ type: "text", text: lines.join("\n") }],
      details: { count: visibleRows.length, shown: shown.length },
    };
  },
};
