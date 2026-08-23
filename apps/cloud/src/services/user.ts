/**
 * User service — DB operations for the current user.
 *
 * Cloud rebuild port of apps/server/src/services/user.ts. The big
 * structural change vs apps/server: UserData SQLite has NO users
 * table. User identity lives in the control DB.
 */

import { eq } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";
import * as control from "../db/control/schema";

export type ControlDb = ReturnType<typeof drizzle<typeof control>>;

const NULL_GTD_FIELDS = {
  avatarUrl: null,
  isAdmin: false,
  isBot: false,
} as const;

/**
 * Read the user record from the control DB. Surfaces the legacy
 * GTD-extra columns as null because they aren't on the control
 * schema.
 */
export async function getCurrentUser(db: ControlDb, userId: string) {
  const [row] = await db
    .select({
      id: control.user.id,
      email: control.user.email,
      name: control.user.name,
      createdAt: control.user.createdAt,
    })
    .from(control.user)
    .where(eq(control.user.id, userId))
    .limit(1);
  if (!row) return null;
  return { ...row, ...NULL_GTD_FIELDS };
}
