/**
 * attach_to_task — pin a file the agent just produced (via `write` /
 * `edit`) onto a GTD task's attachment list, so the user sees it under
 * the task's "Files generated" section instead of having to dig through
 * the project's file tree.
 *
 * Why a separate tool and not auto-attach on every write: scratch
 * workspace writes get wiped at run end (worthless as attachments) and
 * agents often write intermediate notes that aren't deliverables. An
 * explicit tool lets the agent flag the actual outputs.
 *
 * De-dup: keyed by (projectId, path). Re-attaching the same file
 * bumps `updatedAt` instead of creating a duplicate row.
 *
 * Requires the run to be bound to a project workspace — scratch files
 * disappear when the run ends, so attaching them is meaningless. The
 * tool returns a clear error if called from scratch.
 */
import { Type, type Static } from "@sinclair/typebox";
import { jsonSchema, tool } from "ai";
import * as taskService from "../../services/task";
import type { ToolDeps } from "./types";

const Parameters = Type.Object({
  path: Type.String({
    description:
      "Absolute path of the file to attach, as written by `write` / `edit`. Must start with `/`. The file must exist in the currently bound project workspace.",
  }),
  taskId: Type.Optional(
    Type.String({
      description:
        "Task UUID to attach to. Defaults to the current task this run was dispatched against.",
    }),
  ),
  title: Type.Optional(
    Type.String({
      description:
        "Display title for the attachment chip. Defaults to the file's basename.",
    }),
  ),
});
type Args = Static<typeof Parameters>;

function basename(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx >= 0 ? path.slice(idx + 1) : path;
}

interface ExistingAttachment {
  id: string;
  kind: "file" | "link";
  title: string;
  uri: string;
  mimeType?: string;
  size?: number;
  projectId?: string;
  path?: string;
  source?: "agent_write" | "manual_upload";
  agentId?: string;
  agentTaskId?: string;
  agentName?: string;
  createdAt?: string;
  updatedAt?: string;
}

function parseExistingAttachments(raw: unknown): ExistingAttachment[] {
  if (Array.isArray(raw)) return raw as ExistingAttachment[];
  if (typeof raw !== "string" || raw.length === 0) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ExistingAttachment[]) : [];
  } catch {
    return [];
  }
}

export function createAttachToTaskTool(deps: ToolDeps) {
  return tool({
    description: [
      "Attach a file the run just produced onto a task's attachments list. The file shows up under the task's 'Files generated' section in the web UI, with a deep-link back to the project workspace.",
      "",
      "Use this for deliverables — the things the user should be able to find from the task itself. Skip it for scratch / intermediate files.",
      "",
      "Requires: the run is currently bound to a project workspace (call `get_current_workspace` to confirm; use `set_workspace` to switch). Scratch files cannot be attached because they're wiped after the run ends.",
      "",
      "Re-attaching the same file bumps its timestamp rather than creating a duplicate.",
    ].join("\n"),
    inputSchema: jsonSchema<Args>(Parameters),
    execute: async (args) => {
      if (!args.path.startsWith("/")) {
        return {
          ok: false as const,
          error: `Path must be absolute and start with '/'. Got: ${JSON.stringify(args.path)}`,
        };
      }

      const taskId = args.taskId ?? deps.taskId;
      if (!taskId) {
        return {
          ok: false as const,
          error:
            "Task ID required. This run has no current task; pass taskId explicitly.",
        };
      }

      const projectId = await deps.workspaceBinding.get();
      if (!projectId) {
        return {
          ok: false as const,
          error:
            "No project workspace bound. attach_to_task only works for files in a project workspace (scratch files get wiped after the run). Call set_workspace(projectId) first, write the file there, then attach.",
        };
      }

      // Verify the file exists in the currently-bound workspace.
      // set_workspace keeps deps.workspace's pointer in sync with
      // workspaceBinding, so we don't need to look up the project DO
      // separately — they're the same DO. If the agent flipped to a
      // different project between writing and attaching, the file
      // won't be in the current workspace and we'll error here, which
      // is the right behavior (attach where you're bound, not where
      // you wrote).
      const exists = await deps.workspace.exists(args.path).catch(() => false);
      if (!exists) {
        return {
          ok: false as const,
          error: `File not found in the currently bound project workspace: ${args.path}. Either write it first, or set_workspace back to the project where it lives before attaching.`,
        };
      }

      const task = (await taskService.getTask(deps.db, taskId)) as
        | { id: string; title: string; attachments?: unknown }
        | null;
      if (!task) {
        return { ok: false as const, error: `Task ${taskId} not found.` };
      }

      const now = new Date().toISOString();
      const title = (args.title ?? basename(args.path)).trim() || basename(args.path);
      const uri = `/projects/${projectId}?file=${encodeURIComponent(args.path)}`;

      const existing = parseExistingAttachments(task.attachments);
      const dupIdx = existing.findIndex(
        (a) => a.projectId === projectId && a.path === args.path,
      );

      let nextAttachments: ExistingAttachment[];
      let action: "created" | "updated";
      if (dupIdx >= 0) {
        const prior = existing[dupIdx];
        nextAttachments = [...existing];
        nextAttachments[dupIdx] = {
          ...prior,
          title,
          uri,
          agentId: deps.agentId,
          agentTaskId: deps.agentTaskId,
          agentName: deps.agentName ?? prior.agentName,
          updatedAt: now,
        };
        action = "updated";
      } else {
        nextAttachments = [
          ...existing,
          {
            id: crypto.randomUUID(),
            kind: "file",
            title,
            uri,
            projectId,
            path: args.path,
            source: "agent_write",
            agentId: deps.agentId,
            agentTaskId: deps.agentTaskId,
            agentName: deps.agentName ?? undefined,
            createdAt: now,
            updatedAt: now,
          },
        ];
        action = "created";
      }

      const updated = await taskService.updateTask(
        deps.db,
        taskId,
        { attachments: nextAttachments },
        { actor: "agent", agentTaskId: deps.agentTaskId },
      );

      // `use-ws.applyRealtimeCacheUpdate` writes the row through the
      // tasks collection directly from the payload — so we need to
      // send the FULL task, not just the id. Matches what routes/tasks
      // and task_update do.
      if (updated) {
        await deps.broadcast({ type: "task.updated", task: updated });
      }

      return {
        ok: true as const,
        action,
        taskId,
        attached: { projectId, path: args.path, title, uri },
      };
    },
  });
}
