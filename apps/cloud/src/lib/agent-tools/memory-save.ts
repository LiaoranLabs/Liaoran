/**
 * memory_save — persist long-lived agent memory as a project reference task.
 *
 * The storage model intentionally reuses GTD primitives: the task stays
 * status="reference" and is placed in the project's "memory" section so
 * the user can review/edit it from the normal kanban surface.
 */
import { Type, type Static } from "@sinclair/typebox";
import { jsonSchema, tool } from "ai";
import * as memoryReferenceService from "../../services/memory-reference";
import { resolveToolProjectId } from "./resolve-project";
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
        "Human-readable title for the memory reference task. Keep it short.",
    }),
  ),
  topic: Type.Optional(
    Type.String({
      description:
        "Stable merge key such as project:liaoran:workflow:agent-tools. Same topic updates the existing memory task.",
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
      "Save or update a long-term memory as a reference task in the project's memory section. Use for stable project facts, decisions, workflows, pitfalls, and user preferences worth reusing in future runs. Write title/content in the user's dominant language and keep topic as a stable ASCII slug.",
    inputSchema: jsonSchema<Args>(Parameters),
    execute: async (args) => {
      const projectId = await resolveToolProjectId(deps, args);
      if (!projectId) {
        return "projectId required. Memory reference tasks live in a project's memory section; pass projectId or run from a project-bound task.";
      }

      const result = await memoryReferenceService.saveMemoryReference(
        deps.db,
        {
          projectId,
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

      await memoryReferenceService.broadcastMemoryReferenceResult(
        deps.broadcast,
        result,
      );

      const action = result.created ? "Created" : "Updated";
      const archived =
        result.archivedTasks.length > 0
          ? ` Archived ${result.archivedTasks.length} older memory reference(s).`
          : "";
      return `${action} memory reference ${result.task?.id} in section "${result.section.title}" (project ${projectId}).${archived}`;
    },
  });
}
