import { eq } from "drizzle-orm";
import type { createGlobalDb } from "../db";
import * as globalSchema from "../db/schema/global";

export type GlobalDb = ReturnType<typeof createGlobalDb<typeof globalSchema>>;

const NULL_GTD_FIELDS = {
  avatarUrl: null,
  isAdmin: false,
  isBot: false,
} as const;

export async function getCurrentUser(db: GlobalDb, userId: string) {
  const [row] = await db
    .select({
      id: globalSchema.user.id,
      email: globalSchema.user.email,
      name: globalSchema.user.name,
      createdAt: globalSchema.user.createdAt,
    })
    .from(globalSchema.user)
    .where(eq(globalSchema.user.id, userId))
    .limit(1);
  if (!row) return null;
  return { ...row, ...NULL_GTD_FIELDS };
}
