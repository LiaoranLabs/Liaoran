import { and, desc, eq, gte, lt, or } from "drizzle-orm";

import type { TenantDb } from "../../db";
import { aiUsageCosts } from "../../db/schema/tenant";
import {
  mergeSandboxUsage,
  priceSandboxUsage,
  type SandboxUsageWindow,
} from "../../agent/sandbox/usage";
import { resolveCreditUsagePeriod } from "./ai-usage";
import { recordAiUsageCost } from "./usage-costs";
import { incrementAiUsagePeriod } from "./usage-periods";

export async function recordSandboxUsage(
  env: Env,
  db: TenantDb,
  key: string,
  window: SandboxUsageWindow,
): Promise<void> {
  const pricing = priceSandboxUsage(key, window);
  const { sandbox } = pricing;
  const now = new Date(window.from);
  const createdAt = now.toISOString();
  const legacyReceiptId = `sandbox:${window.sessionId}:${window.from}:${window.to}`;
  const sessionPrefix = `sandbox-session:${window.sessionId}:`;
  const receiptId = `${sessionPrefix}${createdAt}`;
  const receiptEnd = `${sessionPrefix}${new Date(window.to).toISOString()}`;
  const { period, allowance } = await resolveCreditUsagePeriod(env, db, now);
  const billingPeriodStart = period.start.toISOString();

  await db.sqlTransaction(async () => {
    const [latest] = await db
      .select({ id: aiUsageCosts.id, pricing: aiUsageCosts.pricing })
      .from(aiUsageCosts)
      .where(or(
        eq(aiUsageCosts.id, legacyReceiptId),
        and(
          gte(aiUsageCosts.id, sessionPrefix),
          lt(aiUsageCosts.id, receiptEnd),
        ),
      ))
      .orderBy(desc(aiUsageCosts.createdAt))
      .limit(1);
    if (latest?.id === legacyReceiptId) return;

    const previous = latest?.pricing.sandbox;
    if (previous && previous.to > window.from) {
      if (previous.from <= window.from && previous.to >= window.to) return;
      throw new Error("Sandbox usage window overlaps an existing charge");
    }

    if (
      latest &&
      previous &&
      latest.pricing.totalUsd != null &&
      previous.to === window.from &&
      previous.key === key &&
      previous.billingPeriodStart === billingPeriodStart &&
      latest.pricing.model === pricing.model &&
      latest.pricing.version === pricing.version &&
      previous.costMultiplier === sandbox.costMultiplier
    ) {
      const totalUsd = latest.pricing.totalUsd + pricing.totalUsd;
      await db
        .update(aiUsageCosts)
        .set({
          costUsd: totalUsd,
          pricing: {
            ...latest.pricing,
            totalUsd,
            sandbox: mergeSandboxUsage(previous, sandbox),
          },
        })
        .where(eq(aiUsageCosts.id, latest.id));
    } else {
      const recorded = await recordAiUsageCost({
        env,
        db,
        receiptId,
        pricing: { ...pricing, sandbox: { ...sandbox, billingPeriodStart } },
        createdAt,
      });
      if (!recorded) return;
    }

    await incrementAiUsagePeriod(
      db,
      period,
      {
        credits: sandbox.credits,
        cost: pricing.totalUsd,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        runCount: 0,
      },
      allowance,
    );
  });
}
