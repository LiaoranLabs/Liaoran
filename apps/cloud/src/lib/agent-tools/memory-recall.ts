/**
 * memory_recall — read project memory reference tasks.
 */
import { Type, type Static } from "@sinclair/typebox";
import { jsonSchema, tool } from "ai";
import * as memoryReferenceService from "../../services/memory-reference";
import { resolveToolProjectId } from "./resolve-project";
import type { ToolDeps } from "./types";

const Parameters = Type.Object({
  query: Type.Optional(
    Type.String({
      description:
        "Keywords, topic, file/module name, or concept to search in project memory.",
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
      description: "Max memory references to return. Default 8, capped at 20.",
      minimum: 1,
      maximum: 20,
    }),
  ),
});
type Args = Static<typeof Parameters>;

export function createMemoryRecallTool(deps: ToolDeps) {
  return tool({
    description:
      "Recall long-term project memory from reference tasks in the project's memory section. Use before making assumptions about project conventions, prior decisions, pitfalls, or user preferences.",
    inputSchema: jsonSchema<Args>(Parameters),
    execute: async (args) => {
      const projectId = await resolveToolProjectId(deps, args);
      if (!projectId) {
        return "projectId required. Memory references are project-scoped; pass projectId or run from a project-bound task.";
      }

      const rows = await memoryReferenceService.recallMemoryReferences(
        deps.db,
        {
          projectId,
          query: args.query,
          limit: args.limit,
        },
      );
      return memoryReferenceService.formatMemoryReferences(rows);
    },
  });
}
