import type { TenantDb } from "../../db";
import { aiUsageCosts } from "../../db/schema/tenant";
import type { AiUsageCost } from "../ai-provider/pricing/calculate";
import { readAiUsageDetailMode } from "./config";

export async function recordAiUsageCost(input: {
  env: Env;
  db: TenantDb;
  agentTaskId: string;
  pricing?: AiUsageCost;
  createdAt: string;
}): Promise<void> {
  const { env, db, agentTaskId, pricing, createdAt } = input;
  const mode = readAiUsageDetailMode(env);
  if (
    !pricing ||
    mode === "off" ||
    (mode === "unpriced" && pricing.status !== "unknown")
  )
    return;

  await db.insert(aiUsageCosts).values({
    agentTaskId,
    provider: pricing.provider,
    model: pricing.model,
    costUsd: pricing.totalUsd,
    pricing,
    createdAt,
  });
}
