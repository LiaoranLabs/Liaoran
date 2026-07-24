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

const SIZE_UNIT_BYTES: Record<string, number> = {
  b: 1,
  kb: 1024,
  mb: 1024 ** 2,
  gb: 1024 ** 3,
  tb: 1024 ** 4,
};
const SIZE_STRING_RE = /^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb|tb)$/i;

// A byte quota may be written as a raw number or a human-readable size
// like "500GB" / "10MB" (binary units, 1024-based) so the config file
// stays readable. Both normalize to a byte count.
const ByteSizeSchema = z.union([
  z.number().int().nonnegative(),
  z.string().transform((raw, ctx) => {
    const match = SIZE_STRING_RE.exec(raw.trim());
    if (!match) {
      ctx.addIssue({
        code: "custom",
        message: `invalid size "${raw}" (use a number of bytes or e.g. "500GB")`,
      });
      return z.NEVER;
    }
    return Math.round(
      Number(match[1]) * SIZE_UNIT_BYTES[match[2].toLowerCase()],
    );
  }),
]);

const BillingPlanConfigSchema = BillingPlanQuotaSchema
  .omit({
    workspaceBytes: true,
    maxFileBytes: true,
    agentAutoRunsPerDay: true,
  })
  .extend({
    workspaceBytes: ByteSizeSchema,
    maxFileBytes: ByteSizeSchema,
    // Default (the old hard-coded cap) so configs predating the field
    // parse instead of failing every billing read. Config-parse only —
    // the quota-override schema must NOT default, or a partial override
    // would silently reset the plan's configured cap.
    agentAutoRunsPerDay: z
      .number()
      .int()
      .nonnegative()
      .nullable()
      .default(150),
  })
  .merge(BillingPlanFeaturesSchema)
  .strict();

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
    agentAutoRunsPerDay: planConfig.agentAutoRunsPerDay,
  };
}

/**
 * Price an UNSETTLED usage increment on its own basis — actual cost
 * when present, token estimate otherwise — and apply the per-run
 * minimum CUMULATIVELY against what the row has already been charged.
 * Never reprice the whole row and subtract the charged watermark: when
 * the pricing basis switches mid-row (usage accounting enabled over
 * token-estimate history on a recycled run row) the whole-row recompute
 * starts below the watermark and max(0, …) freezes credits while cost
 * keeps accruing.
 */
export function priceAiUsageDelta(
  delta: {
    cost: number;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
  },
  alreadyChargedCredits: number,
  rules: AiCreditRules,
): number {
  const pricedDelta = calculateAiCredits(
    {
      totalCost: delta.cost,
      totalInputTokens: delta.inputTokens,
      totalOutputTokens: delta.outputTokens,
      totalCacheReadTokens: delta.cacheReadTokens,
    },
    { ...rules, minimumUsdPerRun: 0 },
  );
  const cumulative = alreadyChargedCredits + pricedDelta;
  const floored =
    cumulative > 0 ? Math.max(cumulative, rules.minimumUsdPerRun) : 0;
  return Math.max(0, floored - alreadyChargedCredits);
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

// Reads a binding without coercing to string, so a JSON-object `vars`
// entry (delivered already parsed) survives alongside the JSON-string form.
// Presence is enforced downstream by parseJsonConfig (throws "required").
export function envValue(env: unknown, name: string): unknown {
  return (env as Record<string, unknown>)[name];
}

export function parseJsonConfig<T>(
  bindingName: string,
  raw: unknown,
  schema: z.ZodType<T>,
): T {
  if (raw == null || (typeof raw === "string" && raw.trim().length === 0)) {
    throw new BillingConfigError(`${bindingName} is required`);
  }

  // A wrangler `vars` entry can be a JSON object (delivered already parsed)
  // or a JSON string (secrets, tests); accept both.
  let parsed: unknown;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      throw new BillingConfigError(`${bindingName} contains invalid JSON`, {
        cause: error,
      });
    }
  } else {
    parsed = raw;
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

export function parsePlanConfig(raw: unknown): PlanConfigMap {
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

export function parsePlanQuotas(raw: unknown): PlanQuotaMap {
  const config = parsePlanConfig(raw);
  return {
    free: quotaFromPlanConfig(config.free),
    pro: quotaFromPlanConfig(config.pro),
    max: quotaFromPlanConfig(config.max),
  };
}

// Memoized on the raw binding value (stable object identity per
// isolate): the quotas are re-read on every autonomous dispatch and
// billing read, and the JSON.parse + Zod validation is pure.
let planQuotasCache: { source: unknown; value: PlanQuotaMap } | null = null;

export function readPlanQuotas(
  env: Pick<Env, "BILLING_PLAN_QUOTAS_JSON">,
): PlanQuotaMap {
  const source = env.BILLING_PLAN_QUOTAS_JSON;
  if (planQuotasCache && planQuotasCache.source === source) {
    return planQuotasCache.value;
  }
  const value = parsePlanQuotas(source);
  planQuotasCache = { source, value };
  return value;
}

export function parseAiCreditRules(raw: unknown): AiCreditRules {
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
