import {
  TEAM_TASK_UPDATE_KIND,
  type TaskSyncRow,
  type TeamTaskUpdatePayload,
} from "@liaoran/shared";
import type { PostgresSql } from "../db/postgres";
import { canonicalSha256 } from "../lib/hash";

const PREVIEW_LENGTH = 180;

type TaskFields = {
  status: string;
  dueDate: string | null;
  assigneeId: string | null;
};

type TextSnapshot = { text: string; hash?: string };
type TextChange = [TextSnapshot, TextSnapshot];

type TaskUpdate = {
  before: TaskFields;
  after: TaskFields;
  taskTitle: string;
  title?: TextChange;
  description?: TextChange;
};

export interface TeamTaskActivity {
  updates: Map<string, TaskUpdate>;
  comments: Map<string, { taskId: string; text: string }>;
}

function taskFields(task: TaskSyncRow): TaskFields {
  return {
    status: task.status ?? "inbox",
    dueDate: task.dueDate,
    assigneeId: task.assigneeId,
  };
}

function teamTaskPreview(text: string): string {
  let oneLine = "";
  for (const [word] of text.matchAll(/\S+/g)) {
    oneLine += oneLine ? ` ${word}` : word;
    if (oneLine.length > PREVIEW_LENGTH) break;
  }
  if (oneLine.length <= PREVIEW_LENGTH) return oneLine;
  return `${oneLine.slice(0, PREVIEW_LENGTH).replace(/[\uD800-\uDBFF]$/u, "")}…`;
}

async function textSnapshot(text: string): Promise<TextSnapshot> {
  return text.length <= PREVIEW_LENGTH
    ? { text }
    : { text: teamTaskPreview(text), hash: await canonicalSha256(text) };
}

async function trackTextChange(
  existing: TextChange | undefined,
  previous: string,
  current: string,
): Promise<TextChange | undefined> {
  if (previous === current) return existing;
  const before = existing?.[0] ?? await textSnapshot(previous);
  const after = await textSnapshot(current);
  return before.text === after.text && before.hash === after.hash ? undefined : [before, after];
}

export async function trackTeamTaskUpdate(
  updates: TeamTaskActivity["updates"],
  previous: TaskSyncRow,
  current: TaskSyncRow,
): Promise<void> {
  if (current.deletedAt || current.purgedAt) {
    updates.delete(current.id);
    return;
  }
  const existing = updates.get(current.id);
  const before = existing?.before ?? taskFields(previous);
  const after = taskFields(current);
  const [title, description] = await Promise.all([
    trackTextChange(existing?.title, previous.title, current.title),
    trackTextChange(existing?.description, previous.description ?? "", current.description ?? ""),
  ]);
  if (
    !title && !description && before.status === after.status &&
    before.dueDate === after.dueDate && before.assigneeId === after.assigneeId
  ) {
    updates.delete(current.id);
    return;
  }
  updates.set(current.id, { before, after, taskTitle: teamTaskPreview(current.title), title, description });
}

const changed = <T>(from: T, to: T): [T, T] | undefined =>
  from === to ? undefined : [from, to];

export type TeamTaskContext = TeamTaskActivity & {
  actorId: string;
  spaceId: string;
  spaceName: string;
};

export async function writeTeamTaskNotifications(
  sql: PostgresSql,
  { actorId, spaceId, spaceName, updates, comments }: TeamTaskContext,
): Promise<string[]> {
  const commentsByTask = new Map(
    [...comments.values()].map(({ taskId, text }) => [taskId, teamTaskPreview(text)]),
  );
  const taskIds = [...new Set([...updates.keys(), ...commentsByTask.keys()])];
  if (!taskIds.length) return [];
  const tasks = await sql.exec<TaskFields & {
    id: string;
    title: string;
    participantIds: string[];
  }>(
    `SELECT id, LEFT(title, ${PREVIEW_LENGTH + 1}) AS title, COALESCE(status, 'inbox') AS status,
            due_date AS "dueDate", assignee_id AS "assigneeId",
            ARRAY(
              SELECT user_id FROM task_members WHERE task_id = tasks.id
              UNION
              SELECT user_id FROM comments WHERE task_id = tasks.id
              ORDER BY 1
            ) AS "participantIds"
     FROM tasks WHERE id = ANY($1::text[]) AND deleted_at IS NULL AND purged_at IS NULL`,
    taskIds,
  );
  const taskUpdates = tasks.map((task) => {
    const update = updates.get(task.id) ?? {
      before: task,
      after: task,
      taskTitle: teamTaskPreview(task.title),
    };
    return {
      taskId: task.id,
      ...update,
      recipients: [...new Set([
        update.before.assigneeId,
        update.after.assigneeId,
        ...task.participantIds,
      ])].filter((id) => id !== null),
    };
  });
  const candidates = new Set([actorId, ...taskUpdates.flatMap(({ recipients }) => recipients)]);
  if (candidates.size === 1) return [];

  const members = await sql.exec<{ id: string; name: string }>(
    `SELECT u.id, u.name FROM organization_members m
     JOIN "user" u ON u.id = m.user_id
     WHERE m.organization_id = $1 AND u.id = ANY($2::text[])
       AND u.kind = 'person' AND u.deletion_requested_at IS NULL AND u.deleted_at IS NULL`,
    spaceId,
    [...candidates],
  );
  const people = new Map(members.map(({ id, name }) => [id, name]));
  const actorName = people.get(actorId);
  if (actorName === undefined) return [];

  const byRecipient = new Map<string, { task_id: string; payload: string }[]>();
  for (const { taskId, before, after, taskTitle, title, description, recipients } of taskUpdates) {
    const change: TeamTaskUpdatePayload = {
      spaceId,
      spaceName,
      actorName,
      taskTitle,
      title: title && [teamTaskPreview(title[0].text), teamTaskPreview(title[1].text)],
      description: description && (teamTaskPreview(description[1].text) || null),
      comment: commentsByTask.get(taskId),
      status: changed(before.status, after.status),
      dueDate: changed(before.dueDate, after.dueDate),
    };
    const moved = before.assigneeId !== after.assigneeId;
    for (const recipientId of recipients) {
      if (recipientId === actorId || !people.has(recipientId)) continue;
      const payload: TeamTaskUpdatePayload = {
        ...change,
        assignment: !moved ? undefined
          : recipientId === after.assigneeId ? "assigned"
          : recipientId === before.assigneeId ? "reassigned"
          : undefined,
      };
      const rows = byRecipient.get(recipientId) ?? [];
      rows.push({ task_id: taskId, payload: JSON.stringify(payload) });
      byRecipient.set(recipientId, rows);
    }
  }

  for (const [recipientId, rows] of byRecipient) {
    await sql.exec(`SELECT set_config('app.tenant_key', $1, true)`, recipientId);
    await sql.exec(
      `INSERT INTO notifications (id, kind, task_id, entity_id, actor_id, payload)
       SELECT gen_random_uuid(), $2, entry.task_id, $3, $4, entry.payload
       FROM jsonb_to_recordset($1::jsonb) AS entry(task_id text, payload text)`,
      JSON.stringify(rows), TEAM_TASK_UPDATE_KIND, spaceId, actorId,
    );
  }
  if (byRecipient.size)
    await sql.exec(`SELECT set_config('app.tenant_key', $1, true)`, spaceId);
  return [...byRecipient.keys()];
}
