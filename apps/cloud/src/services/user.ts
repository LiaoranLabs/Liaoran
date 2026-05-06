/**
 * User service — DB operations for the current user.
 *
 * Cloud rebuild port of apps/server/src/services/user.ts. The big
 * structural change vs apps/server: the per-user D1 has NO users
 * table. User identity lives in the control DB, and per-user GTD
 * preferences (onboarding completion, last-reviewed-at, etc.) live
 * in a thin K/V table in the per-user DB (`user_preferences`).
 *
 * Callers therefore split:
 *   - getCurrentUser(controlDb, userId) — still hits the control DB
 *     for name/email and surfaces the legacy GTD-extra columns as
 *     null + an onboarding flag read from per-user prefs (when the
 *     caller bothers to fetch it via getOnboardingCompletedAt).
 *   - listUsers / getUser / listProjectScopedUsers / listHumanUsers —
 *     the per-user D1 cannot enumerate other users; these return
 *     empty/null. Real lookups happen against the control DB at the
 *     route layer.
 *   - markOnboardingComplete / resetOnboarding / getOnboardingCompletedAt —
 *     route to the per-user `user_preferences` K/V.
 */

import { eq } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";
import * as control from "../db/control/schema";
import * as schema from "../db/user/schema";

// biome-ignore lint/suspicious/noExplicitAny: see services/project.ts
type Db = any;

export type ControlDb = ReturnType<typeof drizzle<typeof control>>;

const sqliteNow = () =>
  new Date().toISOString().slice(0, 19).replace("T", " ");

const ONBOARDING_COMPLETED_KEY = "onboarding.completedAt";

const NULL_GTD_FIELDS = {
  avatarUrl: null,
  isAdmin: false,
  isBot: false,
  onboardingCompletedAt: null,
  lastReviewedAt: null,
} as const;

/**
 * Read the user record from the control DB. Surfaces the legacy
 * GTD-extra columns as null because they aren't on the control
 * schema; callers that actually need onboardingCompletedAt should
 * call getOnboardingCompletedAt(userDb) and merge it in.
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

/**
 * Mark the user as having finished the wedge-demo walkthrough.
 * Idempotent: each invocation re-stamps the K/V to now (the value is
 * only consumed as "non-null = completed").
 */
export async function markOnboardingComplete(
  db: Db,
  _userId: string,
): Promise<void> {
  const now = sqliteNow();
  await db
    .insert(schema.userPreferences)
    .values({
      key: ONBOARDING_COMPLETED_KEY,
      value: new Date().toISOString(),
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: schema.userPreferences.key,
      set: {
        value: new Date().toISOString(),
        updatedAt: now,
      },
    });
}

/**
 * Reset onboarding completion state. Used by the dev "Reset
 * onboarding" affordance — clears the timestamp so the sample CTA
 * reappears on the empty inbox. The caller is responsible for
 * clearing sample tasks separately.
 */
export async function resetOnboarding(
  db: Db,
  _userId: string,
): Promise<void> {
  await db
    .delete(schema.userPreferences)
    .where(eq(schema.userPreferences.key, ONBOARDING_COMPLETED_KEY));
}

/** Read-side companion for markOnboardingComplete. Returns the ISO
 *  timestamp string of last completion, or null if not completed. */
export async function getOnboardingCompletedAt(
  db: Db,
  _userId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ value: schema.userPreferences.value })
    .from(schema.userPreferences)
    .where(eq(schema.userPreferences.key, ONBOARDING_COMPLETED_KEY))
    .limit(1);
  return row?.value ?? null;
}

/**
 * Per-user-D1 has no other-users to enumerate — the user identity
 * lives in the control DB and there's only ever the one. Callers
 * that need a human-user list should hit the control DB directly.
 */
export async function listHumanUsers(_db: Db): Promise<
  Array<{
    id: string;
    email: string;
    name: string;
    avatarUrl: string | null;
    isAdmin: boolean;
    isBot: boolean;
  }>
> {
  return [];
}

/**
 * Single-user DB: every authenticated user is effectively an admin
 * of their own per-user DB. The legacy server consulted users.isBot=0;
 * here, the per-user DB never sees bot users in this slot.
 */
export async function isAnyProjectAdmin(
  _db: Db,
  _userId: string,
): Promise<boolean> {
  return true;
}

/**
 * Apps/server's "everyone in the project, deduped with bots" merge.
 * In per-user-D1 the human user lives in the control DB and bots
 * live in the agents table; this stub returns [] and leaves the
 * merge for the route layer (which has both DBs in scope).
 */
export async function listProjectScopedUsers(
  _db: Db,
  _projectId: string,
): Promise<
  Array<{
    id: string;
    email: string;
    name: string;
    avatarUrl: string | null;
    isAdmin: boolean;
    isBot: boolean;
  }>
> {
  return [];
}

/**
 * Apps/server resolved a userId from email for invite/seed flows.
 * In cloud the email→userId lookup must hit the control DB, so this
 * per-user-DB shim returns null.
 */
export async function getUserByEmail(
  _db: Db,
  _email: string,
): Promise<{ id: string } | null> {
  return null;
}
