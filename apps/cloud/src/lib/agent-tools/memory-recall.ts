/**
 * memory_recall — read project memory markdown from the user's shared
 * UserWorkspace under /.liaoran/memory.
 */
import { Type } from "@sinclair/typebox";
import { tool } from "ai";
import { toolText } from "@liaoran/shared/agent/tool-results";
import { typeboxSchema } from "./schema";
import * as memoryReferenceService from "../../services/memory-reference";
import { resolveToolProject } from "./resolve-project";
import type { ToolDeps } from "./types";

const Parameters = Type.Object({
  query: Type.Optional(
    Type.String({
      description:
        "Space-separated keywords, topic, file/module name, or concept to search for. Prefer short keywords over full sentences.",
    }),
  ),
  projectId: Type.Optional(
    Type.String({
      description:
        "Project UUID. Defaults to the current/source task's project. Without one, only the general (projectless) memory is searched.",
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

export function createMemoryRecallTool(deps: ToolDeps) {
  return tool({
    description:
      "Recall long-term memory from markdown files under /.liaoran/memory in the user's shared workspace. Searches the current project's memory (when the run has one) plus the general projectless memory. Use before making assumptions about project conventions, prior decisions, pitfalls, or user preferences. When the query matches nothing, the most recent memories are returned instead — judge their relevance yourself.",
    inputSchema: typeboxSchema(Parameters),
    execute: async (args) => {
      const project = await resolveToolProject(deps, args);
      const scopes = project
        ? [
            { projectId: project.id, projectName: project.name },
            memoryReferenceService.GENERAL_MEMORY_SCOPE,
          ]
        : [memoryReferenceService.GENERAL_MEMORY_SCOPE];

      const rows = await memoryReferenceService.recallMemories(
        deps.workspace,
        {
          scopes,
          query: args.query,
          limit: args.limit,
        },
      );
      return toolText(memoryReferenceService.formatMemoryReferences(rows));
    },
  });
}
