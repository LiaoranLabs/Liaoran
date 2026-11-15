import type { Locale } from "@liaoran/shared";
import { and, eq, isNull } from "drizzle-orm";
import { createGlobalDb, getTenantDb, type DatabaseEnv } from "../db";
import { PostgresStore } from "../db/postgres";
import * as globalSchema from "../db/schema/global";
import * as agentService from "../services/agent";
import { seedOnboardingTasks } from "../services/onboarding";
import { createDefaultFreeEntitlement } from "./billing/entitlements";
import { assertAccountAvailable } from "./account-state";
import { log } from "./log";
import { DEFAULT_PERSONAS } from "./personas";
import { deriveStableEntityId } from "./stable-entity-id";

export type ProvisionInput = {
  userId: string;
  email: string;
  name: string;

  onboardingLocale?: Locale;
};

export async function provisionUser(
  env: DatabaseEnv,
  input: ProvisionInput,
): Promise<{ userId: string }> {
  const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
  const now = new Date();
  const doId = env.UserData.idFromName(input.userId).toString();

  await db
    .insert(globalSchema.user)
    .values({
      id: input.userId,
      kind: "person",
      email: input.email,
      name: input.name,
      emailVerified: false,
      doId,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing();

  await assertAccountAvailable(env.HYPERDRIVE, input.userId);

  await db
    .update(globalSchema.user)
    .set({ doId })
    .where(
      and(
        eq(globalSchema.user.id, input.userId),
        isNull(globalSchema.user.doId),
      ),
    );

  await createDefaultFreeEntitlement(env.HYPERDRIVE, input.userId, now);

  try {
    const tenantDb = await getTenantDb(input.userId, env);
    await agentService.upsertHumanAgent(tenantDb, {
      id: input.userId,
    });
    const liaoran = DEFAULT_PERSONAS.liaoran;
    const existing = await agentService.listAgents(tenantDb, {
      persona: "liaoran",
    });
    if (liaoran && existing.length === 0) {
      await agentService.createAgent(tenantDb, {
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
      await seedOnboardingTasks(tenantDb, input.onboardingLocale);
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
  env: DatabaseEnv,
  input: ProvisionInput,
): Promise<void> {
  try {
    const rows = await new PostgresStore(env.HYPERDRIVE, input.userId).sql.raw(
      `SELECT
         (SELECT COUNT(*) FROM agents WHERE bot_config IS NOT NULL),
         (SELECT COUNT(*) FROM tasks)`,
    );
    const hasRunnableAgent = Number(rows[0]?.[0] ?? 0) > 0;
    const hasAnyTask = Number(rows[0]?.[1] ?? 0) > 0;
    const onboardingComplete = !input.onboardingLocale || hasAnyTask;
    if (hasRunnableAgent && onboardingComplete) return;
    await provisionUser(env, input);
  } catch (err) {
    log.warn("provisionUser", "login provisioning skipped", {
      userId: input.userId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
