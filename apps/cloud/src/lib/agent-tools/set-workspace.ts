/**
 * set_workspace / get_current_workspace — let an agent bind subsequent
 * file ops to a specific project's ProjectWorkspace DO.
 *
 * Why: agent-chat runs aren't pre-bound to a project. The agent
 * inspects the conversation, picks a project (often via
 * `projects_list`), and calls `set_workspace(projectId)`. The next
 * turn's `beforeTurn` reads the persisted binding and routes Think's
 * built-in file tools (`read` / `write` / `edit` / `list`) at that
 * project's workspace — no `project_*` parallel tool catalog needed.
 *
 * Same-turn semantics: the swap is immediate. Both the in-memory
 * SwitchableWorkspace pointer (which Think's built-in file tools
 * captured at turn start) AND the persisted meta blob get updated.
 * The agent can call set_workspace and immediately follow with
 * read / write / edit / list against the new target.
 */
import { Type, type Static } from "@sinclair/typebox";
import { jsonSchema, tool } from "ai";
import * as projectService from "../../services/project";
import type { ToolDeps } from "./types";

const SetParameters = Type.Object({
  projectId: Type.Union(
    [
      Type.String({
        description:
          "Project UUID to bind subsequent file ops to. Look it up via projects_list first.",
      }),
      Type.Null({
        description:
          "Pass null to unbind and return to the per-task scratch workspace.",
      }),
    ],
    {
      description:
        "Project UUID, or null to clear the binding and fall back to scratch.",
    },
  ),
});
type SetArgs = Static<typeof SetParameters>;

export function createSetWorkspaceTool(deps: ToolDeps) {
  return tool({
    description:
      "Bind subsequent built-in file tools (read / write / edit / list) to a project's shared workspace. Takes effect immediately — the next file tool call in this same turn lands in the new workspace. Pass null to clear and return to the per-task scratch workspace.",
    inputSchema: jsonSchema<SetArgs>(SetParameters),
    execute: async (args) => {
      if (args.projectId === null || args.projectId === "") {
        await deps.workspaceBinding.set(null);
        return {
          ok: true as const,
          bound: null,
          note: "Workspace cleared. Subsequent file ops in this turn land in the per-task scratch workspace.",
        };
      }

      const project = await projectService.getProject(deps.db, args.projectId);
      if (!project) {
        return {
          ok: false as const,
          error: `Project ${args.projectId} not found. Use projects_list to discover valid ids.`,
        };
      }

      await deps.workspaceBinding.set(project.id);
      return {
        ok: true as const,
        bound: { id: project.id, name: project.name },
        note: "Subsequent file ops in this turn land in this project's shared workspace.",
      };
    },
  });
}

const GetParameters = Type.Object({});
type GetArgs = Static<typeof GetParameters>;

export function createGetCurrentWorkspaceTool(deps: ToolDeps) {
  return tool({
    description:
      "Return the project the workspace is currently bound to (or null for per-task scratch). Useful when resuming a chat to confirm which project is in scope.",
    inputSchema: jsonSchema<GetArgs>(GetParameters),
    execute: async () => {
      const projectId = await deps.workspaceBinding.get();
      if (!projectId) {
        return { bound: null };
      }
      const project = await projectService.getProject(deps.db, projectId);
      if (!project) {
        // Stale binding — project was deleted since the chat last ran.
        await deps.workspaceBinding.set(null);
        return {
          bound: null,
          note: `Previous binding to project ${projectId} was cleared because the project no longer exists.`,
        };
      }
      return {
        bound: { id: project.id, name: project.name },
      };
    },
  });
}
