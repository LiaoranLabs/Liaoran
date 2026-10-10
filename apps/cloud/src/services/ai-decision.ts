import { eq } from "drizzle-orm";
import type { TenantDb } from "../db";
import * as schema from "../db/schema/tenant";
import { requireAiBinding } from "../lib/ai-config";
import { canonicalSha256 } from "../lib/hash";
import { assertCanStartAi } from "../lib/billing/ai-usage";
import { resolveUsageCost } from "../lib/ai-provider/usage-cost";
import { calculateAiCredits, readAiCreditRules } from "../lib/billing/config";
import { BillingLimitError } from "../lib/billing/errors";
import { recordAiUsageCost } from "../lib/billing/usage-costs";
import {
  getOrCreateCurrentUsagePeriod,
  incrementAiUsagePeriod,
} from "../lib/billing/usage-periods";
import {
  buildDecisionInput,
  DECISION_RULES_VERSION,
  DecisionAnswerSchema,
  DecisionReceiptSchema,
  evaluateDecision,
  type DecisionDebugRecord,
} from "../lib/decision";
import { log } from "../lib/log";

type Decision = typeof schema.aiDecisions.$inferSelect;
function unpriced(): BillingLimitError {
  return new BillingLimitError(
    "billing_config_invalid",
    "The decision model returned usage that could not be priced",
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
  const request = {
    provider: binding.provider,
    model: binding.model,
    baseUrl: binding.baseUrl,
    input: buildDecisionInput(input.state),
  };
  const debug: DecisionDebugRecord | null =
    (env as { AI_DECISION_DEBUG?: unknown }).AI_DECISION_DEBUG === "1"
      ? { request }
      : null;
  const inputHash = await canonicalSha256({
    request,
    rules: DECISION_RULES_VERSION,
  });
  const id = await canonicalSha256([db.userId, input.taskId, input.triggerAt]);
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
      rulesVersion: DECISION_RULES_VERSION,
      provider: binding.provider,
      model: binding.model,
      debug,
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
        debug,
        completedAt: new Date().toISOString(),
      })
      .where(eq(schema.aiDecisions.id, id))
      .returning();
    log.info("ai-decision", "decision fallback", {
      id,
      latencyMs: Date.now() - started,
      reason,
    });
    return failed;
  };
  try {
    raw = await evaluateDecision(binding, request.input);
    if (debug) debug.response = raw;
  } catch (error) {
    if (debug) {
      debug.error = (error instanceof Error ? error.message : String(error))
        .replaceAll(binding.apiKey, "[redacted]");
    }
    return recordFailure("upstream_unavailable_or_invalid");
  }
  const parsed = DecisionReceiptSchema.safeParse(raw);
  const receipt = parsed.success ? parsed.data : undefined;
  if (!receipt) {
    const payload = raw && typeof raw === "object" ? raw : {};
    const hasReceipt = "usage" in payload || "answers" in payload;
    if (!hasReceipt) return recordFailure("invalid_response");
  }
  const answer = DecisionAnswerSchema.safeParse(
    (receipt?.answers as { patrol?: unknown } | null)?.patrol,
  );
  const usage = receipt
    ? {
        inputTokens: receipt.usage.input_tokens,
        outputTokens: receipt.usage.output_tokens,
        raw: receipt.usage,
      }
    : undefined;
  const pricing = await resolveUsageCost(env, {
    mode: "decision",
    usage,
    responseModel: receipt?.model,
    actualProvider: receipt?.provider,
    requestId: receipt?.id,
  });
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
        await incrementAiUsagePeriod(
          db,
          context.entitlement.period,
          {
            credits: creditsDelta,
            cost: pricing.totalUsd,
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
            cacheReadTokens: 0,
            runCount: 0,
          },
          context.quota.aiCredits,
        );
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
          debug,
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
      // Receipt retained for reconciliation; retrying the trigger never calls the model again.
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
  log.info("ai-decision", "decision receipt settled", {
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
