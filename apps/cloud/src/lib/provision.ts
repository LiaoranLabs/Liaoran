import { and, eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as control from "../db/control/schema";
import * as agentService from "../services/agent";
import type { Locale } from "@liaoran/shared";
import { createDefaultFreeEntitlement } from "./billing/entitlements";
import { seedOnboardingTasks } from "../services/onboarding";
import { deriveStableEntityId } from "./stable-entity-id";
import type { UserDataManager } from "./user-data-manager";
import { log } from "./log";
import { DEFAULT_PERSONAS } from "./personas";
import { createUserDbProxy } from "./user-db";
import { ensureUserDbInitialized } from "./user-init";

export type ProvisionInput = {
  userId: string;
  email: string;
  name: string;
  /** UI language for the seeded onboarding tasks. Present only on the
   * interactive sign-in path — admin/test provisioning omits it and
   * skips the onboarding seed entirely. */
  onboardingLocale?: Locale;
};

// Ensures the control-plane user and per-user UserData SQLite store exist.
// Seeding is best-effort: ensureLoginProvisioned checks the runnable
// agent and onboarding-task halves independently, so a partial failure
// is repaired on the next interactive sign-in.
export async function provisionUser(
  controlDb: D1Database,
  userData: UserDataManager,
  input: ProvisionInput,
): Promise<{ userId: string }> {
  const db = drizzle(controlDb, { schema: control });
  const now = new Date();
  const doId = userData.doIdFor(input.userId);

  await db
    .insert(control.user)
    .values({
      id: input.userId,
      email: input.email,
      name: input.name,
      emailVerified: false,
      doId,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing();

  // Fill do_id on rows that predate this column (better-auth may have
  // created the user row before provisioning runs).
  await db
    .update(control.user)
    .set({ doId })
    .where(and(eq(control.user.id, input.userId), isNull(control.user.doId)));

  await createDefaultFreeEntitlement(controlDb, input.userId, now);

  // Materialize the one fresh-database schema before seeding defaults.
  await ensureUserDbInitialized(userData, input.userId);

  // Seed a Liaoran agent so a brand-new user has a teammate ready to
  // chat the moment they land in the app — matches the "team of one"
  // framing where the Clarify/triage flow assumes a Liaoran exists.
  // Best-effort: if seeding fails the rest of provisioning still
  // succeeds, and the next sign-in reprovisions whichever half is
  // missing (a runnable agent and, for interactive login, onboarding
  // tasks).
  try {
    const userDb = createUserDbProxy({
      query: (sql, params) => userData.query(input.userId, sql, params),
      entityBatch: (operations) =>
        userData.entityBatch(input.userId, operations),
      agentSyncCursor: (op) => userData.agentSyncCursor(input.userId, op),
    });
    await agentService.upsertHumanAgent(userDb, {
      id: input.userId,
      name: input.name,
    });
    const liaoran = DEFAULT_PERSONAS.liaoran;
    const existing = await agentService.listAgents(userDb, {
      persona: "liaoran",
    });
    if (liaoran && existing.length === 0) {
      await agentService.createAgent(userDb, {
        id: await deriveStableEntityId(
          "default-agent",
          input.userId,
          "liaoran",
        ),
        name: liaoran.persona,
        persona: "liaoran",
        systemPrompt: liaoran.systemPrompt,
        tools: liaoran.tools,
      });
    }
    // Onboarding tasks come after the agent seed (the recurring duty is
    // assigned to it) and only on interactive sign-ins. The seeder
    // itself refuses non-empty stores, so a login-retry cannot inject
    // tasks into real data.
    if (input.onboardingLocale) {
      await seedOnboardingTasks(userDb, input.onboardingLocale);
    }
  } catch (err) {
    log.warn("provisionUser", "default account seed failed", {
      userId: input.userId,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  return { userId: input.userId };
}

/**
 * Sign-in hook. The user's own store is the authority on whether
 * factory provisioning is needed. Interactive sign-in checks both
 * halves independently: a runnable agent and at least one task row.
 * This matters when the agent seed succeeds but the onboarding task
 * transaction fails — the next sign-in must retry instead of treating
 * the half-seeded account as complete. Soft-deleted task rows still
 * count, so real accounts never get onboarding injected again.
 * Costs one DO round trip per sign-in (and lazily initializes schema).
 */
export async function ensureLoginProvisioned(
  controlDb: D1Database,
  userData: UserDataManager,
  input: ProvisionInput,
): Promise<void> {
  try {
    const { rows } = await userData.query(
      input.userId,
      // Count RUNNABLE agents only: upsertHumanAgent runs before the
      // liaoran seed, so a failed seed leaves one human row. Task rows
      // include soft-deleted entries by design: only a never-used store
      // is eligible for onboarding.
      `SELECT
         (SELECT COUNT(*) FROM agents WHERE bot_config IS NOT NULL),
         (SELECT COUNT(*) FROM tasks)`,
    );
    const hasRunnableAgent = Number(rows[0]?.[0] ?? 0) > 0;
    const hasAnyTask = Number(rows[0]?.[1] ?? 0) > 0;
    const onboardingComplete = !input.onboardingLocale || hasAnyTask;
    if (hasRunnableAgent && onboardingComplete) return;
    await provisionUser(controlDb, userData, input);
  } catch (err) {
    // Sign-in must never fail because the user's store is broken or
    // busy — the app surfaces store problems through sync, and seeding
    // retries on the next sign-in anyway.
    log.warn("provisionUser", "login provisioning skipped", {
      userId: input.userId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
