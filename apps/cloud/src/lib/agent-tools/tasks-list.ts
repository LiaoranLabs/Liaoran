/**
 * tasks_list — list GTD tasks with status / project / assignee filters.
 */
import { Type, type Static } from "@sinclair/typebox";
import { jsonSchema, tool } from "ai";
import * as taskService from "../../services/task";
import type { ToolDeps } from "./types";

const Parameters = Type.Object({
  view: Type.Optional(
    Type.Union(
      [
        Type.Literal("available"),
        Type.Literal("all"),
        Type.Literal("inbox"),
      ],
      {
        description:
          "Broad list preset when status is omitted. 'available' lists every non-done, non-archived task; 'all' includes done and archived; 'inbox' is sugar for status='inbox' (the triage queue). Default: 'available'.",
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
          "Filter to a single status. 'inbox' for triage, 'blocked'/'waiting' for review, 'next' for actionable.",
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
type Args = Static<typeof Parameters>;

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

export function createTasksListTool(deps: ToolDeps) {
  return tool({
    description:
      "List GTD tasks across one or all projects, filtered by status / project / assignee. Use to summarize the inbox, drive a weekly review, or find candidate work.",
    inputSchema: jsonSchema<Args>(Parameters),
    execute: async (args) => {
      const limit = Math.min(args.limit ?? DEFAULT_LIMIT, MAX_LIMIT);

      // view="inbox" is sugar — normalize it into status before deciding
      // the effective preset. Explicit `status` always wins.
      const effectiveStatus =
        args.status ?? (args.view === "inbox" ? "inbox" : undefined);
      const view = effectiveStatus
        ? undefined
        : ((args.view as "available" | "all" | undefined) ?? "available");

      const rows = await taskService.listTasks(deps.db, {
        status: effectiveStatus,
        projectId: args.projectId,
        assigneeId: args.assigneeId,
        includeArchived: effectiveStatus === "archived" || view === "all",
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
      if (effectiveStatus) filterParts.push(`status=${effectiveStatus}`);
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

      return lines.join("\n");
    },
  });
}
