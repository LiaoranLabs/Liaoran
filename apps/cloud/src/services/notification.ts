import { TEAM_TASK_UPDATE_KIND } from "@liaoran/shared";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import * as schema from "../db/schema/tenant.ts";

import type { TenantDb as Db } from "../db";

export type NotificationKind =
  "agent_run" | "agent_comment" | "task_assigned" | "mention" | "task_reminder";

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

const isoNow = () => new Date().toISOString();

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
  const [row] = await db
    .insert(schema.notifications)
    .values({
      id: params.id,
      kind: params.kind,
      taskId: params.taskId ?? null,
      entityId: params.entityId ?? null,
      actorId: params.actorId ?? null,
      payload: params.payload == null ? null : JSON.stringify(params.payload),
    })
    .onConflictDoNothing()
    .returning();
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
    const [updated] = await db
      .update(schema.notifications)
      .set({
        payload,
        createdAt: isoNow(),
        readAt: null,
        dismissedAt: null,
      })
      .where(eq(schema.notifications.id, existing.id))
      .returning();
    if (updated) return deserialize(updated);
  }

  const [created] = await db
    .insert(schema.notifications)
    .values({
      kind: "task_reminder",
      taskId: params.taskId,
      entityId,
      payload,
    })
    .onConflictDoNothing()
    .returning();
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
    const [updated] = await db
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
        createdAt: isoNow(),
        readAt: null,
      })
      .where(eq(schema.notifications.id, existing.id))
      .returning();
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
  const filters = [
    isNull(schema.notifications.dismissedAt),
    sql`(${schema.notifications.kind} <> ${TEAM_TASK_UPDATE_KIND} OR EXISTS (
      SELECT 1 FROM organization_members m
      JOIN "user" o ON o.id = m.organization_id
      WHERE m.organization_id = ${schema.notifications.entityId}
        AND m.user_id = ${db.userId}
        AND o.kind = 'organization' AND o.deletion_requested_at IS NULL AND o.deleted_at IS NULL
    ))`,
  ];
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

export async function dismiss(db: Db, id: string): Promise<void> {
  await db
    .update(schema.notifications)
    .set({ dismissedAt: isoNow() })
    .where(eq(schema.notifications.id, id));
}

export async function dismissAll(db: Db): Promise<void> {
  await db
    .update(schema.notifications)
    .set({ dismissedAt: isoNow() })
    .where(isNull(schema.notifications.dismissedAt));
}
