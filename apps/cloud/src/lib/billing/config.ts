import {
  BILLING_UNLIMITED_QUOTA,
  BillingPlanQuotaSchema,
  type BillingPlan,
  type BillingPlanQuota,
} from "@liaoran/shared";
import { WORKSPACE_MAX_BYTES } from "@liaoran/shared/files/workspace-upload";
import { z } from "zod";

export class BillingConfigError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "BillingConfigError";
  }
}

export interface AiCreditRules {
  costMultiplier: number;
  minimumUsdPerRun: number;
  roundingDecimalPlaces: number;
}

export type AiUsageDetailMode = "all" | "unpriced" | "off";

export function readAiUsageDetailMode(env: unknown): AiUsageDetailMode {
  const raw = (env as { AI_USAGE_DETAIL_MODE?: unknown } | null | undefined)
    ?.AI_USAGE_DETAIL_MODE;
  const mode = typeof raw === "string" ? raw.trim().toLowerCase() : undefined;
  // A missing or invalid logging option must not interrupt cost accounting.
  return mode === "unpriced" || mode === "off" ? mode : "all";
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
const BillingPlanQuotaOverrideSchema =
  BillingPlanQuotaSchema.partial().strict();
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

const ByteSizeSchema = z.union([
  z.number().int().nonnegative(),
  z.string().transform((raw, ctx) => {
    const value = raw.trim();
    if (value.toLowerCase() === "unlimited") return BILLING_UNLIMITED_QUOTA;
    const match = SIZE_STRING_RE.exec(value);
    if (!match) {
      ctx.addIssue({
        code: "custom",
        message: `invalid size "${raw}" (use bytes, e.g. "10MB", or "unlimited")`,
      });
      return z.NEVER;
    }
    return Math.round(
      Number(match[1]) * SIZE_UNIT_BYTES[match[2].toLowerCase()],
    );
  }),
]);

const BillingPlanConfigSchema = BillingPlanQuotaSchema.omit({
  workspaceBytes: true,
  maxFileBytes: true,
  agentAutoRunsPerDay: true,
})
  .extend({
    workspaceBytes: ByteSizeSchema.pipe(
      BillingPlanQuotaSchema.shape.workspaceBytes,
    ).default(WORKSPACE_MAX_BYTES),
    maxFileBytes: ByteSizeSchema.pipe(BillingPlanQuotaSchema.shape.maxFileBytes),

    agentAutoRunsPerDay: z.number().int().nonnegative().nullable().default(150),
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
    costMultiplier: z.number().finite().min(1).default(1),
    minimumUsdPerRun: z.number().finite().nonnegative(),
    roundingDecimalPlaces: z.number().int().min(0).max(6),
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
  return parseJsonConfig("BILLING_PLAN_QUOTAS_JSON", raw, PlanConfigMapSchema);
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
  return parseJsonConfig("AI_CREDIT_RULES_JSON", raw, AiCreditRulesSchema);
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

function roundUpToDecimalPlaces(value: number, decimalPlaces: number): number {
  if (value === 0) return 0;
  const factor = 10 ** decimalPlaces;
  const scaled = value * factor;
  if (!Number.isFinite(scaled)) {
    throw new BillingConfigError("Calculated AI credit dollars must be finite");
  }

  // Multiplication can move an exact decimal amount just above its integer
  // boundary (e.g. 0.000123 * 1e6). Do not charge an extra micro-dollar for it.
  const nearest = Math.round(scaled);
  const adjusted =
    nearest > 0 &&
    Math.abs(scaled - nearest) <= Number.EPSILON * Math.abs(scaled) * 2
      ? nearest
      : scaled;
  const rounded = Math.ceil(adjusted) / factor;
  const normalized = Number(rounded.toFixed(decimalPlaces));
  if (!Number.isFinite(normalized) || normalized < 0) {
    throw new BillingConfigError(
      "Calculated AI credit dollars must be finite and nonnegative",
    );
  }
  return normalized;
}

export function calculateAiCredits(
  costUsd: number,
  rules: AiCreditRules,
): number {
  if (!Number.isFinite(costUsd) || costUsd < 0) {
    throw new BillingConfigError(
      "AI usage cost must be finite and nonnegative",
    );
  }

  const multiplier = rules.costMultiplier ?? 1;
  if (!Number.isFinite(multiplier) || multiplier < 1) {
    throw new BillingConfigError(
      "AI credit costMultiplier must be finite and at least 1",
    );
  }
  const markedUp = costUsd * multiplier;
  const withMinimum =
    markedUp > 0 ? Math.max(markedUp, rules.minimumUsdPerRun) : 0;
  return roundUpToDecimalPlaces(withMinimum, rules.roundingDecimalPlaces);
}
