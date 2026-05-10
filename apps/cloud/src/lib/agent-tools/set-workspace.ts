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
          "Project UUID to bind subsequent file ops to. Look it up via `projects_list` if you only have a name. Files written here go into the project's shared workspace (durable, visible to the user in the project's Files tab, shared with other agents on the same project).",
      }),
      Type.Null({
        description:
          "Pass null (or an empty string) to switch back to the per-task scratch workspace — the run's private, ephemeral filesystem that gets wiped after the run finishes. Use scratch for intermediate notes or temporary files the user shouldn't see; use a project workspace for deliverables.",
      }),
    ],
    {
      description:
        "Either a project UUID (to bind) or null (to switch back to scratch).",
    },
  ),
});
type SetArgs = Static<typeof SetParameters>;

export function createSetWorkspaceTool(deps: ToolDeps) {
  return tool({
    description: [
      "Bind the built-in file tools (read / write / edit / list / find / grep / delete) to a workspace.",
      "",
      "Two targets:",
      "  • Project workspace — pass a project UUID. Files are durable, shared with other agents on the same project, and visible to the user in the project's Files tab.",
      "  • Per-task scratch — pass null (or an empty string). Files are private to this run and wiped after it ends. Use this for intermediate work, debug dumps, or anything the user shouldn't see persisted.",
      "",
      "Effect is immediate: the next file tool call in this same turn lands in the newly bound workspace. Look up `get_current_workspace` to confirm the active binding any time.",
    ].join("\n"),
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
      "Return the workspace the file tools (read / write / edit / list / find / grep / delete) are currently bound to. Returns `{ bound: null }` for the per-task scratch workspace (the default) or `{ bound: { id, name } }` for a project. Use it when resuming a chat to confirm which project is in scope, or before destructive ops to make sure file ops will land where you expect.",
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
