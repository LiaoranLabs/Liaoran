import { BILLING_UNLIMITED_QUOTA } from "@liaoran/shared";
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import {
  BillingConfigError,
  calculateAiCredits,
  mergePlanQuotaOverride,
  parseAiCreditRules,
  parsePlanQuotas,
  readAiCreditRules,
  readPlanConfig,
  readPlanQuotas,
} from "../src/lib/billing/config";

const FREE_QUOTA = {
  aiCredits: 100,
  workspaceBytes: BILLING_UNLIMITED_QUOTA,
  maxFileBytes: 10_485_760,
};

const PRO_QUOTA = {
  aiCredits: 3_000,
  workspaceBytes: BILLING_UNLIMITED_QUOTA,
  maxFileBytes: BILLING_UNLIMITED_QUOTA,
};

const MAX_QUOTA = {
  aiCredits: 15_000,
  workspaceBytes: BILLING_UNLIMITED_QUOTA,
  maxFileBytes: BILLING_UNLIMITED_QUOTA,
};

const FREE_CONFIG = {
  ...FREE_QUOTA,
  maxTasks: 300,
  maxProjects: 5,
  skills: false,
  mcpAccess: false,
  customAgents: false,
  sandbox: false,
};

const PRO_CONFIG = {
  ...PRO_QUOTA,
  maxTasks: null,
  maxProjects: null,
  skills: true,
  mcpAccess: true,
  customAgents: true,
  sandbox: false,
};

const MAX_CONFIG = {
  ...MAX_QUOTA,
  maxTasks: null,
  maxProjects: null,
  skills: true,
  mcpAccess: true,
  customAgents: true,
  sandbox: true,
};

describe("billing config", () => {
  it("reads the explicit Wrangler quota and credit defaults", () => {
    expect(readPlanConfig(env)).toEqual({
      free: FREE_CONFIG,
      pro: PRO_CONFIG,
      max: MAX_CONFIG,
    });
    expect(readPlanQuotas(env)).toEqual({
      free: FREE_QUOTA,
      pro: PRO_QUOTA,
      max: MAX_QUOTA,
    });
    expect(readAiCreditRules(env)).toEqual({
      creditCostUsd: 0.001,
      minimumCreditsPerRun: 1,
      rounding: "ceil",
      fallbackTokensPerCredit: 1_000,
    });
  });

  it("rejects invalid JSON with typed errors", () => {
    expect(() => parsePlanQuotas("{")).toThrow(BillingConfigError);
    expect(() => parsePlanQuotas("{")).toThrow(/BILLING_PLAN_QUOTAS_JSON/);

    expect(() => parseAiCreditRules("{")).toThrow(BillingConfigError);
    expect(() => parseAiCreditRules("{")).toThrow(/AI_CREDIT_RULES_JSON/);
  });

  it("rejects missing plans in the plan config", () => {
    const missingMax = JSON.stringify({
      free: FREE_CONFIG,
      pro: PRO_CONFIG,
    });

    expect(() => parsePlanQuotas(missingMax)).toThrow(BillingConfigError);
    expect(() => parsePlanQuotas(missingMax)).toThrow(/max/);
  });

  it("rejects invalid quota and credit rule numbers", () => {
    const invalidQuota = JSON.stringify({
      free: { ...FREE_CONFIG, aiCredits: -1 },
      pro: PRO_CONFIG,
      max: MAX_CONFIG,
    });

    expect(() => parsePlanQuotas(invalidQuota)).toThrow(BillingConfigError);
    expect(() => parsePlanQuotas(invalidQuota)).toThrow(/free\.aiCredits/);

    const invalidFeature = JSON.stringify({
      free: { ...FREE_CONFIG, skills: "yes" },
      pro: PRO_CONFIG,
      max: MAX_CONFIG,
    });

    expect(() => parsePlanQuotas(invalidFeature)).toThrow(
      BillingConfigError,
    );
    expect(() => parsePlanQuotas(invalidFeature)).toThrow(/free\.skills/);

    const invalidRules = JSON.stringify({
      creditCostUsd: 0,
      minimumCreditsPerRun: 1,
      rounding: "ceil",
      fallbackTokensPerCredit: 1_000,
    });

    expect(() => parseAiCreditRules(invalidRules)).toThrow(
      BillingConfigError,
    );
    expect(() => parseAiCreditRules(invalidRules)).toThrow(/creditCostUsd/);
  });

  it("requires quota overrides to validate before merging", () => {
    expect(mergePlanQuotaOverride(PRO_QUOTA, null)).toEqual(PRO_QUOTA);
    expect(mergePlanQuotaOverride(PRO_QUOTA, { aiCredits: 4_000 })).toEqual({
      ...PRO_QUOTA,
      aiCredits: 4_000,
    });

    expect(() =>
      mergePlanQuotaOverride(PRO_QUOTA, { workspaceBytes: -1 }),
    ).toThrow(BillingConfigError);
    expect(() =>
      mergePlanQuotaOverride(PRO_QUOTA, { workspaceBytez: 1 }),
    ).toThrow(BillingConfigError);
  });

  it("calculates credits from cost before token fallback", () => {
    expect(
      calculateAiCredits(
        {
          totalCost: 0.0021,
          totalInputTokens: 100_000,
          totalOutputTokens: 100_000,
        },
        {
          creditCostUsd: 0.001,
          minimumCreditsPerRun: 1,
          rounding: "ceil",
          fallbackTokensPerCredit: 1_000,
        },
      ),
    ).toBe(3);

    expect(
      calculateAiCredits(
        { totalCost: 0.0002 },
        {
          creditCostUsd: 0.001,
          minimumCreditsPerRun: 2,
          rounding: "round",
          fallbackTokensPerCredit: 1_000,
        },
      ),
    ).toBe(2);
  });

  it("falls back to tokens when cost is missing or zero", () => {
    expect(
      calculateAiCredits(
        {
          totalCost: 0,
          totalInputTokens: 1_200,
          totalOutputTokens: 800,
          totalCacheReadTokens: 1_001,
        },
        {
          creditCostUsd: 0.001,
          minimumCreditsPerRun: 1,
          rounding: "ceil",
          fallbackTokensPerCredit: 1_000,
        },
      ),
    ).toBe(4);

    expect(
      calculateAiCredits(
        { totalCost: null, totalInputTokens: 200, totalOutputTokens: 200 },
        {
          creditCostUsd: 0.001,
          minimumCreditsPerRun: 1,
          rounding: "round",
          fallbackTokensPerCredit: 1_000,
        },
      ),
    ).toBe(1);
  });

  it("rejects negative, NaN, and infinite usage values", () => {
    const rules = {
      creditCostUsd: 0.001,
      minimumCreditsPerRun: 1,
      rounding: "ceil" as const,
      fallbackTokensPerCredit: 1_000,
    };

    expect(() =>
      calculateAiCredits({ totalCost: -0.001 }, rules),
    ).toThrow(BillingConfigError);
    expect(() =>
      calculateAiCredits({ totalCost: Number.NaN }, rules),
    ).toThrow(BillingConfigError);
    expect(() =>
      calculateAiCredits({ totalCost: Number.POSITIVE_INFINITY }, rules),
    ).toThrow(BillingConfigError);

    for (const field of [
      "totalInputTokens",
      "totalOutputTokens",
      "totalCacheReadTokens",
    ] as const) {
      expect(() => calculateAiCredits({ [field]: -1 }, rules)).toThrow(
        BillingConfigError,
      );
      expect(() =>
        calculateAiCredits({ [field]: Number.NaN }, rules),
      ).toThrow(BillingConfigError);
      expect(() =>
        calculateAiCredits({ [field]: Number.POSITIVE_INFINITY }, rules),
      ).toThrow(BillingConfigError);
    }
  });

  it("rejects calculated credits outside the safe integer range", () => {
    expect(() =>
      calculateAiCredits(
        { totalCost: Number.MAX_SAFE_INTEGER },
        {
          creditCostUsd: 0.001,
          minimumCreditsPerRun: 1,
          rounding: "ceil",
          fallbackTokensPerCredit: 1_000,
        },
      ),
    ).toThrow(BillingConfigError);
  });
});
