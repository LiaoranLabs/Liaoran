import type { TenantDb } from "../../db";
import { aiUsageCosts } from "../../db/schema/tenant";
import type { AiUsageCost } from "../ai-provider/pricing/calculate";
import { readAiUsageDetailMode } from "./config";

/** Call inside the transaction that settles the run or decision. */
export async function recordAiUsageCost(input: {
  env: Env;
  db: TenantDb;
  owner:
    | { agentTaskId: string; decisionId?: never }
    | { decisionId: string; agentTaskId?: never };
  pricing?: AiUsageCost;
  createdAt: string;
}): Promise<void> {
  const { env, db, owner, pricing, createdAt } = input;
  const mode = readAiUsageDetailMode(env);
  if (
    !pricing ||
    mode === "off" ||
    (mode === "unpriced" && pricing.status !== "unknown")
  )
    return;

  await db.insert(aiUsageCosts).values({
    ...owner,
    provider: pricing.provider,
    model: pricing.model,
    costUsd: pricing.totalUsd,
    pricing,
    createdAt,
  });
}
