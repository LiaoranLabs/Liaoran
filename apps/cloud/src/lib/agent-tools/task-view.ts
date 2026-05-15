/**
 * task_view — read a single GTD task with its recent comments and
 * attachments.
 */
import { Type, type Static } from "@sinclair/typebox";
import { jsonSchema, tool } from "ai";
import * as commentService from "../../services/comment";
import * as taskService from "../../services/task";
import { formatAttachmentsBlock, readAttachments } from "./attachments";
import type { ToolDeps } from "./types";

const Parameters = Type.Object({
  taskId: Type.Optional(
    Type.String({
      description:
        "Task UUID. If omitted, defaults to the current task you were assigned.",
    }),
  ),
});
type Args = Static<typeof Parameters>;

interface TaskRow {
  id: string;
  title: string;
  status: string;
  priority?: string | null;
  energyLevel?: string | null;
  dueDate?: string | Date | null;
  projectId?: string | null;
  assigneeId?: string | null;
  blockerReason?: string | null;
  blockedBy?: string | null;
  blocks?: string | null;
  description?: string | null;
  attachments?: unknown;
}

function formatTask(task: TaskRow | null): string {
  if (!task) return "Not found.";
  const lines = [
    `# ${task.title}`,
    `id: ${task.id}`,
    `status: ${task.status}`,
  ];
  if (task.priority) lines.push(`priority: ${task.priority}`);
  if (task.energyLevel) lines.push(`energy: ${task.energyLevel}`);
  if (task.dueDate)
    lines.push(`due: ${new Date(task.dueDate).toISOString().slice(0, 10)}`);
  if (task.projectId) lines.push(`project: ${task.projectId}`);
  if (task.assigneeId) lines.push(`assignee: ${task.assigneeId}`);
  if (task.blockerReason) lines.push(`blocker reason: ${task.blockerReason}`);
  if (task.blockedBy) lines.push(`blockedBy: ${task.blockedBy}`);
  if (task.blocks) lines.push(`blocks: ${task.blocks}`);
  if (task.description) {
    lines.push("");
    lines.push("## Description");
    lines.push(task.description);
  }
  return lines.join("\n");
}

export function createTaskViewTool(deps: ToolDeps) {
  return tool({
    description:
      "Read a GTD task by id. Returns title, status, priority, dates, description, attachments (files attached to this task, with their workspace paths), and recent comments. Defaults to the task you were assigned.",
    inputSchema: jsonSchema<Args>(Parameters),
    execute: async (args) => {
      if (!args.taskId && deps.requireExplicitTaskId) {
        return "Task ID required. This Liaoran run is not attached to a task; pass taskId explicitly.";
      }
      const taskId = args.taskId ?? deps.taskId;
      if (!taskId) {
        return "Task ID required. This run has no current task; pass taskId explicitly.";
      }

      const task = (await taskService.getTask(deps.db, taskId)) as
        | TaskRow
        | null;
      if (!task) return `Task ${taskId} not found.`;

      const comments = (await commentService.listComments(
        deps.db,
        taskId,
      )) as Array<{
        userId: string;
        text: string;
        createdAt: string | Date;
      }>;
      const recent = comments.slice(-10);
      const commentLines: string[] = [];
      if (recent.length > 0) {
        commentLines.push("");
        commentLines.push(
          `## Comments (${comments.length} total, showing latest ${recent.length})`,
        );
        for (const c of recent) {
          const who = await commentService
            .getUserNameAndBotStatus(deps.db, c.userId)
            .catch(() => null);
          // getUserNameAndBotStatus only resolves agents (per-user DB
          // has no users table). For the workspace owner's userId,
          // fall back to the pre-resolved deps.userName; only if both
          // miss do we leak the bare UUID.
          const author =
            who?.name ??
            (c.userId === deps.userId ? deps.userName : null) ??
            c.userId;
          const ts = new Date(c.createdAt)
            .toISOString()
            .replace("T", " ")
            .slice(0, 16);
          commentLines.push(`- [${ts}] ${author}: ${c.text}`);
        }
      }

      const attachments = readAttachments(task.attachments);
      const attachmentsBlock = formatAttachmentsBlock(attachments);

      return `${formatTask(task)}${attachmentsBlock}${commentLines.join("\n")}`;
    },
  });
}
