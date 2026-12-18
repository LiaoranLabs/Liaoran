import { env as testEnv } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createGlobalDb, createTenantDb } from "../src/db";
import { PostgresStore } from "../src/db/postgres";
import * as globalSchema from "../src/db/schema/global";
import * as schema from "../src/db/schema/tenant";
import { sandboxAllocation } from "../src/agent/sandbox/allocation";
import { SandboxUsageMeter, type SandboxUsageWindow } from "../src/agent/sandbox/usage";
import { assertCanSpendCredits } from "../src/lib/billing/ai-usage";
import { asBillingLimitError, billingLimitErrorToHttpResponse } from "../src/lib/billing/errors";
import { recordSandboxUsage } from "../src/lib/billing/sandbox-usage";
import { SANDBOX_BASELINE_PRICE } from "../src/lib/billing/sandbox-pricing";

async function fixture(credits = 1) {
  const userId = crypto.randomUUID();
  const postgres = testEnv.HYPERDRIVE;
  const now = new Date();
  await createGlobalDb(postgres).insert(globalSchema.user).values({
    id: userId, name: "Sandbox test", email: `${userId}@test.local`, createdAt: now, updatedAt: now,
  });
  const db = createTenantDb(new PostgresStore(postgres, userId), async () => {});
  const quota = {
    aiCredits: credits, maxFileBytes: "1MB", maxTasks: 100, maxProjects: 10,
    agentAutoRunsPerDay: 100, skills: true, mcpAccess: true, codeExecution: true,
    webAccess: true, customAgents: true, sandbox: true,
  };
  const rules = { costMultiplier: 1.2, minimumUsdPerRun: 0, roundingDecimalPlaces: 6 };
  const env = {
    HYPERDRIVE: postgres,
    BILLING_PLAN_QUOTAS_JSON: { free: quota, pro: quota, max: quota },
    AI_CREDIT_RULES_JSON: rules,
    AI_USAGE_DETAIL_MODE: "off",
  } as unknown as Env;
  await assertCanSpendCredits(env, userId, db, now);
  const window: SandboxUsageWindow = {
    sessionId: crypto.randomUUID(), ...sandboxAllocation("basic"), from: now.getTime(), to: now.getTime() + 60_000,
    cpuSeconds: 1.5, cpuSource: "measured", costBefore: 0, rules,
  };
  const settle = (value = window) => recordSandboxUsage(env, db, "wb-user", value);
  const read = async () => ({
    details: await db.select().from(schema.aiUsageCosts),
    periods: await db.select().from(schema.usagePeriods),
    tasks: await db.select().from(schema.agentTasks),
    wallets: await db.select().from(schema.creditWallets),
  });
  return { db, env, window, settle, read };
}

describe("Sandbox credit settlement", () => {
  it("uses the existing cost ledger without an Agent Task, model tokens or run counts", async () => {
    const f = await fixture();
    await assertCanSpendCredits(f.env, f.db.userId, f.db);
    await f.settle();
    const { details, periods, tasks } = await f.read();
    expect(tasks).toEqual([]);
    expect(details).toHaveLength(1);
    expect(details[0]).toMatchObject({
      agentTaskId: null, provider: "cloudflare", model: "sandbox/basic",
      pricing: { kind: "sandbox", method: "estimated", sandbox: { diskGbSeconds: 1200, credits: 0.000432 } },
    });
    expect(periods[0]).toMatchObject({ aiInputTokens: 0, aiOutputTokens: 0, aiCacheReadTokens: 0, aiRunCount: 0 });
    expect(periods[0].aiCreditsUsed).toBeCloseTo(0.000432, 9);
    expect(periods[0].aiCost).toBeCloseTo(0.00036, 9);
  });

  it("deduplicates concurrent and retried settlement in the ledger and period atomically", async () => {
    const f = await fixture();
    await Promise.all([f.settle(), f.settle(), f.settle()]);
    await f.settle();
    const { details, periods } = await f.read();
    expect(details).toHaveLength(1);
    expect(periods[0].aiCreditsUsed).toBeCloseTo(0.000432, 9);
    expect(periods[0].aiCost).toBeCloseTo(0.00036, 9);
  });

  it("keeps separate receipts for different allocations using the same unit prices", async () => {
    const f = await fixture();
    await f.settle({ ...f.window, instanceType: "basic" });
    await f.settle({
      ...f.window, instanceType: "standard-4", from: f.window.to, to: f.window.to + 60_000,
    });
    const { details } = await f.read();
    expect(details).toHaveLength(2);
    expect(details).toEqual(expect.arrayContaining([
      expect.objectContaining({ model: "sandbox/basic" }),
      expect.objectContaining({ model: "sandbox/standard-4" }),
    ]));
  });

  it("recovers an acknowledged-lost commit through the persisted meter without charging twice", async () => {
    const f = await fixture();
    const values = new Map<string, unknown>();
    const storage = {
      get: async (key: string) => structuredClone(values.get(key)),
      put: async (key: string, value: unknown) => { values.set(key, structuredClone(value)); },
    } as unknown as DurableObjectStorage;
    let fail = true;
    const settle = async (window: SandboxUsageWindow) => {
      await f.settle(window);
      if (fail) { fail = false; throw new Error("ack lost"); }
    };
    const price = async () => SANDBOX_BASELINE_PRICE;
    const create = () => new SandboxUsageMeter(storage, () => f.window.rules, settle, price, () => sandboxAllocation("basic"));
    const meter = create();
    await meter.update(f.window.from, null);
    await expect(meter.close(f.window.to)).rejects.toThrow("ack lost");
    await create().close();
    const { details, periods } = await f.read();
    expect(details).toHaveLength(1);
    expect(details[0]).toMatchObject({
      model: "sandbox/basic",
      pricing: { sandbox: { cpuSource: "estimated", cpuSeconds: 1.5 } },
    });
    expect(periods[0].aiCreditsUsed).toBeCloseTo(0.000432, 9);
  });

  it("blocks further spending after Sandbox consumes the allowance", async () => {
    const f = await fixture(0.0001);
    await assertCanSpendCredits(f.env, f.db.userId, f.db);
    await f.settle();
    await expect(assertCanSpendCredits(f.env, f.db.userId, f.db)).rejects.toMatchObject({ code: "ai_credits_exhausted" });
  });

  it("uses purchased credits for allowance overage exactly once", async () => {
    const f = await fixture(0.0001);
    await f.db.insert(schema.creditWallets).values({ balance: 1, granted: 1 });
    await Promise.all([f.settle(), f.settle()]);
    const { wallets, periods } = await f.read();
    expect(wallets[0].used).toBeCloseTo(0.000332, 9);
    expect(wallets[0].balance).toBeCloseTo(0.999668, 7);
    expect(periods[0].aiPurchasedCreditsUsed).toBeCloseTo(0.000332, 9);
    await expect(assertCanSpendCredits(f.env, f.db.userId, f.db)).resolves.toBeDefined();
  });

  it("preserves the billing-period origin when a settlement is retried later", async () => {
    const f = await fixture();
    const [original] = (await f.read()).periods;
    await assertCanSpendCredits(f.env, f.db.userId, f.db, new Date(new Date(original.periodEnd).getTime() + 1000));
    await f.settle();
    const { periods } = await f.read();
    expect(periods.find((period) => period.id === original.id)!.aiCreditsUsed).toBeCloseTo(0.000432, 9);
    expect(periods.find((period) => period.id !== original.id)!.aiCreditsUsed).toBe(0);
  });

  it("still rejects ownerless model usage after the migration", async () => {
    const f = await fixture();
    await expect(f.db.insert(schema.aiUsageCosts).values({
      provider: "cloudflare", model: "model", pricing: { provider: "cloudflare", model: "model", source: "cloudflare", status: "calculated", totalUsd: 0, version: null },
    })).rejects.toThrow();
  });

  it("restores credit errors transported over RPC to the existing billing response", () => {
    const error = asBillingLimitError(new Error("AI credit quota exhausted"));
    expect(error?.code).toBe("ai_credits_exhausted");
    expect(billingLimitErrorToHttpResponse(error!)).toMatchObject({ status: 402, body: { code: "ai_credits_exhausted", billingUrl: "/settings/billing" } });
  });
});
