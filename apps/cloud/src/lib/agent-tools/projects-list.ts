/**
 * projects_list — list GTD projects with the directory each one lives
 * in (id, name, dir, description, archived flag). `dir` is the
 * absolute path the user and the agent both see in the shell.
 */
import {
  gtdToModelOutput,
  type ProjectsListResult,
} from "@liaoran/shared/agent/tool-results";
import { Type, type Static } from "@sinclair/typebox";
import { jsonSchema, tool } from "ai";
import { inArray } from "drizzle-orm";
import { projectDirFor } from "../../agent/workspace-paths";
import * as schema from "../../db/user/schema";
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
      "List GTD projects (id, name, dir, description). `dir` is the absolute workspace path the project's files live in — write project deliverables under it. Use this to find the right project to move an inbox task into, or to discover the path to write into.",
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

      // Bulk-load the default workspace `path` for every project in
      // scope. One IN-query instead of N point lookups.
      let dirById = new Map<string, string>();
      if (projects.length > 0) {
        const rows = (await deps.db
          .select({
            projectId: schema.projectWorkspaces.projectId,
            path: schema.projectWorkspaces.path,
            isDefault: schema.projectWorkspaces.isDefault,
          })
          .from(schema.projectWorkspaces)
          .where(
            inArray(
              schema.projectWorkspaces.projectId,
              projects.map((p) => p.id),
            ),
          )) as Array<{
          projectId: string;
          path: string;
          isDefault: number;
        }>;
        // Prefer isDefault=1; first-seen otherwise.
        for (const r of rows) {
          const cur = dirById.get(r.projectId);
          if (!cur || r.isDefault === 1) dirById.set(r.projectId, r.path);
        }
      }

      // Structured result: the UI consumes this payload directly
      // (transcripts carry it as JSON); toModelOutput below renders
      // the legacy markdown for the model, byte-identical.
      const payload: ProjectsListResult = {
        kind: "projects_list",
        includeArchived: args.includeArchived ?? false,
        projects: projects.map((p) => ({
          id: p.id,
          name: p.name,
          // Pinned: every project has a dir — legacy rows override the
          // deterministic /projects/<id> (see resolveProjectDir).
          dir: dirById.get(p.id) ?? projectDirFor(p.id),
          archived: Boolean(p.archivedAt),
          description: p.description,
        })),
      };
      return payload;
    },
    toModelOutput: gtdToModelOutput,
  });
}
