/**
 * memory_save — persist long-lived agent memory as markdown in the user's
 * shared UserWorkspace under /.liaoran/memory.
 */
import { Type } from "@sinclair/typebox";
import { tool } from "ai";
import { toolText } from "@liaoran/shared/agent/tool-results";
import { typeboxSchema } from "./schema";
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

export function createMemorySaveTool(deps: ToolDeps) {
  return tool({
    description:
      "Save or update a long-term memory as markdown under /.liaoran/memory in the user's shared workspace. Use for stable facts, decisions, workflows, pitfalls, and user preferences worth reusing in future runs. Project-bound runs save into the project's memory; without a project (or for facts about the user rather than any project) it goes to the general memory, which every run can recall. Write title/content in the user's dominant language and keep topic as a stable ASCII slug.",
    inputSchema: typeboxSchema(Parameters),
    execute: async (args) => {
      const project = await resolveToolProject(deps, args);
      const scope = project
        ? { projectId: project.id, projectName: project.name }
        : memoryReferenceService.GENERAL_MEMORY_SCOPE;

      const result = await memoryReferenceService.saveMemoryReference(
        deps.workspace,
        {
          projectId: scope.projectId,
          projectName: scope.projectName,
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
      const scopeLabel = project
        ? `project ${project.name}`
        : "general memory";
      return toolText(
        `${action} memory file ${result.memory.path} (${scopeLabel}).${archived}`,
      );
    },
  });
}
