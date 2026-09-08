import { and, asc, eq, inArray } from "drizzle-orm";
import * as schema from "../db/schema/tenant";

import { runEntityWrite, type TenantDb as Db } from "../db";
import { agentIsRunnable } from "./agent";

const isoNow = () => new Date().toISOString();

export async function listComments(db: Db, taskId: string) {
  const rows = await db
    .select()
    .from(schema.comments)
    .where(eq(schema.comments.taskId, taskId))
    .orderBy(asc(schema.comments.createdAt));

  return rows;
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
  const now = isoNow();
  try {
    const [comment] = await runEntityWrite(db, {
      entity: "comments",
      statement: (tx) =>
        tx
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

export async function getCommentsByIds(db: Db, commentIds: readonly string[]) {
  if (commentIds.length === 0) return [];
  return db
    .select()
    .from(schema.comments)
    .where(inArray(schema.comments.id, [...commentIds]));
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
