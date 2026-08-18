import { and, eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as control from "../db/control/schema";
import * as agentService from "../services/agent";
import { createDefaultFreeEntitlement } from "./billing/entitlements";
import type { UserDataManager } from "./user-data-manager";
import { log } from "./log";
import { DEFAULT_PERSONAS } from "./personas";
import { createUserDbProxy } from "./user-db";
import { ensureUserDbInitialized } from "./user-init";

export type ProvisionInput = {
  userId: string;
  email: string;
  name: string;
};

// Ensures the control-plane user and per-user UserData SQLite store exist.
// Seeding is best-effort: on failure the store stays agent-less, which
// ensureLoginProvisioned reads as "not yet seeded" and retries at the
// next sign-in.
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
  // succeeds, and the next sign-in reprovisions (ensureLoginProvisioned
  // counts RUNNABLE agents, so a human-only store retries the seed).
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
        name: liaoran.persona,
        persona: "liaoran",
        systemPrompt: liaoran.systemPrompt,
        tools: liaoran.tools,
      });
    }
  } catch (err) {
    log.warn("provisionUser", "Liaoran agent seed failed", {
      userId: input.userId,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  return { userId: input.userId };
}

/**
 * Sign-in hook. The user's own store is the authority on whether
 * factory provisioning is needed: zero agents means it was never
 * seeded — a brand-new signup, an admin data wipe, and an earlier
 * failed seed all look the same and get the same fix. Costs one DO
 * round trip per sign-in (which also lazily initializes the schema).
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
      // liaoran seed, so a failed seed leaves one human row — counting
      // all rows would make that state permanent (the management UI
      // that offered manual recovery is gone).
      "SELECT COUNT(*) FROM agents WHERE bot_config IS NOT NULL",
    );
    if (Number(rows[0]?.[0] ?? 0) > 0) return;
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
