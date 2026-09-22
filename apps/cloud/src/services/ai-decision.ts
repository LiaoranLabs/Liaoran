import { eq } from "drizzle-orm";
import type { TenantDb } from "../db";
import * as schema from "../db/schema/tenant";
import { requireAiBinding } from "../lib/ai-config";
import { calculateUsageCost } from "../lib/ai-pricing/calculate";
import { pricingVersion } from "../lib/ai-pricing/catalog";
import { resolveModelPrice } from "../lib/ai-pricing/store";
import { pricingTarget } from "../lib/ai-pricing/target";
import { assertCanStartAi } from "../lib/billing/ai-usage";
import { calculateAiCredits, readAiCreditRules } from "../lib/billing/config";
import { BillingLimitError } from "../lib/billing/errors";
import { recordAiUsageCost } from "../lib/billing/usage-costs";
import {
  getOrCreateCurrentUsagePeriod,
  incrementAiUsagePeriod,
} from "../lib/billing/usage-periods";
import {
  evaluateJev,
  JEV_RULES_VERSION,
  JevAnswerSchema,
  JevReceiptSchema,
} from "../lib/jev";
import { log } from "../lib/log";

type Decision = typeof schema.aiDecisions.$inferSelect;
function unpriced(): BillingLimitError {
  return new BillingLimitError(
    "billing_config_invalid",
    "Jev returned usage that could not be priced",
    { mode: "decision" },
  );
}

/** Claim before inference; commit the receipt and its incremental charge together. */
export async function runAiDecision(input: {
  env: Env;
  db: TenantDb;
  taskId: string;
  triggerAt: string;
  state: unknown;
  test?: boolean;
}): Promise<Decision> {
  const { env, db } = input;
  const binding = requireAiBinding(env, "decision");
  const inputHash = await pricingVersion({
    state: input.state,
    binding: {
      provider: binding.provider,
      model: binding.model,
      baseUrl: binding.baseUrl,
    },
    rules: JEV_RULES_VERSION,
  });
  const id = await pricingVersion([db.userId, input.taskId, input.triggerAt]);
  const [existing] = await db
    .select()
    .from(schema.aiDecisions)
    .where(eq(schema.aiDecisions.id, id));
  if (existing) {
    if (existing.status === "unpriced") throw unpriced();
    // A changed input can never reuse an old skip or incur a second inference charge.
    return existing.inputHash === inputHash
      ? existing
      : {
          ...existing,
          action: "run",
          answer: null,
          reason: "input_changed",
        };
  }
  const now = new Date();
  const context = await assertCanStartAi(env, db.userId, db, now, "decision");
  const [claimed] = await db
    .insert(schema.aiDecisions)
    .values({
      id,
      taskId: input.taskId,
      triggerAt: input.triggerAt,
      inputHash,
      rulesVersion: JEV_RULES_VERSION,
      provider: binding.provider,
      model: binding.model,
    })
    .onConflictDoNothing()
    .returning();
  if (!claimed) {
    const [duplicate] = await db
      .select()
      .from(schema.aiDecisions)
      .where(eq(schema.aiDecisions.id, id));
    if (!duplicate) throw new Error("Decision claim disappeared");
    if (duplicate.status === "unpriced") throw unpriced();
    return {
      ...duplicate,
      action: "run",
      answer: null,
      reason: "duplicate_trigger",
    };
  }
  let raw: unknown;
  const started = Date.now();
  const recordFailure = async (reason: string): Promise<Decision> => {
    const [failed] = await db
      .update(schema.aiDecisions)
      .set({
        status: "failed",
        action: "run",
        reason,
        completedAt: new Date().toISOString(),
      })
      .where(eq(schema.aiDecisions.id, id))
      .returning();
    log.info("ai-decision", "Jev fallback", {
      id,
      latencyMs: Date.now() - started,
      reason,
    });
    return failed;
  };
  try {
    raw = await evaluateJev(binding, input.state);
  } catch {
    return recordFailure("upstream_unavailable_or_invalid");
  }
  const parsed = JevReceiptSchema.safeParse(raw);
  const receipt = parsed.success ? parsed.data : undefined;
  if (!receipt) {
    const payload = raw && typeof raw === "object" ? raw : {};
    const hasReceipt = "usage" in payload || "answers" in payload;
    if (!hasReceipt) return recordFailure("invalid_response");
  }
  const answer = JevAnswerSchema.safeParse(
    (receipt?.answers as { patrol?: unknown } | null)?.patrol,
  );
  const target = pricingTarget(binding);
  let price: Awaited<ReturnType<typeof resolveModelPrice>> = {
    source: binding.provider,
    version: null,
  };
  if (receipt) {
    try {
      price = await resolveModelPrice(env, target.provider, target.model, {
        provider: receipt.provider,
        responseModel: receipt.model,
      });
    } catch {
      price = {
        source: binding.provider,
        actualProvider: receipt.provider,
        version: null,
        reason: "pricing_unavailable",
      };
    }
  }
  const usage = receipt
    ? {
        inputTokens: receipt.usage.input_tokens,
        outputTokens: receipt.usage.output_tokens,
      }
    : undefined;
  const pricing = {
    ...calculateUsageCost({ ...target, ...price, usage }),
    mode: "decision" as const,
    ...(receipt?.id ? { requestId: receipt.id } : {}),
  };
  const rules = readAiCreditRules(env);
  const result = await db
    .sqlTransaction(async () => {
      const [current] = await db
        .select()
        .from(schema.aiDecisions)
        .where(eq(schema.aiDecisions.id, id));
      if (current.status !== "pending") return current;
      let creditsDelta: number | null = null;
      if (pricing.totalUsd !== null && usage) {
        const period = await getOrCreateCurrentUsagePeriod(
          db,
          context.entitlement.period,
        );
        const markedUpCost =
          period.aiDecisionMarkedUpCost +
          pricing.totalUsd * rules.costMultiplier;
        const credits = calculateAiCredits(markedUpCost, {
          ...rules,
          costMultiplier: 1,
          minimumUsdPerRun: 0,
        });
        creditsDelta = Math.max(
          0,
          Number((credits - period.aiDecisionCredits).toFixed(6)),
        );
        await incrementAiUsagePeriod(db, context.entitlement.period, {
          credits: creditsDelta,
          cost: pricing.totalUsd,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          cacheReadTokens: 0,
          runCount: 0,
        });
        await db
          .update(schema.usagePeriods)
          .set({
            aiDecisionCount: period.aiDecisionCount + 1,
            aiDecisionCost: period.aiDecisionCost + pricing.totalUsd,
            aiDecisionMarkedUpCost: markedUpCost,
            aiDecisionCredits: period.aiDecisionCredits + creditsDelta,
          })
          .where(eq(schema.usagePeriods.id, period.id));
      }
      const completedAt = new Date().toISOString();
      await recordAiUsageCost({
        env,
        db,
        owner: { decisionId: id },
        pricing,
        createdAt: completedAt,
      });
      const [completed] = await db
        .update(schema.aiDecisions)
        .set({
          status: pricing.totalUsd === null ? "unpriced" : "completed",
          action:
            pricing.totalUsd === null ? "error" : input.test ? "test" : "run",
          responseModel: receipt?.model,
          answer: answer.success ? answer.data : null,
          pricing,
          costUsd: pricing.totalUsd,
          creditsCharged: creditsDelta,
          reason: pricing.reason ?? (answer.success ? null : "invalid_answer"),
          completedAt,
        })
        .where(eq(schema.aiDecisions.id, id))
        .returning();
      return completed;
    })
    .catch((error) => {
      // Receipt retained for reconciliation; retrying the trigger never calls Jev again.
      log.error("ai-decision", "decision settlement failed", error, {
        id,
        userId: db.userId,
        pricing,
        responseModel: receipt?.model,
        answer: answer.success ? answer.data : null,
        period: context.entitlement.period,
      });
      throw error;
    });
  log.info("ai-decision", "Jev receipt settled", {
    id,
    model: result.responseModel,
    status: result.status,
    latencyMs: Date.now() - started,
    costUsd: result.costUsd,
    credits: result.creditsCharged,
  });
  if (result.status === "unpriced") throw unpriced();
  return result;
}
