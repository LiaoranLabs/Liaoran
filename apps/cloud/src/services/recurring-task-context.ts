import { ChecklistItemSchema } from "@liaoran/shared";
import { z } from "zod";
import type { PostgresSql } from "../db/postgres";
import type { tasks } from "../db/schema/tenant";

type TaskRow = typeof tasks.$inferSelect;

function parseContextJson<T>(
  value: string | null,
  schema: z.ZodType<T>,
  field: string,
  limitations: string[],
): T | null {
  if (value === null) return null;
  try {
    return schema.parse(JSON.parse(value));
  } catch {
    limitations.push(`invalid_${field}`);
    return null;
  }
}

/** Read under the same tenant transaction as the schedule and workspace snapshot. */
export async function readRecurringTaskContext(
  store: PostgresSql,
  task: TaskRow,
  limitations: string[],
) {
  const blockedBy = parseContextJson(
    task.blockedBy,
    z.array(z.string()),
    "blocked_by",
    limitations,
  );
  const blocks = parseContextJson(
    task.blocks,
    z.array(z.string()),
    "blocks",
    limitations,
  );
  const checklist = parseContextJson(
    task.checklist,
    z.array(ChecklistItemSchema),
    "checklist",
    limitations,
  );
  const relatedIds = [
    ...new Set(
      [task.parentTaskId, ...(blockedBy ?? []), ...(blocks ?? [])].filter(
        (id): id is string => id !== null,
      ),
    ),
  ];
  const [project] = task.projectId
    ? await store.exec(
        `SELECT id, name, description, status
         FROM projects WHERE id = $1 AND deleted_at IS NULL`,
        task.projectId,
      )
    : [];
  const [section] = task.sectionId
    ? await store.exec(
        `SELECT id, title, description
         FROM sections WHERE id = $1 AND project_id = $2 AND purged_at IS NULL`,
        task.sectionId,
        task.projectId,
      )
    : [];
  const labels = await store.exec(
    `SELECT l.name, l.kind FROM task_labels tl
     JOIN labels l ON l.name = tl.label_name
     WHERE tl.task_id = $1 AND l.deleted_at IS NULL ORDER BY l.kind, l.name`,
    task.id,
  );
  // Include the task's own conversation even when it predates the last run.
  const taskComments = await store.exec(
    `SELECT id, user_id AS "userId", agent_task_id AS "agentTaskId",
            text, created_at AS "createdAt", updated_at AS "updatedAt"
     FROM comments WHERE task_id = $1 ORDER BY created_at, id`,
    task.id,
  );
  // Completed dependencies and subtasks are evidence too, so include terminal statuses.
  const relatedTasks = await store.exec(
    `SELECT id, title, description, status,
            parent_task_id AS "parentTaskId", due_date AS "dueDate",
            assignee_id AS "assigneeId", completed_at AS "completedAt"
     FROM tasks WHERE deleted_at IS NULL AND id <> $1
       AND (id = ANY($2::text[]) OR parent_task_id = $1)
     ORDER BY id`,
    task.id,
    relatedIds,
  );
  const [lastRun] = await store.exec(
    `SELECT id, status, summary, error,
            started_at AS "startedAt", completed_at AS "completedAt"
     FROM agent_tasks WHERE task_id = $1 AND deleted_at IS NULL
     ORDER BY coalesce(completed_at, started_at, created_at) DESC, created_at DESC, id DESC LIMIT 1`,
    task.id,
  );
  return {
    checklist,
    blockedBy,
    blocks,
    project: project ?? null,
    section: section ?? null,
    labels,
    taskComments,
    relatedTasks,
    lastRun: lastRun ?? null,
  };
}
