import type { ControlDatabase } from "./control-db";
import { and, eq, isNull } from "drizzle-orm";
import { drizzle } from "./control-db";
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

  onboardingLocale?: Locale;
};

export async function provisionUser(
  controlDb: ControlDatabase,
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

  await db
    .update(control.user)
    .set({ doId })
    .where(and(eq(control.user.id, input.userId), isNull(control.user.doId)));

  await createDefaultFreeEntitlement(controlDb, input.userId, now);

  await ensureUserDbInitialized(userData, input.userId);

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

export async function ensureLoginProvisioned(
  controlDb: ControlDatabase,
  userData: UserDataManager,
  input: ProvisionInput,
): Promise<void> {
  try {
    const { rows } = await userData.query(
      input.userId,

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
    log.warn("provisionUser", "login provisioning skipped", {
      userId: input.userId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
