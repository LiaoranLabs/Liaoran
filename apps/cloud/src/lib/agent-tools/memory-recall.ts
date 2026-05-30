/**
 * memory_recall — read project memory markdown from the user's shared
 * UserWorkspace under /.liaoran/memory.
 */
import { Type, type Static } from "@sinclair/typebox";
import { jsonSchema, tool } from "ai";
import * as memoryReferenceService from "../../services/memory-reference";
import { resolveToolProject } from "./resolve-project";
import type { ToolDeps } from "./types";

const Parameters = Type.Object({
  query: Type.Optional(
    Type.String({
      description:
        "Keywords, topic, file/module name, or concept to search in project memory files.",
    }),
  ),
  projectId: Type.Optional(
    Type.String({
      description:
        "Project UUID. Defaults to the current/source task's project. Required when this run is not attached to a project task.",
    }),
  ),
  sourceTaskId: Type.Optional(
    Type.String({
      description:
        "Task UUID whose project should be used. Defaults to the current task when available.",
    }),
  ),
  limit: Type.Optional(
    Type.Number({
      description: "Max memory files to return. Default 8, capped at 20.",
      minimum: 1,
      maximum: 20,
    }),
  ),
});
type Args = Static<typeof Parameters>;

export function createMemoryRecallTool(deps: ToolDeps) {
  return tool({
    description:
      "Recall long-term project memory from markdown files under /.liaoran/memory in the user's shared workspace. Use before making assumptions about project conventions, prior decisions, pitfalls, or user preferences.",
    inputSchema: jsonSchema<Args>(Parameters),
    execute: async (args) => {
      const project = await resolveToolProject(deps, args);
      if (!project) {
        return "Valid project required. Memory files are project-scoped; pass projectId or run from a project-bound task.";
      }

      const rows = await memoryReferenceService.recallMemoryReferences(
        deps.workspace,
        {
          projectId: project.id,
          projectName: project.name,
          query: args.query,
          limit: args.limit,
        },
      );
      return memoryReferenceService.formatMemoryReferences(rows);
    },
  });
}
