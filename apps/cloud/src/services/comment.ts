/**
 * Comment service — DB operations for comment CRUD in the per-user D1.
 *
 * Cloud rebuild port of apps/server/src/services/comment.ts. The
 * `users` table doesn't live in the per-user DB (it's in the control
 * plane), so:
 *   - listComments drops the LEFT JOIN on users.{name,avatarUrl,isBot};
 *     listCommentsWithAuthors rebuilds that shape from the authed user
 *     and per-user agents table.
 *   - getUserBotStatus / getUserNameAndBotStatus look up the agents
 *     table instead (the cloud rebuild moved bot users into agents).
 *   - There is no comments.userId → users.id FK; userId is plain text.
 */
import { and, asc, eq, gt, inArray } from "drizzle-orm";
import * as schema from "../db/user/schema";

import type { UserDb as Db } from "../lib/user-db";

const sqliteNow = () => new Date().toISOString();

export interface CommentHumanAuthor {
  id: string;
  name: string;
  avatarUrl?: string | null;
}

export interface CommentAgentAuthor {
  id: string;
  name: string;
  avatarUrl?: string | null;
}

export interface CommentAuthor {
  id: string;
  name: string;
  avatarUrl: string | null;
  isBot: boolean;
}

export function attachCommentAuthors<T extends { userId: string }>(
  comments: T[],
  authors: {
    human: CommentHumanAuthor;
    agents: CommentAgentAuthor[];
  },
): Array<T & { author: CommentAuthor | null }> {
  const byId = new Map<string, CommentAuthor>();
  const humanName = authors.human.name.trim();
  if (humanName) {
    byId.set(authors.human.id, {
      id: authors.human.id,
      name: humanName,
      avatarUrl: authors.human.avatarUrl ?? null,
      isBot: false,
    });
  }

  for (const agent of authors.agents) {
    const name = agent.name.trim();
    if (!name) continue;
    byId.set(agent.id, {
      id: agent.id,
      name,
      avatarUrl: agent.avatarUrl ?? null,
      isBot: true,
    });
  }

  return comments.map((comment) => ({
    ...comment,
    author: byId.get(comment.userId) ?? null,
  }));
}

async function listAgentAuthorsByIds(
  db: Db,
  agentIds: string[],
): Promise<CommentAgentAuthor[]> {
  if (agentIds.length === 0) return [];
  return db
    .select({
      id: schema.agents.id,
      name: schema.agents.name,
      avatarUrl: schema.agents.avatarUrl,
    })
    .from(schema.agents)
    .where(inArray(schema.agents.id, agentIds));
}

export async function addAuthorsToComments<T extends { userId: string }>(
  db: Db,
  comments: T[],
  human: CommentHumanAuthor,
) {
  const agentIds = Array.from(
    new Set(
      comments
        .map((comment) => comment.userId)
        .filter((userId) => userId !== human.id),
    ),
  );
  const agents = await listAgentAuthorsByIds(db, agentIds);
  return attachCommentAuthors(comments, { human, agents });
}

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

export async function listCommentsWithAuthors(
  db: Db,
  taskId: string,
  human: CommentHumanAuthor,
) {
  const rows = await listComments(db, taskId);
  return addAuthorsToComments(db, rows, human);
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
    const [comment] = await db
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
      .returning();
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

/**
 * Apps/server resolved isBot via users.isBot. In cloud, "bot users"
 * live in the agents table — if a row exists there for this id it's
 * a bot, otherwise it isn't. Returns the same shape the legacy caller
 * expected so callers don't have to branch on schema.
 */
export async function getUserBotStatus(db: Db, userId: string) {
  const [agent] = await db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(eq(schema.agents.id, userId))
    .limit(1);
  return agent ? { isBot: 1 as const } : { isBot: 0 as const };
}

export async function getProjectPmAgent(db: Db, projectId: string) {
  const { getProjectPmAgentId } = await import("./project");
  const pmAgentId = await getProjectPmAgentId(db, projectId);
  return pmAgentId ? { pmAgentId } : null;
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

/**
 * Apps/server returned `{ name, isBot }` from a single users row. In
 * cloud, agents have a name + are inherently bots; non-agent userIds
 * resolve to null name (caller fetches from control DB) + isBot=0.
 */
export async function getUserNameAndBotStatus(db: Db, userId: string) {
  const [agent] = await db
    .select({ name: schema.agents.name })
    .from(schema.agents)
    .where(eq(schema.agents.id, userId))
    .limit(1);
  if (agent) return { name: agent.name, isBot: 1 as const };
  // Non-agent (i.e., the human user). Name lives in the control DB;
  // callers that need it must look it up there.
  return { name: null, isBot: 0 as const };
}
