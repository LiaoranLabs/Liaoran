/**
 * memory_save — persist long-lived agent memory as markdown in the user's
 * shared UserWorkspace under /.liaoran/memory.
 */
import { Type, type Static } from "@sinclair/typebox";
import { jsonSchema, tool } from "ai";
import * as memoryReferenceService from "../../services/memory-reference";
import { resolveToolProject } from "./resolve-project";
import type { ToolDeps } from "./types";

const MemoryKind = Type.Union(
  memoryReferenceService.MEMORY_KINDS.map((kind) => Type.Literal(kind)),
);

const Parameters = Type.Object({
  content: Type.String({
    description:
      "The stable fact, preference, decision, workflow, or pitfall to remember.",
  }),
  title: Type.Optional(
    Type.String({
      description:
        "Human-readable title for the memory file. Keep it short.",
    }),
  ),
  topic: Type.Optional(
    Type.String({
      description:
        "Stable merge key such as project:liaoran:workflow:agent-tools. Same topic updates the existing memory file.",
    }),
  ),
  kind: Type.Optional(MemoryKind),
  projectId: Type.Optional(
    Type.String({
      description:
        "Project UUID. Defaults to the current/source task's project. Required when this run is not attached to a project task.",
    }),
  ),
  sourceTaskId: Type.Optional(
    Type.String({
      description:
        "Task UUID that produced this memory. Defaults to the current task when available.",
    }),
  ),
});
type Args = Static<typeof Parameters>;

export function createMemorySaveTool(deps: ToolDeps) {
  return tool({
    description:
      "Save or update a long-term project memory as markdown under /.liaoran/memory in the user's shared workspace. Use for stable project facts, decisions, workflows, pitfalls, and user preferences worth reusing in future runs. Write title/content in the user's dominant language and keep topic as a stable ASCII slug.",
    inputSchema: jsonSchema<Args>(Parameters),
    execute: async (args) => {
      const project = await resolveToolProject(deps, args);
      if (!project) {
        return "Valid project required. Memory files are project-scoped under /.liaoran/memory/projects/<project-name>; pass projectId or run from a project-bound task.";
      }

      const result = await memoryReferenceService.saveMemoryReference(
        deps.workspace,
        {
          projectId: project.id,
          projectName: project.name,
          content: args.content,
          title: args.title,
          topic: args.topic,
          kind: args.kind,
          sourceTaskId: args.sourceTaskId ?? deps.taskId ?? null,
          agentId: deps.agentId,
          agentTaskId: deps.agentTaskId,
          agentName: deps.agentName,
        },
      );

      const action = result.created ? "Created" : "Updated";
      const archived =
        result.archivedMemories.length > 0
          ? ` Archived ${result.archivedMemories.length} older memory file(s).`
          : "";
      return `${action} memory file ${result.memory.path} (project ${project.name}).${archived}`;
    },
  });
}
