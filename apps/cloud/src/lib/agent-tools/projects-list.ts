/**
 * projects_list — cloud port of apps/server/src/ai/tools/projects-list/index.ts.
 *
 * Per-user D1 means there's no membership filter — listUserProjects
 * already returns every project in this user's DB.
 */
import { Type } from "@sinclair/typebox";
import * as projectService from "../../services/project";
import type { CloudToolDef, ToolCtx } from "./types";

const Parameters = Type.Object({
  includeArchived: Type.Optional(
    Type.Boolean({
      description:
        "Include archived projects. Default false — usually you want active projects only.",
    }),
  ),
});

export const projectsListTool: CloudToolDef<typeof Parameters> = {
  name: "projects_list",
  description:
    "List GTD projects (id, name, description, area). Use to find the right project to move an inbox task into, or to get project IDs for project_view.",
  label: "Projects List",
  category: "gtd",
  parameters: Parameters,
  isReadOnly: true,
  prompt: [
    "Use projects_list during inbox processing — pair it with task_update(projectId)",
    "to route a captured task to the correct project. For full task context inside a",
    "project, follow up with project_view.",
  ].join(" "),
  createExecute: (ctx: ToolCtx) => async (_id, args) => {
    const projects = (await projectService.listUserProjects(ctx.db, {
      includeArchived: args.includeArchived ?? false,
    })) as Array<{
      id: string;
      name: string;
      description: string | null;
      archivedAt: string | null;
    }>;

    const lines: string[] = [
      `# Projects (${projects.length}${args.includeArchived ? " incl. archived" : ""})`,
    ];
    if (projects.length === 0) {
      lines.push("");
      lines.push("(no projects)");
    } else {
      for (const p of projects) {
        const archived = p.archivedAt ? " [archived]" : "";
        const desc = p.description ? ` — ${p.description.slice(0, 80)}` : "";
        lines.push(`- ${p.id} — ${p.name}${archived}${desc}`);
      }
    }

    return {
      content: [{ type: "text", text: lines.join("\n") }],
      details: { count: projects.length },
    };
  },
};
