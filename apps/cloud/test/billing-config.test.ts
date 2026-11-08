import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { BILLING_UNLIMITED_QUOTA } from "@liaoran/shared";

import {
  BillingConfigError,
  calculateAiCredits,
  mergePlanQuotaOverride,
  parseAiCreditRules,
  parsePlanQuotas,
  readAiCreditRules,
  readAiUsageDetailMode,
  readPlanConfig,
  readPlanQuotas,
} from "../src/lib/billing/config";

const FREE_QUOTA = {
  aiCredits: 1,
  agentAutoRunsPerDay: 24,
  workspaceBytes: 10 * 1024 ** 3,
  maxFileBytes: 10_485_760,
};

const PRO_QUOTA = {
  aiCredits: 10,
  agentAutoRunsPerDay: 128,
  workspaceBytes: 10 * 1024 ** 3,
  maxFileBytes: 100 * 1024 ** 2,
};

const MAX_QUOTA = {
  aiCredits: 20,
  agentAutoRunsPerDay: 512,
  workspaceBytes: 10 * 1024 ** 3,
  maxFileBytes: BILLING_UNLIMITED_QUOTA,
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
  it("defaults unknown detail modes to full retention without interrupting accounting", () => {
    for (const value of [undefined, null, "", "errors", "of", false, {}]) {
      expect(readAiUsageDetailMode({ AI_USAGE_DETAIL_MODE: value })).toBe(
        "all",
      );
    }
    expect(readAiUsageDetailMode(undefined)).toBe("all");
    expect(readAiUsageDetailMode({ AI_USAGE_DETAIL_MODE: "all" })).toBe("all");
    expect(readAiUsageDetailMode({ AI_USAGE_DETAIL_MODE: "unpriced" })).toBe(
      "unpriced",
    );
    expect(readAiUsageDetailMode({ AI_USAGE_DETAIL_MODE: " OFF " })).toBe(
      "off",
    );
  });

  it("reads the runtime quota and credit configuration", () => {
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
      costMultiplier: 1,
      minimumUsdPerRun: 0,
      roundingDecimalPlaces: 6,
    });
  });

  it("rejects invalid JSON with typed errors", () => {
    expect(() => parsePlanQuotas("{")).toThrow(BillingConfigError);
    expect(() => parsePlanQuotas("{")).toThrow(/BILLING_PLAN_QUOTAS_JSON/);

    expect(() => parseAiCreditRules("{")).toThrow(BillingConfigError);
    expect(() => parseAiCreditRules("{")).toThrow(/AI_CREDIT_RULES_JSON/);
  });

  it("applies markup before rounding and minimum charges, while preserving free usage", () => {
    const rules = { ...readAiCreditRules(env), costMultiplier: 1.2 };
    expect(calculateAiCredits(0.01, rules)).toBe(0.012);
    expect(calculateAiCredits(0.000123, rules)).toBe(0.000148);
    expect(
      calculateAiCredits(
        0.0001,
        { ...rules, minimumUsdPerRun: 0.001 },
      ),
    ).toBe(0.001);
    expect(
      calculateAiCredits(
        0,
        { ...rules, minimumUsdPerRun: 0.001 },
      ),
    ).toBe(0);
  });

  it("keeps old configuration at 1x and rejects invalid multipliers", () => {
    const { costMultiplier: _old, ...legacy } = readAiCreditRules(env);
    expect(parseAiCreditRules(legacy).costMultiplier).toBe(1);
    for (const costMultiplier of [0, -1, 0.9, NaN, Infinity, "1.2", null]) {
      expect(() => parseAiCreditRules({ ...legacy, costMultiplier })).toThrow(
        BillingConfigError,
      );
    }
    expect(() =>
      calculateAiCredits(
        Number.MAX_VALUE,
        { ...legacy, costMultiplier: 2 },
      ),
    ).toThrow(BillingConfigError);
  });

  it("accepts an object var with human-readable sizes", () => {
    const config = {
      free: { ...FREE_CONFIG, workspaceBytes: "100MB", maxFileBytes: "1MB" },
      pro: { ...PRO_CONFIG, workspaceBytes: "500MB", maxFileBytes: "5MB" },
      max: { ...MAX_CONFIG, workspaceBytes: "1GB", maxFileBytes: "10MB" },
    };
    // Passed as an object, the way wrangler delivers a JSON object var
    // (not a JSON string) — sizes normalize to bytes.
    const quotas = parsePlanQuotas(config);
    expect(quotas.free.workspaceBytes).toBe(100 * 1024 ** 2);
    expect(quotas.free.maxFileBytes).toBe(1 * 1024 ** 2);
    expect(quotas.pro.maxFileBytes).toBe(5 * 1024 ** 2);
    expect(quotas.max.workspaceBytes).toBe(1 * 1024 ** 3);
  });

  it("accepts unlimited file quotas as a safe numeric API value", () => {
    const quotas = parsePlanQuotas({
      free: FREE_CONFIG,
      pro: PRO_CONFIG,
      max: { ...MAX_CONFIG, maxFileBytes: " Unlimited " },
    });
    expect(quotas.max.maxFileBytes).toBe(BILLING_UNLIMITED_QUOTA);
    expect(JSON.parse(JSON.stringify(quotas)).max.maxFileBytes).toBe(
      BILLING_UNLIMITED_QUOTA,
    );
    expect(
      mergePlanQuotaOverride(PRO_QUOTA, {
        maxFileBytes: BILLING_UNLIMITED_QUOTA,
      }).maxFileBytes,
    ).toBe(BILLING_UNLIMITED_QUOTA);
  });

  it("rejects quotas above native storage capacity or safe integer bounds", () => {
    for (const limits of [
      { workspaceBytes: 10 * 1024 ** 3 + 1 },
      { maxFileBytes: Number.MAX_SAFE_INTEGER + 1 },
    ]) {
      expect(() =>
        parsePlanQuotas({
          free: FREE_CONFIG,
          pro: { ...PRO_CONFIG, ...limits },
          max: MAX_CONFIG,
        }),
      ).toThrow(BillingConfigError);
      expect(() => mergePlanQuotaOverride(PRO_QUOTA, limits)).toThrow(
        BillingConfigError,
      );
    }
    for (const limits of [
      { workspaceBytes: "11GB" },
      { maxFileBytes: "9007199254740992B" },
    ]) {
      expect(() =>
        parsePlanQuotas({
          free: FREE_CONFIG,
          pro: { ...PRO_CONFIG, ...limits },
          max: MAX_CONFIG,
        }),
      ).toThrow(BillingConfigError);
    }
  });

  it("defaults agentAutoRunsPerDay for configs predating the field", () => {
    // Regression: a running deployment/dev server with the old var
    // shape must keep serving billing reads, not 500 on every request.
    const strip = ({
      agentAutoRunsPerDay: _drop,
      ...rest
    }: typeof FREE_CONFIG) => rest;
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

    expect(() => parsePlanQuotas(invalidFeature)).toThrow(BillingConfigError);
    expect(() => parsePlanQuotas(invalidFeature)).toThrow(/free\.skills/);

    const invalidRules = JSON.stringify({
      costMultiplier: 1,
      minimumUsdPerRun: -0.001,
      roundingDecimalPlaces: 6,
    });

    expect(() => parseAiCreditRules(invalidRules)).toThrow(BillingConfigError);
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

  it("applies the minimum to positive model costs", () => {
    const rules = { ...readAiCreditRules(env), minimumUsdPerRun: 0.001 };
    expect(calculateAiCredits(0.0021, rules)).toBe(0.0021);
    expect(calculateAiCredits(0.0002, rules)).toBe(0.001);
    expect(calculateAiCredits(0, rules)).toBe(0);
  });

  it("does not round up binary noise at a micro-dollar boundary", () => {
    const rules = readAiCreditRules(env);
    expect(calculateAiCredits(0.000123, rules)).toBe(0.000123);
    expect(calculateAiCredits(0.000123000001, rules)).toBe(0.000124);
    expect(calculateAiCredits(1e-25, rules)).toBe(0.000001);
  });

  it("requires a finite nonnegative model cost", () => {
    const rules = readAiCreditRules(env);
    for (const cost of [-0.001, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => calculateAiCredits(cost, rules)).toThrow(BillingConfigError);
    }
    for (const cost of [undefined, null]) {
      // Runtime callers must not silently treat missing prices as known costs.
      // @ts-expect-error Deliberately invalid input to verify the runtime guard.
      expect(() => calculateAiCredits(cost, rules)).toThrow(BillingConfigError);
    }
  });

  it("rejects calculated credit dollars outside the finite number range", () => {
    expect(() =>
      calculateAiCredits(Number.MAX_VALUE, readAiCreditRules(env)),
    ).toThrow(BillingConfigError);
  });
});
