import type { TenantDb } from "../../db";
import {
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
  const now = new Date(window.from);
  const { period, allowance } = await resolveCreditUsagePeriod(env, db, now);
  await db.sqlTransaction(async () => {
    const recorded = await recordAiUsageCost({
      env,
      db,
      receiptId: `sandbox:${window.sessionId}:${window.from}:${window.to}`,
      pricing,
      createdAt: now.toISOString(),
    });
    if (!recorded) return;
    await incrementAiUsagePeriod(
      db,
      period,
      {
        credits: pricing.sandbox!.credits,
        cost: pricing.totalUsd!,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        runCount: 0,
      },
      allowance,
    );
  });
}
