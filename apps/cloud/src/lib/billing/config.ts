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
  minimumUsdPerRun: number;
  roundingDecimalPlaces: number;
  fallbackUsdPer1KTokens: number;
}

export interface BillingPlanFeatures {
  maxTasks: number | null;
  maxProjects: number | null;
  skills: boolean;
  mcpAccess: boolean;
  codeExecution: boolean;
  webAccess: boolean;
  customAgents: boolean;
  sandbox: boolean;
}

export type PlanQuotaMap = Record<BillingPlan, BillingPlanQuota>;
export type PlanConfigMap = Record<
  BillingPlan,
  BillingPlanQuota & BillingPlanFeatures
>;

const StrictBillingPlanQuotaSchema = BillingPlanQuotaSchema.strict();
const BillingPlanQuotaOverrideSchema = BillingPlanQuotaSchema.partial().strict();
const BillingPlanFeaturesSchema = z
  .object({
    maxTasks: z.number().int().nonnegative().nullable(),
    maxProjects: z.number().int().nonnegative().nullable(),
    skills: z.boolean(),
    mcpAccess: z.boolean(),
    codeExecution: z.boolean(),
    webAccess: z.boolean(),
    customAgents: z.boolean(),
    sandbox: z.boolean(),
  })
  .strict();

const BillingPlanConfigSchema = StrictBillingPlanQuotaSchema.merge(
  BillingPlanFeaturesSchema,
);

const PlanConfigMapSchema = z
  .object({
    free: BillingPlanConfigSchema,
    pro: BillingPlanConfigSchema,
    max: BillingPlanConfigSchema,
  })
  .strict();

const AiCreditRulesSchema = z
  .object({
    minimumUsdPerRun: z.number().finite().nonnegative(),
    roundingDecimalPlaces: z.number().int().min(0).max(6),
    fallbackUsdPer1KTokens: z.number().finite().positive(),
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

function quotaFromPlanConfig(
  planConfig: BillingPlanQuota & BillingPlanFeatures,
): BillingPlanQuota {
  return {
    aiCredits: planConfig.aiCredits,
    workspaceBytes: planConfig.workspaceBytes,
    maxFileBytes: planConfig.maxFileBytes,
  };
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

export function parsePlanConfig(
  raw: string | null | undefined,
): PlanConfigMap {
  return parseJsonConfig(
    "BILLING_PLAN_QUOTAS_JSON",
    raw,
    PlanConfigMapSchema,
  );
}

export function readPlanConfig(
  env: Pick<Env, "BILLING_PLAN_QUOTAS_JSON">,
): PlanConfigMap {
  return parsePlanConfig(env.BILLING_PLAN_QUOTAS_JSON);
}

export function parsePlanQuotas(
  raw: string | null | undefined,
): PlanQuotaMap {
  const config = parsePlanConfig(raw);
  return {
    free: quotaFromPlanConfig(config.free),
    pro: quotaFromPlanConfig(config.pro),
    max: quotaFromPlanConfig(config.max),
  };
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

function roundUpToDecimalPlaces(value: number, decimalPlaces: number): number {
  if (value === 0) return 0;
  const factor = 10 ** decimalPlaces;
  const scaled = value * factor;
  if (!Number.isFinite(scaled)) {
    throw new BillingConfigError(
      "Calculated AI credit dollars must be finite",
    );
  }

  const rounded = Math.ceil(scaled) / factor;
  const normalized = Number(rounded.toFixed(decimalPlaces));
  if (!Number.isFinite(normalized) || normalized < 0) {
    throw new BillingConfigError(
      "Calculated AI credit dollars must be finite and nonnegative",
    );
  }
  return normalized;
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
      ? cost
      : (inputTokens + outputTokens + cacheReadTokens) /
        1_000 *
        rules.fallbackUsdPer1KTokens;
  if (!Number.isFinite(raw) || raw < 0) {
    throw new BillingConfigError(
      "Calculated AI credit dollars must be finite and nonnegative",
    );
  }

  const withMinimum = raw > 0 ? Math.max(raw, rules.minimumUsdPerRun) : 0;
  return roundUpToDecimalPlaces(
    withMinimum,
    rules.roundingDecimalPlaces,
  );
}
