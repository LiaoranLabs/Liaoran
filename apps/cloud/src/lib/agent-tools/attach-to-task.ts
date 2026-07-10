/**
 * attach_to_task — pin a file the agent just produced (via `write` /
 * `edit`) onto a GTD task's attachment list, so the user sees it
 * under the task's "Files generated" section instead of having to
 * dig through the workspace tree.
 *
 * Agents write with absolute paths into the unified workspace. The
 * tool expects a path under `/projects/<task's-project-slug>/` so
 * attached files are reachable from the project's file tab. If the
 * task has no project binding, the tool errors with a clear message —
 * assign the task to a project first.
 *
 * De-dup: keyed by (projectId, path). Re-attaching the same file
 * bumps `updatedAt` instead of creating a duplicate row.
 */
import { Type, type Static } from "@sinclair/typebox";
import { jsonSchema, tool } from "ai";
import * as projectWorkspaceService from "../../services/project-workspace";
import * as taskService from "../../services/task";
import { withTrailingSlash } from "../../agent/workspace-paths";
import type { ToolDeps } from "./types";

const Parameters = Type.Object({
  path: Type.String({
    description:
      "Absolute path of the file to attach. Must live inside the task's project workspace directory — look that path up via projects_list or project_view (it's the project's `dir`).",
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
      "Use this for deliverables — the things the user should be able to find from the task itself. Skip it for intermediate / scratch files.",
      "",
      "The task must be assigned to a project (task.projectId must be set). The path must be absolute and live inside the project's workspace directory (look it up via projects_list — each project has a `dir` field). WORKSPACE paths only — sandbox container files cannot be attached directly: sandbox_cp them into the project's workspace directory first, then attach the workspace copy.",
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

      const task = (await taskService.getTask(deps.db, taskId)) as
        | {
            id: string;
            title: string;
            projectId: string | null;
            attachments?: unknown;
          }
        | null;
      if (!task) {
        return { ok: false as const, error: `Task ${taskId} not found.` };
      }

      if (!task.projectId) {
        return {
          ok: false as const,
          error:
            "Task has no project binding. Assign the task to a project before attaching files (call task_update with projectId, or have the user move it from Inbox).",
        };
      }

      // The project's pinned workspace directory — that's the prefix
      // the path must live under. Resolves for every project.
      const projectDir = await projectWorkspaceService.resolveProjectDir(
        deps.db,
        task.projectId,
      );
      const expectedPrefix = withTrailingSlash(projectDir);
      if (!args.path.startsWith(expectedPrefix)) {
        return {
          ok: false as const,
          error: `Attached files must live under ${expectedPrefix}. Got: ${args.path}. Either write the file under that prefix and re-attach, or move the task to the project where the file already lives.`,
        };
      }

      const projectId = task.projectId;

      // Verify the file exists in the user workspace. deps.workspace
      // is the user-DO stub (no scoping after the refactor), so we
      // call exists with the absolute path directly.
      const exists = await deps.workspace.exists(args.path).catch(() => false);
      if (!exists) {
        return {
          ok: false as const,
          error: `File not found in your workspace: ${args.path}. Write it first, or check the path is correct. If it's a sandbox container file, sandbox_cp it into the project's workspace directory first.`,
        };
      }

      const now = new Date().toISOString();
      const title =
        (args.title ?? basename(args.path)).trim() || basename(args.path);
      // Workspace viewer deep link (args.path is workspace-absolute).
      // `/projects/<id>?file=…` was dead — no page ever consumed `file`.
      const uri = `/workspace?path=${encodeURIComponent(args.path)}`;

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
