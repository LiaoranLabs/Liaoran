import { sortTasksByKeys } from "@liaoran/shared";
import {
  toolOk,
  type TasksListResult,
} from "@liaoran/shared/agent/tool-results";
import { Type } from "@sinclair/typebox";
import { tool } from "ai";
import { typeboxSchema } from "./schema";
import * as taskService from "../../services/task";
import type { ToolDeps } from "./types";

const Parameters = Type.Object({
  view: Type.Optional(
    Type.Union(
      [Type.Literal("available"), Type.Literal("all"), Type.Literal("inbox")],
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
  sectionId: Type.Optional(
    Type.Union([Type.String(), Type.Null()], {
      description:
        "Filter by a section ID from project_view. Pass null for tasks without a section. Combine with projectId, status, or assigneeId.",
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

export function createTasksListTool(deps: ToolDeps) {
  return tool({
    description:
      "List GTD tasks filtered by status, project, section, or assignee. Use project_view for section IDs and totals, and view='all' to include done and archived tasks. Every row includes projectId and sectionId. A null assigneeId means human-owned. A non-null assigneeId indicates assigned work that another automation should leave alone. Results are newest activity first.",
    inputSchema: typeboxSchema(Parameters),
    execute: async (args) => {
      const limit = Math.min(args.limit ?? DEFAULT_LIMIT, MAX_LIMIT);

      const effectiveStatus =
        args.status ?? (args.view === "inbox" ? "inbox" : undefined);
      const view = effectiveStatus
        ? undefined
        : ((args.view as "available" | "all" | undefined) ?? "available");

      const rows = await taskService.listTasks(deps.db, {
        status: effectiveStatus,
        projectId: args.projectId,
        sectionId: args.sectionId,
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

      const shown = sortTasksByKeys(visibleRows, ["updated", "created"]).slice(
        0,
        limit,
      ) as Array<{
        id: string;
        title: string;
        status: string;
        projectId?: string | null;
        sectionId?: string | null;
        assigneeId?: string | null;
        dueDate?: string | Date | null;
        priority?: string | null;
        blockerReason?: string | null;
        createdAt?: string | Date | null;
        updatedAt?: string | Date | null;
      }>;

      const iso = (v: string | Date | null | undefined) =>
        v ? new Date(v).toISOString() : null;

      const payload: TasksListResult = {
        kind: "tasks_list",
        filters: {
          ...(view ? { view } : {}),
          ...(effectiveStatus ? { status: effectiveStatus } : {}),
          ...(args.projectId ? { projectId: args.projectId } : {}),
          ...(args.sectionId !== undefined ? { sectionId: args.sectionId } : {}),
          ...(args.assigneeId ? { assigneeId: args.assigneeId } : {}),
        },
        total: visibleRows.length,
        tasks: shown.map((t) => ({
          id: t.id,
          title: t.title,
          status: t.status,
          priority: t.priority ?? null,
          dueDate: iso(t.dueDate),
          projectId: t.projectId ?? null,
          sectionId: t.sectionId ?? null,
          assigneeId: t.assigneeId ?? null,
          blockerReason: t.blockerReason ?? null,
          createdAt: iso(t.createdAt),
          updatedAt: iso(t.updatedAt),
        })),
      };
      return toolOk(payload);
    },
  });
}
