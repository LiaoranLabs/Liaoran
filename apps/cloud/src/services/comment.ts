/**
 * Comment service — DB operations for comment CRUD in UserData SQLite.
 *
 * Cloud rebuild port of apps/server/src/services/comment.ts. The
 * per-scope agents table is the actor directory: human agents have
 * bot_config=NULL, runnable AI agents have bot_config JSON.
 * There is no comments.userId → agents.id FK; userId is plain text so
 * old comments can still render even if an actor profile is removed.
 */
import { and, asc, eq, gt } from "drizzle-orm";
import * as schema from "../db/user/schema";

import { agentIsRunnable } from "./agent";
import { runEntityWrite, type UserDb as Db } from "../lib/user-db";

const sqliteNow = () => new Date().toISOString();

export async function listComments(db: Db, taskId: string) {
  const rows = await db
    .select()
    .from(schema.comments)
    .where(eq(schema.comments.taskId, taskId))
    .orderBy(asc(schema.comments.createdAt));
  // author block is intentionally absent from the row. Callers join
  // actor info from the agents directory when they need display data.
  return rows;
}

/**
 * Whether this agent run already produced a comment (its tool comments
 * are stamped with the run's agentTaskId). Lets the run's completion
 * hook skip auto-posting a closing summary when the agent already
 * commented during the run.
 */
export async function hasAgentTaskComment(
  db: Db,
  agentTaskId: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: schema.comments.id })
    .from(schema.comments)
    .where(eq(schema.comments.agentTaskId, agentTaskId))
    .limit(1);
  return rows.length > 0;
}

export interface CreateCommentParams {
  id?: string;
  taskId: string;
  userId: string;
  text: string;
  agentTaskId?: string | null;
}

export async function createComment(db: Db, params: CreateCommentParams) {
  const id = params.id ?? crypto.randomUUID();
  const now = sqliteNow();
  try {
    const [comment] = await runEntityWrite(db, {
      entity: "comments",
      statement: db
        .insert(schema.comments)
        .values({
          id,
          taskId: params.taskId,
          userId: params.userId,
          text: params.text,
          agentTaskId: params.agentTaskId ?? null,
          createdAt: now,
          updatedAt: now,
        })
        .returning(),
    });
    return comment;
  } catch (err) {
    if (err instanceof Error && /UNIQUE constraint failed/i.test(err.message)) {
      // Idempotent retry: same client-provided UUID arrived twice
      // (network retry, hot reload). Return the row already on disk.
      const existing = await getCommentByAuthor(db, id, params.userId);
      if (existing) return existing;
    }
    throw err;
  }
}

export async function getComment(db: Db, commentId: string) {
  const [comment] = await db
    .select()
    .from(schema.comments)
    .where(eq(schema.comments.id, commentId));
  return comment ?? null;
}

// Author-scoped lookup. Only used by createComment's idempotent-retry
// path, where the userId in the request is the trusted author of the
// original insert. Route handlers should use getComment — every row in
// the per-user DB belongs to this user (themselves or one of their
// agents), so an id-only lookup is sufficient for authorization.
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

/**
 * Apps/server returned `{ name, isBot }` from a single users row. In
 * cloud, the agents table is the actor directory; bot_config controls
 * whether the actor is runnable.
 */
export async function getUserNameAndBotStatus(db: Db, userId: string) {
  const [agent] = await db
    .select({ name: schema.agents.name, botConfig: schema.agents.botConfig })
    .from(schema.agents)
    .where(eq(schema.agents.id, userId))
    .limit(1);
  if (agent) {
    return {
      name: agent.name,
      isBot: agentIsRunnable(agent.botConfig) ? (1 as const) : (0 as const),
    };
  }
  return { name: null, isBot: 0 as const };
}
