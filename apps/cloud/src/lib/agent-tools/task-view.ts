import {
  toolOk,
  toolErr,
  type TaskViewResult,
} from "@liaoran/shared/agent/tool-results";
import { Type } from "@sinclair/typebox";
import { tool } from "ai";
import { typeboxSchema } from "./schema";
import * as commentService from "../../services/comment";
import * as taskService from "../../services/task";
import { readAttachments } from "./attachments";
import type { ToolDeps } from "./types";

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
  time?: string | null;
  timezone?: string | null;
  projectId?: string | null;
  sectionId?: string | null;
  assigneeId?: string | null;
  blockerReason?: string | null;
  blockedBy?: string | null;
  blocks?: string | null;
  description?: string | null;
  recurrence?: unknown;
  attachments?: unknown;
}

export function createTaskViewTool(deps: ToolDeps) {
  return tool({
    description:
      "Read a GTD task by ID. Returns title, status, priority, dates, description, projectId, sectionId, attachments with workspace paths, and recent comments. Open an image or PDF attachment with read to view it. Use project_view for the section title. Defaults to the task you were assigned.",
    inputSchema: typeboxSchema(Parameters),
    execute: async (args) => {
      if (!args.taskId && deps.requireExplicitTaskId) {
        return toolErr(
          "task_id_required",
          "Task ID required. This Liaoran run is not attached to a task; pass taskId explicitly.",
        );
      }
      const taskId = args.taskId ?? deps.taskId;
      if (!taskId) {
        return toolErr(
          "task_id_required",
          "Task ID required. This run has no current task; pass taskId explicitly.",
        );
      }

      const task = (await taskService.getTask(
        deps.db,
        taskId,
      )) as TaskRow | null;
      if (!task) return toolErr("not_found", `Task ${taskId} not found.`);

      const comments = (await commentService.listComments(
        deps.db,
        taskId,
      )) as Array<{
        userId: string;
        text: string;
        createdAt: string | Date;
      }>;
      const recent = comments.slice(-10);
      const authorIds = [...new Set(recent.map((c) => c.userId))];
      const authorNames = new Map(
        await Promise.all(
          authorIds.map(async (userId) => {
            const who = await commentService
              .getUserNameAndBotStatus(deps.db, userId)
              .catch(() => null);
            return [userId, who?.name] as const;
          }),
        ),
      );
      const payloadComments: TaskViewResult["comments"] = recent.map((c) => ({
        author:
          authorNames.get(c.userId) ??
          (c.userId === deps.userId ? deps.userName : null) ??
          c.userId,
        text: c.text,
        createdAt: new Date(c.createdAt).toISOString(),
      }));

      const payload: TaskViewResult = {
        kind: "task_view",
        task: {
          id: task.id,
          title: task.title,
          status: task.status,
          priority: task.priority ?? null,
          energyLevel: task.energyLevel ?? null,
          dueDate: task.dueDate ? new Date(task.dueDate).toISOString() : null,
          time: task.time ?? null,
          timezone: task.timezone ?? null,
          projectId: task.projectId ?? null,
          sectionId: task.sectionId ?? null,
          assigneeId: task.assigneeId ?? null,
          blockerReason: task.blockerReason ?? null,
          blockedBy: task.blockedBy ?? null,
          blocks: task.blocks ?? null,
          description: task.description ?? null,
          recurrence:
            task.recurrence == null ? null : JSON.stringify(task.recurrence),
        },
        attachments: readAttachments(task.attachments),
        commentsTotal: comments.length,
        comments: payloadComments,
      };
      return toolOk(payload);
    },
  });
}
