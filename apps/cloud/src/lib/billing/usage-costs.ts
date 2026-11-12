import type { TenantDb } from "../../db";
import { aiUsageCosts } from "../../db/schema/tenant";
import type { AiUsageCost } from "../ai-provider/pricing/calculate";
import { readAiUsageDetailMode } from "./config";

export async function recordAiUsageCost(input: {
  env: Env;
  db: TenantDb;
  agentTaskId?: string;
  receiptId?: string;
  pricing?: AiUsageCost;
  createdAt: string;
}): Promise<boolean> {
  const { env, db, agentTaskId, receiptId, pricing, createdAt } = input;
  if (!pricing) {
    if (receiptId) throw new Error("An AI usage receipt requires pricing");
    return true;
  }
  const mode = readAiUsageDetailMode(env);
  if (
    !receiptId &&
    (mode === "off" || (mode === "unpriced" && pricing.status !== "unknown"))
  )
    return true;

  const rows = await db
    .insert(aiUsageCosts)
    .values({
      id: receiptId,
      agentTaskId,
      provider: pricing.provider,
      model: pricing.model,
      costUsd: pricing.totalUsd,
      pricing,
      createdAt,
    })
    .onConflictDoNothing({ target: [aiUsageCosts.tenantKey, aiUsageCosts.id] })
    .returning({ id: aiUsageCosts.id });
  return rows.length > 0;
}
