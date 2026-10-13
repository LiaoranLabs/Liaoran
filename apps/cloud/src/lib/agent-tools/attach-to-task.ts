import { Type } from "@sinclair/typebox";
import { tool } from "ai";
import { toolOk, toolErr } from "@liaoran/shared/agent/tool-results";
import { typeboxSchema } from "./schema";
import * as projectWorkspaceService from "../../services/project-workspace";
import * as taskService from "../../services/task";
import { withTrailingSlash } from "../../agent/workspace-paths";
import type { ToolDeps } from "./types";
import {
  isOutsideRecurringTaskScope,
  RECURRING_TASK_SCOPE_ERROR,
} from "./recurring-task-scope";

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
      "Use this for every deliverable — the things the user should be able to find from the task itself — right after writing it, and again after editing it. Skip it for intermediate / scratch files.",
      "",
      "The task must be assigned to a project (task.projectId must be set). The path must be absolute and live inside the project's workspace directory (look it up via projects_list — each project has a `dir` field). WORKSPACE paths only — sandbox container files cannot be attached directly: sandbox_cp them into the project's workspace directory first, then attach the workspace copy.",
      "",
      "Re-attaching the same file bumps its timestamp rather than creating a duplicate.",
    ].join("\n"),
    inputSchema: typeboxSchema(Parameters),
    execute: async (args) => {
      if (!args.path.startsWith("/")) {
        return toolErr(
          "invalid_path",
          `Path must be absolute and start with '/'. Got: ${JSON.stringify(args.path)}`,
        );
      }

      const taskId = args.taskId ?? deps.taskId;
      if (!taskId) {
        return toolErr(
          "task_id_required",
          "Task ID required. This run has no current task; pass taskId explicitly.",
        );
      }

      const task = (await taskService.getTask(deps.db, taskId)) as {
        id: string;
        title: string;
        projectId: string | null;
        recurrence?: unknown;
        attachments?: unknown;
      } | null;
      if (!task) {
        return toolErr("not_found", `Task ${taskId} not found.`);
      }
      if (isOutsideRecurringTaskScope(deps, taskId, task.recurrence)) {
        return toolErr("recurring_task_scope", RECURRING_TASK_SCOPE_ERROR);
      }

      if (!task.projectId) {
        return toolErr(
          "no_project",
          "Task has no project binding. Assign the task to a project before attaching files (call task_update with projectId, or have the user move it from Inbox).",
        );
      }

      const projectDir = await projectWorkspaceService.resolveProjectDir(
        deps.db,
        task.projectId,
      );
      const expectedPrefix = withTrailingSlash(projectDir);
      if (!args.path.startsWith(expectedPrefix)) {
        return toolErr(
          "path_outside_project",
          `Attached files must live under ${expectedPrefix}. Got: ${args.path}. Either write the file under that prefix and re-attach, or move the task to the project where the file already lives.`,
        );
      }

      const projectId = task.projectId;

      const exists = await deps.workspace.exists(args.path).catch(() => false);
      if (!exists) {
        return toolErr(
          "file_not_found",
          `File not found in your workspace: ${args.path}. Write it first, or check the path is correct. If it's a sandbox container file, sandbox_cp it into the project's workspace directory first.`,
        );
      }

      const now = new Date().toISOString();
      const title =
        (args.title ?? basename(args.path)).trim() || basename(args.path);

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

      if (updated) {
        await deps.broadcast({ type: "task.updated", task: updated });
      }

      return toolOk({
        action,
        taskId,
        attached: { projectId, path: args.path, title, uri },
      });
    },
  });
}
