import { Type } from "@sinclair/typebox";
import { tool } from "ai";
import { typeboxSchema } from "./schema";
import * as projectService from "../../services/project";
import * as projectWorkspaceService from "../../services/project-workspace";
import { listProjectSections } from "../../services/section";
import * as taskService from "../../services/task";
import { readAttachments, type AttachmentLite } from "./attachments";
import {
  toolOk,
  toolErr,
  type ProjectViewResult,
} from "@liaoran/shared/agent/tool-results";
import type { ToolDeps } from "./types";

const Parameters = Type.Object({
  projectId: Type.String({
    description:
      "Project UUID. Look one up with `projects_list` if you only have a name.",
  }),

  taskPreviewLimit: Type.Optional(
    Type.Number({
      description:
        "How many tasks to preview per status bucket. Defaults to 5.",
    }),
  ),
});

interface TaskRow {
  id: string;
  title: string;
  status: string;
  archivedAt?: string | Date | null;
  attachments?: unknown;
}

function isOpen(status: string): boolean {
  return status !== "done" && status !== "archived";
}

export function createProjectViewTool(deps: ToolDeps) {
  return tool({
    description:
      "Read a project by ID. Returns its active sections with IDs and titles, project details, task counts and previews, and attachments annotated with their source task IDs.",
    inputSchema: typeboxSchema(Parameters),
    execute: async (args) => {
      const project = (await projectService.getProject(
        deps.db,
        args.projectId,
      )) as {
        id: string;
        name: string;
        description: string | null;
        archivedAt: string | null;
      } | null;
      if (!project) {
        return toolErr("not_found", `Project ${args.projectId} not found.`);
      }

      const [projectDir, tasks, sections] = await Promise.all([
        projectWorkspaceService.resolveProjectDir(deps.db, args.projectId),
        taskService.listTasks(deps.db, {
          projectId: args.projectId,
          includeArchived: true,
        }) as Promise<TaskRow[]>,
        listProjectSections(deps.db, args.projectId),
      ]);

      const open: TaskRow[] = [];
      const done: TaskRow[] = [];
      const archived: TaskRow[] = [];
      for (const t of tasks) {
        if (t.status === "archived" || t.archivedAt) archived.push(t);
        else if (t.status === "done") done.push(t);
        else if (isOpen(t.status)) open.push(t);
      }

      const previewLimit = args.taskPreviewLimit ?? 5;

      const attachments: AttachmentLite[] = [];
      const taskContextById = new Map<string, string>();
      for (const t of tasks) {
        const items = readAttachments(t.attachments);
        for (const a of items) {
          attachments.push(a);
          if (a.id) taskContextById.set(a.id, t.id);
        }
      }

      const seenUri = new Set<string>();
      const unique = attachments.filter((a) => {
        const key = a.uri ?? a.path ?? a.id;
        if (!key) return true;
        if (seenUri.has(key)) return false;
        seenUri.add(key);
        return true;
      });

      return toolOk({
        kind: "project_view",
        project: {
          id: project.id,
          name: project.name,
          description: project.description,
          archived: Boolean(project.archivedAt),
        },
        dir: projectDir,
        sections,
        counts: {
          total: tasks.length,
          open: open.length,
          done: done.length,
          archived: archived.length,
        },
        openPreview: open.slice(0, previewLimit).map((t) => ({
          id: t.id,
          title: t.title,
          status: t.status,
        })),
        donePreview: done.slice(0, previewLimit).map((t) => ({
          id: t.id,
          title: t.title,
          status: t.status,
        })),
        attachments: unique.map((a) => ({
          label: a.title || a.path || a.uri || "(file)",
          taskId: a.id ? taskContextById.get(a.id) : undefined,
        })),
      } satisfies ProjectViewResult);
    },
  });
}
