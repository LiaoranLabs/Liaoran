import {
  BillingPlanQuotaSchema,
  type BillingPlan,
  type BillingPlanQuota,
} from "@liaoran/shared";
import { z } from "zod";

export class BillingConfigError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "BillingConfigError";
  }
}

export interface AiCreditRules {
  creditCostUsd: number;
  minimumCreditsPerRun: number;
  rounding: "ceil" | "round";
  fallbackTokensPerCredit: number;
}

export type PlanQuotaMap = Record<BillingPlan, BillingPlanQuota>;

const StrictBillingPlanQuotaSchema = BillingPlanQuotaSchema.strict();
const BillingPlanQuotaOverrideSchema = BillingPlanQuotaSchema.partial().strict();

const PlanQuotaMapSchema = z
  .object({
    free: StrictBillingPlanQuotaSchema,
    pro: StrictBillingPlanQuotaSchema,
    max: StrictBillingPlanQuotaSchema,
  })
  .strict();

const AiCreditRulesSchema = z
  .object({
    creditCostUsd: z.number().finite().positive(),
    minimumCreditsPerRun: z.number().int().positive(),
    rounding: z.enum(["ceil", "round"]),
    fallbackTokensPerCredit: z.number().int().positive(),
  })
  .strict();

function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "value";
      return `${path}: ${issue.message}`;
    })
    .join("; ");
}

export function envString(env: unknown, name: string): string | null {
  const value = (env as Record<string, unknown>)[name];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function requireEnvString(env: unknown, name: string): string {
  const value = envString(env, name);
  if (!value) {
    throw new BillingConfigError(`${name} is required`);
  }
  return value;
}

export function parseJsonConfig<T>(
  bindingName: string,
  raw: string | null | undefined,
  schema: z.ZodType<T>,
): T {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    throw new BillingConfigError(`${bindingName} is required`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new BillingConfigError(`${bindingName} contains invalid JSON`, {
      cause: error,
    });
  }

  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new BillingConfigError(
      `${bindingName} is invalid: ${formatZodIssues(result.error)}`,
      { cause: result.error },
    );
  }
  return result.data;
}

export function parsePlanQuotas(
  raw: string | null | undefined,
): PlanQuotaMap {
  return parseJsonConfig(
    "BILLING_PLAN_QUOTAS_JSON",
    raw,
    PlanQuotaMapSchema,
  );
}

export function readPlanQuotas(
  env: Pick<Env, "BILLING_PLAN_QUOTAS_JSON">,
): PlanQuotaMap {
  return parsePlanQuotas(env.BILLING_PLAN_QUOTAS_JSON);
}

export function parseAiCreditRules(
  raw: string | null | undefined,
): AiCreditRules {
  return parseJsonConfig(
    "AI_CREDIT_RULES_JSON",
    raw,
    AiCreditRulesSchema,
  );
}

export function readAiCreditRules(
  env: Pick<Env, "AI_CREDIT_RULES_JSON">,
): AiCreditRules {
  return parseAiCreditRules(env.AI_CREDIT_RULES_JSON);
}

export function mergePlanQuotaOverride(
  baseQuota: BillingPlanQuota,
  quotaOverride: unknown,
): BillingPlanQuota {
  const baseResult = StrictBillingPlanQuotaSchema.safeParse(baseQuota);
  if (!baseResult.success) {
    throw new BillingConfigError(
      `Base billing quota is invalid: ${formatZodIssues(baseResult.error)}`,
      { cause: baseResult.error },
    );
  }

  if (quotaOverride == null) {
    return baseResult.data;
  }

  const overrideResult =
    BillingPlanQuotaOverrideSchema.safeParse(quotaOverride);
  if (!overrideResult.success) {
    throw new BillingConfigError(
      `Billing quota override is invalid: ${formatZodIssues(
        overrideResult.error,
      )}`,
      { cause: overrideResult.error },
    );
  }

  return {
    ...baseResult.data,
    ...overrideResult.data,
  };
}

function readUsageNumber(
  usage: {
    totalCost?: number | null;
    totalInputTokens?: number | null;
    totalOutputTokens?: number | null;
    totalCacheReadTokens?: number | null;
  },
  field:
    | "totalCost"
    | "totalInputTokens"
    | "totalOutputTokens"
    | "totalCacheReadTokens",
): number {
  const value = usage[field] ?? 0;
  if (!Number.isFinite(value) || value < 0) {
    throw new BillingConfigError(
      `AI usage ${field} must be finite and nonnegative`,
    );
  }
  return value;
}

export function calculateAiCredits(
  usage: {
    totalCost?: number | null;
    totalInputTokens?: number | null;
    totalOutputTokens?: number | null;
    totalCacheReadTokens?: number | null;
  },
  rules: AiCreditRules,
): number {
  const cost = readUsageNumber(usage, "totalCost");
  const inputTokens = readUsageNumber(usage, "totalInputTokens");
  const outputTokens = readUsageNumber(usage, "totalOutputTokens");
  const cacheReadTokens = readUsageNumber(usage, "totalCacheReadTokens");
  const raw =
    cost > 0
      ? cost / rules.creditCostUsd
      : (inputTokens + outputTokens + cacheReadTokens) /
        rules.fallbackTokensPerCredit;
  const rounded =
    rules.rounding === "round" ? Math.round(raw) : Math.ceil(raw);
  const credits = Math.max(rules.minimumCreditsPerRun, rounded);
  if (!Number.isSafeInteger(credits)) {
    throw new BillingConfigError(
      "Calculated AI credits must be a finite safe integer",
    );
  }
  return credits;
}
