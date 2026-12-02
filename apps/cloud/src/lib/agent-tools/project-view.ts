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
  type ProjectTaskPreview,
  type ProjectViewResult,
} from "@liaoran/shared/agent/tool-results";
import type { ToolDeps } from "./types";

const DEFAULT_PREVIEW_LIMIT = 5;
const MAX_SECTION_PREVIEW = 5;

const Parameters = Type.Object({
  projectId: Type.String({
    description:
      "Project UUID. Look one up with `projects_list` if you only have a name.",
  }),

  taskPreviewLimit: Type.Optional(
    Type.Number({
      description:
        `Number of tasks to preview per status and per section. Defaults to ${DEFAULT_PREVIEW_LIMIT}. A section preview holds at most ${MAX_SECTION_PREVIEW} tasks. The section list and task counts are returned in full.`,
    }),
  ),
});

interface TaskRow {
  id: string;
  title: string;
  status: string;
  sectionId?: string | null;
  archivedAt?: string | Date | null;
  attachments?: unknown;
}

function taskPreview(task: TaskRow): ProjectTaskPreview {
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    sectionId: task.sectionId ?? null,
  };
}

export function createProjectViewTool(deps: ToolDeps) {
  return tool({
    description:
      `Read a project overview. In data.sections, each active section has an ID, title, total task count across statuses, and up to ${MAX_SECTION_PREVIEW} task previews, with unfinished tasks first. Sections are in board order. Use tasks_list with projectId and sectionId to get more tasks or filter by status or assignee. Also returns project totals and attachments with source task IDs.`,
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

      const previewLimit = args.taskPreviewLimit ?? DEFAULT_PREVIEW_LIMIT;
      const sectionPreviewLimit = Math.min(
        MAX_SECTION_PREVIEW,
        Math.max(0, previewLimit),
      );

      const open: TaskRow[] = [];
      const done: TaskRow[] = [];
      const archived: TaskRow[] = [];
      for (const t of tasks) {
        if (t.status === "archived" || t.archivedAt) archived.push(t);
        else if (t.status === "done") done.push(t);
        else open.push(t);
      }

      const unfinishedFirst = [...open, ...done, ...archived];
      const sectionSummaries = sections.map((section) => {
        const inSection = unfinishedFirst.filter(
          (t) => t.sectionId === section.id,
        );
        return {
          ...section,
          taskCount: inSection.length,
          tasks: inSection.slice(0, sectionPreviewLimit).map(taskPreview),
        };
      });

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
        sections: sectionSummaries,
        counts: {
          total: tasks.length,
          open: open.length,
          done: done.length,
          archived: archived.length,
        },
        openPreview: open.slice(0, previewLimit).map(taskPreview),
        donePreview: done.slice(0, previewLimit).map(taskPreview),
        attachments: unique.map((a) => ({
          label: a.title || a.path || a.uri || "(file)",
          taskId: a.id ? taskContextById.get(a.id) : undefined,
        })),
      } satisfies ProjectViewResult);
    },
  });
}
