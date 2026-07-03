import { and, eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { drizzle as proxyDrizzle } from "drizzle-orm/sqlite-proxy";
import * as control from "../db/control/schema";
import * as userSchema from "../db/user/schema";
import * as agentService from "../services/agent";
import { createDefaultFreeEntitlement } from "./billing/entitlements";
import type { UserDataManager } from "./user-data-manager";
import { log } from "./log";
import { DEFAULT_PERSONAS } from "./personas";
import { ensureUserDbCurrent } from "./user-migrations";

export type ProvisionInput = {
  userId: string;
  email: string;
  name: string;
};

// Ensures the control-plane user and per-user UserData SQLite store exist.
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

  // Apply the user schema via the migration runner so the UserData DO has
  // a populated _migrations row from the start.
  await ensureUserDbCurrent(userData, input.userId);

  // Seed a Liaoran agent so a brand-new user has a teammate ready to
  // chat the moment they land in the app — matches the "team of one"
  // framing where the Clarify/triage flow assumes a Liaoran exists.
  // Best-effort: if seeding fails the rest of provisioning still
  // succeeds and the user can open Agents → Add to recover.
  try {
    const userDb = proxyDrizzle(
      async (sql, params, method) => {
        const { rows } = await userData.query(input.userId, sql, params);
        if (method === "get") return { rows: rows[0] ?? [] };
        return { rows };
      },
      { schema: userSchema },
    );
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
