/**
 * Notification service — DB operations for the per-user notifications
 * table. Replaces the old liaoran-runs surface: each Clarify (gtd-*
 * agent run), agent-authored comment, task assignment, and mention
 * becomes a notification row whose `payload` snapshots the rendering
 * data the bell needs. Per-user D1 means every row is implicitly for
 * the DB owner, so there is no userId column.
 *
 * The bell list reads this table directly with no joins — emitters
 * (agent-task lifecycle, comment.create, task.update) keep the
 * payload snapshot fresh via updateAgentRunNotification on status
 * transitions.
 */

import { and, desc, eq, isNull, sql } from "drizzle-orm";
import * as schema from "../db/user/schema";

import { runEntityWrite, type UserDb as Db } from "../lib/user-db";

export type NotificationKind =
  | "agent_run"
  | "agent_comment"
  | "task_assigned"
  | "mention"
  | "task_reminder";

export interface CreateNotificationParams {
  id?: string;
  kind: NotificationKind;
  taskId?: string | null;
  entityId?: string | null;
  actorId?: string | null;
  payload?: Record<string, unknown> | null;
}

export interface NotificationRow {
  id: string;
  kind: string;
  taskId: string | null;
  entityId: string | null;
  actorId: string | null;
  payload: Record<string, unknown> | null;
  readAt: string | null;
  dismissedAt: string | null;
  createdAt: string;
}

const sqliteNow = () => new Date().toISOString();

function safeParse(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function deserialize(
  row: typeof schema.notifications.$inferSelect,
): NotificationRow {
  return { ...row, payload: safeParse(row.payload) };
}

async function findNotificationByKindAndEntityId(
  db: Db,
  kind: NotificationKind,
  entityId: string,
): Promise<NotificationRow | null> {
  const [row] = (await db
    .select()
    .from(schema.notifications)
    .where(
      and(
        eq(schema.notifications.kind, kind),
        eq(schema.notifications.entityId, entityId),
      ),
    )
    .limit(1)) as Array<typeof schema.notifications.$inferSelect>;
  return row ? deserialize(row) : null;
}

export async function createNotification(
  db: Db,
  params: CreateNotificationParams,
): Promise<NotificationRow> {
  const [row] = await runEntityWrite(db, {
    entity: "notifications",
    statement: db
      .insert(schema.notifications)
      .values({
        id: params.id,
        kind: params.kind,
        taskId: params.taskId ?? null,
        entityId: params.entityId ?? null,
        actorId: params.actorId ?? null,
        payload:
          params.payload == null ? null : JSON.stringify(params.payload),
      })
      .onConflictDoNothing()
      .returning(),
  });
  if (row) return deserialize(row);
  if (params.entityId) {
    const existing = await findNotificationByKindAndEntityId(
      db,
      params.kind,
      params.entityId,
    );
    if (existing) return existing;
  }
  throw new Error(`Notification ${params.kind} was not created`);
}

export interface CreateTaskReminderNotificationParams {
  taskId: string;
  title: string;
  source: "dueDate";
  triggerAt: string;
}

/**
 * One bell row per (source, task): a new occurrence REVIVES the
 * existing row (fresh payload/createdAt, unread, undismissed) instead
 * of stacking one row per fire — a minute-recurring task keeps a
 * single entry. Re-fires of the SAME occurrence (double-fire guard)
 * return the row untouched, preserving the old idempotency contract.
 */
export async function createTaskReminderNotification(
  db: Db,
  params: CreateTaskReminderNotificationParams,
): Promise<NotificationRow> {
  const entityId = `task_reminder:${params.source}:${params.taskId}`;
  const payload = JSON.stringify({
    title: params.title,
    source: params.source,
    triggerAt: params.triggerAt,
  });

  const existing = await findNotificationByKindAndEntityId(
    db,
    "task_reminder",
    entityId,
  );
  if (existing) {
    if (existing.payload?.triggerAt === params.triggerAt) return existing;
    const [updated] = await runEntityWrite(db, {
      entity: "notifications",
      statement: db
        .update(schema.notifications)
        .set({
          payload,
          createdAt: sqliteNow(),
          readAt: null,
          dismissedAt: null,
        })
        .where(eq(schema.notifications.id, existing.id))
        .returning(),
    });
    if (updated) return deserialize(updated);
  }

  // The (kind, entityId) unique index makes the insert idempotent: a
  // first fire creates and returns the row; a concurrent duplicate
  // conflicts (nothing returned) and we read back the existing one.
  const [created] = await runEntityWrite(db, {
    entity: "notifications",
    statement: db
      .insert(schema.notifications)
      .values({
        kind: "task_reminder",
        taskId: params.taskId,
        entityId,
        payload,
      })
      .onConflictDoNothing()
      .returning(),
  });
  if (created) return deserialize(created);

  const row = await findNotificationByKindAndEntityId(
    db,
    "task_reminder",
    entityId,
  );
  if (row) return row;
  throw new Error(`Task reminder notification ${entityId} was not created`);
}

export interface CoalesceAgentCommentNotificationParams {
  taskId: string;
  commentId: string;
  actorId: string;
  agentName: string;
  taskTitle: string;
  preview: string;
}

/**
 * One live bell row per task for agent comments: a chatty agent
 * (per-run summaries, minute recurrences) refreshes a single row —
 * latest preview wins, `payload.count` accumulates for the "{n} new"
 * copy — instead of stacking one row per comment. Dismissing closes
 * the thread's row; the next comment starts a fresh one. A replay of
 * the row's own latest comment (sync retry) is a no-op.
 */
export async function coalesceAgentCommentNotification(
  db: Db,
  params: CoalesceAgentCommentNotificationParams,
): Promise<NotificationRow> {
  const [existingRaw] = (await db
    .select()
    .from(schema.notifications)
    .where(
      and(
        eq(schema.notifications.kind, "agent_comment"),
        eq(schema.notifications.taskId, params.taskId),
        isNull(schema.notifications.dismissedAt),
      ),
    )
    .orderBy(desc(schema.notifications.createdAt))
    .limit(1)) as Array<typeof schema.notifications.$inferSelect>;
  const existing = existingRaw ? deserialize(existingRaw) : null;

  if (existing) {
    if (existing.payload?.commentId === params.commentId) return existing;
    const count = (Number(existing.payload?.count) || 1) + 1;
    const [updated] = await runEntityWrite(db, {
      entity: "notifications",
      statement: db
        .update(schema.notifications)
        .set({
          entityId: params.commentId,
          actorId: params.actorId,
          payload: JSON.stringify({
            agentName: params.agentName,
            taskTitle: params.taskTitle,
            preview: params.preview,
            commentId: params.commentId,
            count,
          }),
          createdAt: sqliteNow(),
          readAt: null,
        })
        .where(eq(schema.notifications.id, existing.id))
        .returning(),
    });
    if (updated) return deserialize(updated);
  }

  return createNotification(db, {
    kind: "agent_comment",
    taskId: params.taskId,
    entityId: params.commentId,
    actorId: params.actorId,
    payload: {
      agentName: params.agentName,
      taskTitle: params.taskTitle,
      preview: params.preview,
      commentId: params.commentId,
      count: 1,
    },
  });
}

export interface ListNotificationsOptions {
  limit?: number;
  unreadOnly?: boolean;
  kind?: NotificationKind;
}

export async function listNotifications(
  db: Db,
  options: ListNotificationsOptions = {},
): Promise<NotificationRow[]> {
  const limit = Math.max(options.limit ?? 50, 1);
  const filters = [isNull(schema.notifications.dismissedAt)];
  if (options.unreadOnly) filters.push(isNull(schema.notifications.readAt));
  if (options.kind) filters.push(eq(schema.notifications.kind, options.kind));
  const rows = (await db
    .select()
    .from(schema.notifications)
    .where(and(...filters))
    .orderBy(desc(schema.notifications.createdAt))
    .limit(limit)) as Array<typeof schema.notifications.$inferSelect>;
  return rows.map(deserialize);
}

export async function countUnread(db: Db): Promise<number> {
  const rows = (await db
    .select({ count: sql<number>`count(*)`.as("count") })
    .from(schema.notifications)
    .where(
      and(
        isNull(schema.notifications.readAt),
        isNull(schema.notifications.dismissedAt),
      ),
    )) as Array<{ count: number }>;
  return Number(rows[0]?.count ?? 0) || 0;
}

export async function markRead(db: Db, id: string): Promise<void> {
  await runEntityWrite(db, {
    entity: "notifications",
    statement: db
      .update(schema.notifications)
      .set({ readAt: sqliteNow() })
      .where(
        and(
          eq(schema.notifications.id, id),
          isNull(schema.notifications.readAt),
        ),
      )
      .returning({ id: schema.notifications.id }),
  });
}

export async function markAllRead(db: Db): Promise<number> {
  const rows = (await runEntityWrite(db, {
    entity: "notifications",
    statement: db
      .update(schema.notifications)
      .set({ readAt: sqliteNow() })
      .where(isNull(schema.notifications.readAt))
      .returning({ id: schema.notifications.id }),
  })) as Array<{ id: string }>;
  return rows.length;
}

export async function dismiss(db: Db, id: string): Promise<void> {
  await runEntityWrite(db, {
    entity: "notifications",
    statement: db
      .update(schema.notifications)
      .set({ dismissedAt: sqliteNow() })
      .where(eq(schema.notifications.id, id))
      .returning({ id: schema.notifications.id }),
  });
}

export async function dismissAll(db: Db): Promise<number> {
  const rows = (await runEntityWrite(db, {
    entity: "notifications",
    statement: db
      .update(schema.notifications)
      .set({ dismissedAt: sqliteNow() })
      .where(isNull(schema.notifications.dismissedAt))
      .returning({ id: schema.notifications.id }),
  })) as Array<{ id: string }>;
  return rows.length;
}

// ── clarify helpers ──────────────────────────────────────
// Every gtd-* agent_task gets one Clarify notification whose payload
// shadows the run's lifecycle. Updates happen at the same call sites
// that flip agent_tasks.status, so the bell never needs to JOIN.

export interface ClarifyPayload {
  agentId: string;
  agentName: string;
  runKind: string;
  status: string;
  summary: unknown;
  error: string | null;
  startedAt: string | null;
  completedAt: string | null;
  targetTaskId: string | null;
}

export async function updateAgentRunNotification(
  db: Db,
  agentTaskId: string,
  patch: Partial<ClarifyPayload>,
): Promise<NotificationRow | null> {
  const [row] = (await db
    .select()
    .from(schema.notifications)
    .where(
      and(
        eq(schema.notifications.kind, "agent_run"),
        eq(schema.notifications.entityId, agentTaskId),
      ),
    )
    .limit(1)) as Array<typeof schema.notifications.$inferSelect>;
  if (!row) return null;
  const current = (safeParse(row.payload) ?? {}) as Partial<ClarifyPayload>;
  const next = { ...current, ...patch };
  const [updated] = await runEntityWrite(db, {
    entity: "notifications",
    statement: db
      .update(schema.notifications)
      .set({ payload: JSON.stringify(next) })
      .where(eq(schema.notifications.id, row.id))
      .returning(),
  });
  return updated ? deserialize(updated) : null;
}
