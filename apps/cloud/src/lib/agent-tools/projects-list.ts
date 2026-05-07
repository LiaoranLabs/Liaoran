/**
 * projects_list — list GTD projects (id, name, description, archived flag).
 */
import { Type, type Static } from "@sinclair/typebox";
import { jsonSchema, tool } from "ai";
import * as projectService from "../../services/project";
import type { ToolDeps } from "./types";

const Parameters = Type.Object({
  includeArchived: Type.Optional(
    Type.Boolean({
      description:
        "Include archived projects. Default false — usually you want active projects only.",
    }),
  ),
});
type Args = Static<typeof Parameters>;

export function createProjectsListTool(deps: ToolDeps) {
  return tool({
    description:
      "List GTD projects (id, name, description). Use to find the right project to move an inbox task into.",
    inputSchema: jsonSchema<Args>(Parameters),
    execute: async (args) => {
      const projects = (await projectService.listUserProjects(deps.db, {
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

      return lines.join("\n");
    },
  });
}
