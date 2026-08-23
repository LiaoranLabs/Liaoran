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
  aiCredits: 1,
  agentAutoRunsPerDay: 24,
  workspaceBytes: 1 * 1024 ** 3,
  maxFileBytes: 10_485_760,
};

const PRO_QUOTA = {
  aiCredits: 10,
  agentAutoRunsPerDay: 128,
  workspaceBytes: 100 * 1024 ** 3,
  maxFileBytes: 100 * 1024 ** 2,
};

const MAX_QUOTA = {
  aiCredits: 20,
  agentAutoRunsPerDay: 512,
  workspaceBytes: 1 * 1024 ** 4,
  maxFileBytes: 100 * 1024 ** 2,
};

const FREE_CONFIG = {
  ...FREE_QUOTA,
  maxTasks: 300,
  maxProjects: 5,
  skills: false,
  mcpAccess: false,
  codeExecution: false,
  webAccess: true,
  customAgents: false,
  sandbox: false,
};

const PRO_CONFIG = {
  ...PRO_QUOTA,
  maxTasks: null,
  maxProjects: null,
  skills: true,
  mcpAccess: true,
  codeExecution: true,
  webAccess: true,
  customAgents: true,
  sandbox: false,
};

const MAX_CONFIG = {
  ...MAX_QUOTA,
  maxTasks: null,
  maxProjects: null,
  skills: true,
  mcpAccess: true,
  codeExecution: true,
  webAccess: true,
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
      minimumUsdPerRun: 0,
      roundingDecimalPlaces: 6,
      fallbackUsdPer1KTokens: 0.001,
    });
  });

  it("rejects invalid JSON with typed errors", () => {
    expect(() => parsePlanQuotas("{")).toThrow(BillingConfigError);
    expect(() => parsePlanQuotas("{")).toThrow(/BILLING_PLAN_QUOTAS_JSON/);

    expect(() => parseAiCreditRules("{")).toThrow(BillingConfigError);
    expect(() => parseAiCreditRules("{")).toThrow(/AI_CREDIT_RULES_JSON/);
  });

  it("accepts an object var with human-readable sizes", () => {
    const config = {
      free: { ...FREE_CONFIG, workspaceBytes: "100GB", maxFileBytes: "10MB" },
      pro: { ...PRO_CONFIG, workspaceBytes: "500GB", maxFileBytes: "500GB" },
      max: { ...MAX_CONFIG, workspaceBytes: "2TB", maxFileBytes: "2TB" },
    };
    // Passed as an object, the way wrangler delivers a JSON object var
    // (not a JSON string) — sizes normalize to bytes.
    const quotas = parsePlanQuotas(config);
    expect(quotas.free.workspaceBytes).toBe(100 * 1024 ** 3);
    expect(quotas.free.maxFileBytes).toBe(10 * 1024 ** 2);
    expect(quotas.pro.maxFileBytes).toBe(500 * 1024 ** 3);
    expect(quotas.max.workspaceBytes).toBe(2 * 1024 ** 4);
  });

  it("defaults agentAutoRunsPerDay for configs predating the field", () => {
    // Regression: a running deployment/dev server with the old var
    // shape must keep serving billing reads, not 500 on every request.
    const strip = ({ agentAutoRunsPerDay: _drop, ...rest }: typeof FREE_CONFIG) =>
      rest;
    const legacy = {
      free: strip(FREE_CONFIG),
      pro: strip(PRO_CONFIG),
      max: strip(MAX_CONFIG),
    };
    const quotas = parsePlanQuotas(legacy);
    expect(quotas.free.agentAutoRunsPerDay).toBe(150);
    expect(quotas.max.agentAutoRunsPerDay).toBe(150);
  });

  it("rejects an unparseable size string", () => {
    const bad = {
      free: { ...FREE_CONFIG, workspaceBytes: "loads" },
      pro: PRO_CONFIG,
      max: MAX_CONFIG,
    };
    expect(() => parsePlanQuotas(bad)).toThrow(/free\.workspaceBytes/);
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
      minimumUsdPerRun: -0.001,
      roundingDecimalPlaces: 6,
      fallbackUsdPer1KTokens: 0.001,
    });

    expect(() => parseAiCreditRules(invalidRules)).toThrow(
      BillingConfigError,
    );
    expect(() => parseAiCreditRules(invalidRules)).toThrow(/minimumUsdPerRun/);
  });

  it("requires quota overrides to validate before merging", () => {
    expect(mergePlanQuotaOverride(PRO_QUOTA, null)).toEqual(PRO_QUOTA);
    expect(mergePlanQuotaOverride(PRO_QUOTA, { aiCredits: 4 })).toEqual({
      ...PRO_QUOTA,
      aiCredits: 4,
    });

    expect(() =>
      mergePlanQuotaOverride(PRO_QUOTA, { workspaceBytes: -1 }),
    ).toThrow(BillingConfigError);
    expect(() =>
      mergePlanQuotaOverride(PRO_QUOTA, { workspaceBytez: 1 }),
    ).toThrow(BillingConfigError);
  });

  it("calculates credit dollars from cost before token fallback", () => {
    expect(
      calculateAiCredits(
        {
          totalCost: 0.0021,
          totalInputTokens: 100_000,
          totalOutputTokens: 100_000,
        },
        {
          minimumUsdPerRun: 0,
          roundingDecimalPlaces: 6,
          fallbackUsdPer1KTokens: 0.001,
        },
      ),
    ).toBe(0.0021);

    expect(
      calculateAiCredits(
        { totalCost: 0.0002 },
        {
          minimumUsdPerRun: 0.001,
          roundingDecimalPlaces: 6,
          fallbackUsdPer1KTokens: 0.001,
        },
      ),
    ).toBe(0.001);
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
          minimumUsdPerRun: 0,
          roundingDecimalPlaces: 6,
          fallbackUsdPer1KTokens: 0.001,
        },
      ),
    ).toBe(0.003001);

    expect(
      calculateAiCredits(
        { totalCost: null, totalInputTokens: 200, totalOutputTokens: 200 },
        {
          minimumUsdPerRun: 0,
          roundingDecimalPlaces: 6,
          fallbackUsdPer1KTokens: 0.001,
        },
      ),
    ).toBe(0.0004);

    expect(
      calculateAiCredits(
        {
          totalCost: 0,
          totalInputTokens: 0,
          totalOutputTokens: 0,
          totalCacheReadTokens: 0,
        },
        {
          minimumUsdPerRun: 0.001,
          roundingDecimalPlaces: 6,
          fallbackUsdPer1KTokens: 0.001,
        },
      ),
    ).toBe(0);
  });

  it("rejects negative, NaN, and infinite usage values", () => {
    const rules = {
      minimumUsdPerRun: 0,
      roundingDecimalPlaces: 6,
      fallbackUsdPer1KTokens: 0.001,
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

  it("rejects calculated credit dollars outside the finite number range", () => {
    expect(() =>
      calculateAiCredits(
        { totalCost: Number.MAX_VALUE },
        {
          minimumUsdPerRun: 0,
          roundingDecimalPlaces: 6,
          fallbackUsdPer1KTokens: 0.001,
        },
      ),
    ).toThrow(BillingConfigError);
  });
});
