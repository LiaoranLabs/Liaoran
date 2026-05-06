/**
 * User service — DB operations for the current user from the control plane.
 *
 * Cloud rebuild port of apps/server/src/services/user.ts. Differs from
 * the legacy in two ways:
 *   - Takes the control-plane Drizzle client as first param (users table
 *     lives in the control DB, not the per-user DB).
 *   - The legacy GTD-extra columns (avatarUrl, isAdmin, isBot,
 *     onboardingCompletedAt, lastReviewedAt) aren't part of the cloud
 *     control schema yet; surface them as null so apps/web's expected
 *     shape doesn't blow up. Add them properly when they actually need
 *     to be settable from the cloud product.
 */

import { eq } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";
import * as control from "../db/control/schema";

export type ControlDb = ReturnType<
  typeof drizzle<typeof control>
>;

const NULL_GTD_FIELDS = {
  avatarUrl: null,
  isAdmin: false,
  isBot: false,
  onboardingCompletedAt: null,
  lastReviewedAt: null,
} as const;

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
