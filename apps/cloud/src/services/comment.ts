/**
 * Comment service — DB operations for comment CRUD in the per-user D1.
 *
 * Cloud rebuild port of apps/server/src/services/comment.ts. Stage 1
 * scope: CRUD only. Notable differences from apps/server:
 *   - The `users` table lives in the CONTROL DB, not this per-user DB,
 *     so listComments drops the LEFT JOIN that produces the author
 *     block. apps/web (or a later plumbing pass) resolves user info
 *     separately. Returns the raw comment row with userId only.
 *   - No FK to users.id from comments.userId — it's a plain text
 *     column in the cloud schema.
 *   - Skipped: ws broadcastToProject, hooks emission, and the
 *     comment-triggered agent-run queueing (task-workflow.ts) — those
 *     come back when the run-trigger pattern is wired in.
 */
import { and, asc, eq, gt } from "drizzle-orm";
import * as schema from "../db/user/schema";

// biome-ignore lint/suspicious/noExplicitAny: see services/project.ts
type Db = any;

const sqliteNow = () =>
  new Date().toISOString().slice(0, 19).replace("T", " ");

export async function listComments(db: Db, taskId: string) {
  const rows = await db
    .select()
    .from(schema.comments)
    .where(eq(schema.comments.taskId, taskId))
    .orderBy(asc(schema.comments.createdAt));
  // author block is intentionally absent — users live in the control
  // DB. Return the bare row; callers join author info elsewhere.
  return rows;
}

export interface CreateCommentParams {
  taskId: string;
  userId: string;
  text: string;
  agentTaskId?: string | null;
}

export async function createComment(db: Db, params: CreateCommentParams) {
  const now = sqliteNow();
  const [comment] = await db
    .insert(schema.comments)
    .values({
      id: crypto.randomUUID(),
      taskId: params.taskId,
      userId: params.userId,
      text: params.text,
      agentTaskId: params.agentTaskId ?? null,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return comment;
}

export async function logCommentAction(
  db: Db,
  taskId: string,
  userId: string,
  commentId: string,
) {
  await db.insert(schema.actions).values({
    id: crypto.randomUUID(),
    taskId,
    userId,
    type: "comment.create",
    data: JSON.stringify({ commentId }),
  });
}

export async function getTaskMembersForNotification(db: Db, taskId: string) {
  return db
    .select()
    .from(schema.taskMembers)
    .where(eq(schema.taskMembers.taskId, taskId));
}

export async function getCommentByAuthor(
  db: Db,
  commentId: string,
  userId: string,
) {
  const [comment] = await db
    .select()
    .from(schema.comments)
    .where(
      and(
        eq(schema.comments.id, commentId),
        eq(schema.comments.userId, userId),
      ),
    );
  return comment ?? null;
}

export async function updateComment(
  db: Db,
  commentId: string,
  updates: Record<string, unknown>,
) {
  const [updated] = await db
    .update(schema.comments)
    .set({ ...updates, updatedAt: sqliteNow() })
    .where(eq(schema.comments.id, commentId))
    .returning();
  return updated ?? null;
}

export async function deleteComment(db: Db, commentId: string) {
  await db.delete(schema.comments).where(eq(schema.comments.id, commentId));
}

/** Get injected comments for steering (used by runner). */
export async function getNewCommentsAfter(
  db: Db,
  taskId: string,
  after: string,
) {
  return db
    .select({
      id: schema.comments.id,
      text: schema.comments.text,
      userId: schema.comments.userId,
      createdAt: schema.comments.createdAt,
    })
    .from(schema.comments)
    .where(
      and(
        eq(schema.comments.taskId, taskId),
        gt(schema.comments.createdAt, after),
      ),
    );
}
