/**
 * task_view — cloud port of apps/server/src/ai/tools/task-view/index.ts.
 *
 * DB-only. Output markdown matches the server tool exactly.
 */
import { Type } from "@sinclair/typebox";
import * as commentService from "../../services/comment";
import * as taskService from "../../services/task";
import type { CloudToolDef, ToolCtx } from "./types";

const Parameters = Type.Object({
  taskId: Type.Optional(
    Type.String({
      description:
        "Task UUID. If omitted, defaults to the current task you were assigned.",
    }),
  ),
});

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

export const taskViewTool: CloudToolDef<typeof Parameters> = {
  name: "task_view",
  description:
    "Read a GTD task by id. Returns title, status, priority, dates, description, and recent comments. Defaults to the task you were assigned.",
  label: "Task View",
  category: "gtd",
  parameters: Parameters,
  isReadOnly: true,
  prompt: [
    "Use task_view when you need details about another task — for example, to read a",
    "blocker's description, see comments on a sibling task, or confirm what was handed off",
    "by a completed dependency. Without arguments it returns the current task.",
  ].join(" "),
  createExecute: (ctx: ToolCtx) => async (_id, args) => {
    if (!args.taskId && ctx.requireExplicitTaskId) {
      return {
        content: [
          {
            type: "text",
            text: "Task ID required. This Liaoran run is not attached to a task; pass taskId explicitly.",
          },
        ],
        details: {},
      };
    }
    const taskId = args.taskId ?? ctx.taskId;
    if (!taskId) {
      return {
        content: [
          {
            type: "text",
            text: "Task ID required. This run has no current task; pass taskId explicitly.",
          },
        ],
        details: {},
      };
    }

    const task = (await taskService.getTask(ctx.db, taskId)) as TaskRow | null;
    if (!task) {
      return {
        content: [{ type: "text", text: `Task ${taskId} not found.` }],
        details: {},
      };
    }

    const comments = (await commentService.listComments(ctx.db, taskId)) as Array<{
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
          .getUserNameAndBotStatus(ctx.db, c.userId)
          .catch(() => null);
        const author = who?.name ?? c.userId;
        const ts = new Date(c.createdAt)
          .toISOString()
          .replace("T", " ")
          .slice(0, 16);
        commentLines.push(`- [${ts}] ${author}: ${c.text}`);
      }
    }

    return {
      content: [
        {
          type: "text",
          text: `${formatTask(task)}${commentLines.join("\n")}`,
        },
      ],
      details: { taskId, status: task.status },
    };
  },
};
