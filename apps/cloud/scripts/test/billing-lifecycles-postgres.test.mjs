import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { migratePostgres } from "../lib/postgres-migrations.mjs";
import {
  createTestDatabase,
  temporaryMigrations,
} from "../lib/postgres-test-database.mjs";
import { createTestSourceLoader } from "../lib/test-source-loader.mjs";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const load = createTestSourceLoader(root);
const source = (path) => resolve(root, `cloud/src/${path}`);
const billing = (path) => source(`lib/billing/${path}.ts`);
const log = { info() {}, warn() {}, error() {} };
const recording = (dependencies, warnings) => ({
  ...dependencies,
  [source("lib/log.ts")]: { log: { ...log, warn: (_tag, message) => warnings.push(message) }, errorMessage: String },
});
const day = 86_400_000;

async function database(t, options) {
  const fixture = await createTestDatabase();
  t.after(() => fixture.drop());
  await migratePostgres({ connectionString: fixture.connectionString, ...options });
  const postgres = { connectionString: fixture.connectionString };
  const { PostgresStore, createGlobalDb } = load(source("db/postgres.ts"), {
    "../lib/sql-log": { tracePostgresQuery: (_, __, ___, ____, execute) => execute() },
  });
  const dependencies = {
    [source("db/postgres.ts")]: { PostgresStore },
    [source("lib/log.ts")]: { log, errorMessage: String },
    [source("db/index.ts")]: { createGlobalDb },
  };
  return { postgres, dependencies, PostgresStore, sql: new PostgresStore(postgres).sql };
}

let customerSequence = 0;

function fakeStripe() {
  const customers = [];
  const subscriptions = [];
  const sessions = [];
  const schedules = [];
  const invoices = [];
  const requests = [];
  const inactiveProducts = new Set();
  const portal = { flowError: null };
  const fetcher = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method ?? "GET";
    const body = new URLSearchParams(String(init.body ?? ""));
    const headers = new Headers(init.headers);
    requests.push({ method, path: url.pathname, query: url.searchParams, body, headers });
    if (url.pathname === "/v1/customers") {
      const key = headers.get("Idempotency-Key");
      let customer = customers.find((entry) => entry.key === key);
      if (!customer) {
        customer = { id: `cus_created_${++customerSequence}`, key, email: body.get("email"), userId: body.get("metadata[userId]") };
        customers.push(customer);
      }
      return Response.json({ id: customer.id });
    }
    if (url.pathname === "/v1/subscriptions") {
      assert.equal(url.searchParams.get("status"), "all");
      return Response.json({ has_more: false, data: subscriptions.filter((entry) => entry.customer === url.searchParams.get("customer")) });
    }
    if (url.pathname === "/v1/invoices") {
      assert.equal(url.searchParams.get("status"), "paid");
      return Response.json({ has_more: false, data: invoices.filter((entry) => entry.customer === url.searchParams.get("customer")) });
    }
    if (url.pathname === "/v1/prices") {
      const expandProduct = url.searchParams.getAll("expand[]").includes("data.product");
      return Response.json({
        data: url.searchParams.getAll("lookup_keys[]").map((lookup_key) => ({
          id: `price_${lookup_key}`,
          lookup_key,
          active: true,
          product: expandProduct
            ? { id: `prod_${lookup_key}`, active: !inactiveProducts.has(lookup_key) }
            : `prod_${lookup_key}`,
        })),
      });
    }
    if (url.pathname === "/v1/checkout/sessions" && method === "GET") {
      return Response.json({ has_more: false, data: sessions.filter((entry) =>
        entry.customer === url.searchParams.get("customer") && entry.status === url.searchParams.get("status")) });
    }
    if (url.pathname === "/v1/checkout/sessions") {
      const id = `cs_${sessions.length + 1}`;
      const session = { id, status: "open", mode: body.get("mode"), customer: body.get("customer"), url: `https://stripe.example.test/${id}`, body };
      sessions.push(session);
      return Response.json(session);
    }
    const expired = /^\/v1\/checkout\/sessions\/([^/]+)\/expire$/.exec(url.pathname);
    if (expired && method === "POST") {
      const session = sessions.find((entry) => entry.id === expired[1]);
      session.status = "expired";
      return Response.json(session);
    }
    const scheduled = /^\/v1\/subscription_schedules\/([^/]+)(\/release)?$/.exec(url.pathname);
    if (scheduled) {
      const schedule = schedules.find((entry) => entry.id === scheduled[1]);
      if (scheduled[2]) {
        if (!subscriptions.some((entry) => entry.schedule === schedule.id))
          return Response.json({ error: { message: "schedule already released" } }, { status: 400 });
        for (const entry of subscriptions) if (entry.schedule === schedule.id) entry.schedule = null;
      }
      return Response.json(schedule);
    }
    if (url.pathname === "/v1/billing_portal/sessions") {
      const flow = body.get("flow_data[type]");
      if (flow && portal.flowError) return Response.json({ error: { message: "flow rejected" } }, { status: portal.flowError });
      return Response.json({ url: `https://stripe.example.test/portal/${flow ?? "home"}` });
    }
    throw new Error(`Unexpected Stripe request: ${method} ${url.pathname}`);
  };
  return { customers, subscriptions, sessions, schedules, invoices, requests, inactiveProducts, portal, fetcher };
}

function stripeSubscription({ id, customer, status = "active", lookupKey = "pro_monthly", start, end, ...rest }) {
  return {
    id, customer, status, metadata: {}, ...rest,
    items: { data: [{
      id: `si_${id}`,
      current_period_start: Math.floor(start.getTime() / 1000),
      current_period_end: Math.floor(end.getTime() / 1000),
      price: { id: `price_${lookupKey}`, lookup_key: lookupKey },
    }] },
  };
}

test("billing lifecycles use disposable PostgreSQL", async (t) => {
  const { postgres, dependencies, sql, PostgresStore } = await database(t);
  const stripeEnv = {
    HYPERDRIVE: postgres,
    STRIPE_API_BASE_URL: "https://stripe.example.test",
    STRIPE_SECRET_KEY: "sk_test_fixture",
    STRIPE_WEBHOOK_SECRET: "whsec_fixture",
    STRIPE_PRICE_LOOKUP_KEYS_JSON: {
      pro: { monthly: "pro_monthly", yearly: "pro_yearly" },
      max: { monthly: "max_monthly", yearly: "max_yearly" },
    },
    STRIPE_CHECKOUT_SUCCESS_URL: "https://app.example.test/success",
    STRIPE_CHECKOUT_CANCEL_URL: "https://app.example.test/cancel",
    STRIPE_PORTAL_RETURN_URL: "https://app.example.test/billing",
  };
  const stripeConfig = load(billing("stripe-config"), dependencies).readStripeBillingConfig(stripeEnv);
  const { resolveUserEntitlement, createDefaultFreeEntitlement, resolvePlanQuota } = load(billing("entitlements"), dependencies);
  const { saveBillingSubscriptions, readBillingSubscriptions, selectBillingSubscriptionSummary } = load(billing("subscriptions"), dependencies);
  const now = new Date();
  const plan = async (userId, at = now) => (await resolveUserEntitlement(postgres, userId, at)).plan;
  const summary = async (userId, at = now) =>
    selectBillingSubscriptionSummary(await readBillingSubscriptions(postgres, userId), at);
  const subscriptionRows = (userId) =>
    sql.exec(`SELECT * FROM billing_subscriptions WHERE user_id = $1 ORDER BY id`, userId);
  const paymentRows = (userId) => sql.exec(
    `SELECT provider_transaction_id AS id, provider_product_id AS product, amount::float8 AS amount, currency, environment, store,
            period_start, period_end, refunded_at
       FROM billing_subscription_payments WHERE user_id = $1 ORDER BY period_start, provider_transaction_id`,
    userId,
  );
  const customerOf = async (userId) =>
    (await sql.exec(`SELECT stripe_customer_id FROM user_entitlements WHERE user_id = $1`, userId))[0]?.stripe_customer_id ?? null;

  async function user() {
    const id = crypto.randomUUID();
    await sql.exec(`INSERT INTO "user" (id, email, name, created_at, updated_at) VALUES ($1, $2, 'Billing test', $3, $3)`, id, `${id}@example.test`, now);
    await createDefaultFreeEntitlement(postgres, id, now);
    return id;
  }

  function snapshot(userId, values) {
    return {
      userId, providerCustomerId: null, providerProductId: null, status: "active",
      currentPeriodStart: now, environment: "test", observedAt: now, ...values,
    };
  }

  await t.test("expired paid access falls back to another active plan, and a plan in its grace period starts no new credit period", async () => {
    const userId = await user();
    const currentPeriodEnd = new Date(now.getTime() + day);
    const graceEnd = new Date(now.getTime() + 3 * day);
    await saveBillingSubscriptions(postgres, [
      snapshot(userId, { provider: "stripe", providerSubscriptionId: "sub_max", plan: "max", currentPeriodEnd }),
      snapshot(userId, { provider: "revenuecat", providerSubscriptionId: userId, plan: "pro", status: "grace", currentPeriodEnd: graceEnd }),
    ]);
    const initial = await resolveUserEntitlement(postgres, userId, now);
    assert.equal(initial.plan, "max");
    assert.deepEqual([initial.currentPeriodStart, initial.currentPeriodEnd], [now, currentPeriodEnd]);
    const afterMax = await resolveUserEntitlement(postgres, userId, currentPeriodEnd);
    assert.equal(afterMax.plan, "pro");
    assert.deepEqual(afterMax.currentPeriodEnd, graceEnd);
    assert.deepEqual(afterMax.period, initial.period);
    const expired = new Date(now.getTime() + 4 * day);
    assert.equal(await plan(userId, expired), "free");
    assert.equal((await summary(userId, expired)).status, "expired");
  });

  const utc = (text) => new Date(`${text}Z`);
  const creditPeriod = async (userId, at) => {
    const { currentPeriodStart, currentPeriodEnd } = await resolveUserEntitlement(postgres, userId, utc(at));
    return [currentPeriodStart.toISOString().slice(0, 16), currentPeriodEnd.toISOString().slice(0, 16)];
  };
  const subscribed = (userId, start, end, values) => saveBillingSubscriptions(postgres, [snapshot(userId, {
    provider: "revenuecat", providerSubscriptionId: userId, plan: "pro", currentPeriodStart: utc(start), currentPeriodEnd: utc(end), ...values,
  })]);

  await t.test("credits reset with the paid plan, and the free period continues from where the plan ended", async () => {
    const userId = await user();
    await subscribed(userId, "2031-01-20T10:00", "2031-02-20T10:00");
    assert.deepEqual(await creditPeriod(userId, "2031-01-25T00:00"), ["2031-01-20T10:00", "2031-02-20T10:00"]);
    assert.deepEqual(await creditPeriod(userId, "2031-02-20T10:03"), ["2031-01-20T10:00", "2031-02-20T10:00"]);
    await subscribed(userId, "2031-02-20T10:07", "2031-03-20T10:00");
    assert.deepEqual(await creditPeriod(userId, "2031-02-20T10:08"), ["2031-02-20T10:07", "2031-03-20T10:00"]);
    assert.deepEqual(await creditPeriod(userId, "2031-01-25T00:00"), ["2031-02-20T10:07", "2031-03-20T10:00"]);
    assert.deepEqual(await creditPeriod(userId, "2031-04-25T00:00"), ["2031-04-20T10:00", "2031-05-20T10:00"]);
    assert.equal(await plan(userId, utc("2031-04-25T00:00")), "free");
    const [stored] = await sql.exec(`SELECT current_period_start AS start FROM user_entitlements WHERE user_id = $1`, userId);
    assert.equal(new Date(stored.start).toISOString(), "2031-04-20T10:00:00.000Z");
  });

  await t.test("a plan paid for more than a month resets credits every month on its billing day, and the last month ends with the plan", async () => {
    const yearly = await user();
    await subscribed(yearly, "2031-01-31T08:00", "2032-01-31T08:00");
    assert.deepEqual(await creditPeriod(yearly, "2031-02-01T00:00"), ["2031-01-31T08:00", "2031-02-28T08:00"]);
    assert.deepEqual(await creditPeriod(yearly, "2031-03-15T00:00"), ["2031-02-28T08:00", "2031-03-31T08:00"]);
    assert.deepEqual(await creditPeriod(yearly, "2032-01-30T00:00"), ["2031-12-31T08:00", "2032-01-31T08:00"]);
    const reportedLate = await user();
    await subscribed(reportedLate, "2031-05-10T00:00", "2031-08-10T00:05");
    assert.deepEqual(await creditPeriod(reportedLate, "2031-07-20T00:00"), ["2031-07-10T00:00", "2031-08-10T00:05"]);
    const lifetime = await user();
    await subscribed(lifetime, "2031-01-15T00:00", "2031-02-15T00:00", { lifetime: true });
    assert.deepEqual(await creditPeriod(lifetime, "2033-06-20T00:00"), ["2033-06-15T00:00", "2033-07-15T00:00"]);
  });

  await t.test("a plan in its grace period gets new credits only once it is paid again", async () => {
    const userId = await user();
    await subscribed(userId, "2031-01-05T00:00", "2031-02-05T00:00");
    assert.deepEqual(await creditPeriod(userId, "2031-01-06T00:00"), ["2031-01-05T00:00", "2031-02-05T00:00"]);
    assert.deepEqual(await creditPeriod(userId, "2031-02-05T00:10"), ["2031-01-05T00:00", "2031-02-05T00:00"]);
    await subscribed(userId, "2031-01-05T00:00", "2031-02-21T00:00", { status: "grace" });
    assert.deepEqual(await creditPeriod(userId, "2031-02-06T00:00"), ["2031-01-05T00:00", "2031-02-21T00:00"]);
    const { period } = await resolveUserEntitlement(postgres, userId, utc("2031-02-06T00:00"));
    assert.deepEqual(period, { start: utc("2031-01-05T00:00"), end: utc("2031-02-05T00:00") });
    await subscribed(userId, "2031-02-08T12:00", "2031-03-05T00:00");
    assert.deepEqual(await creditPeriod(userId, "2031-02-08T12:01"), ["2031-02-08T12:00", "2031-03-05T00:00"]);
  });

  const tenantSchema = { [source("db/schema/tenant.ts")]: load(source("db/schema/tenant.ts")) };
  const { createTenantDb } = load(source("db/index.ts"), {
    ...tenantSchema,
    "../lib/sql-log": { instrumentPostgresForSqlLog() {}, tracePostgresQuery: (_, __, ___, ____, execute) => execute() },
  });
  const usage = load(billing("usage-periods"), { ...dependencies, ...tenantSchema });
  const tenantOf = (userId) => {
    const tenant = new PostgresStore(postgres, userId);
    return { tenant, db: createTenantDb(tenant, async () => {}) };
  };

  await t.test("a provider that moves the end of a period keeps its usage, and the backoffice reads the current period and lists each period", async () => {
    const userId = await user();
    const { tenant, db } = tenantOf(userId);
    const spend = async (at) => {
      const { period } = await resolveUserEntitlement(postgres, userId, utc(at));
      await usage.incrementAiUsagePeriod(db, period, { credits: 2, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cost: 0, runCount: 1 }, 10);
      return usage.getOrCreateCurrentUsagePeriod(db, period);
    };
    await subscribed(userId, "2031-06-01T00:00", "2031-07-01T00:00");
    const first = await spend("2031-06-10T00:00");
    await subscribed(userId, "2031-06-01T00:00", "2031-07-01T00:02");
    const second = await spend("2031-07-01T00:01");
    assert.deepEqual([second.id, second.aiCreditsUsed], [first.id, 4]);
    assert.deepEqual(await creditPeriod(userId, "2031-07-01T00:01"), ["2031-06-01T00:00", "2031-07-01T00:02"]);
    const { period } = await resolveUserEntitlement(postgres, userId, utc("2031-07-01T00:01"));
    await usage.refreshWorkspaceUsageSnapshot(db, period, 7, utc("2031-07-01T00:01"));
    await tenant.sql.exec(`INSERT INTO usage_periods (id, period_start, period_end, ai_credits_used) VALUES ('later', '2031-06-20T00:00:00.000Z', '2031-07-20T00:00:00.000Z', 9)`);
    assert.deepEqual(
      (await tenant.sql.exec(`SELECT id, period_end, ai_credits_used, workspace_bytes_snapshot AS bytes FROM usage_periods ORDER BY period_start`)).map(Object.values),
      [[first.id, "2031-07-01T00:00:00.000Z", 4, 7], ["later", "2031-07-20T00:00:00.000Z", 9, 0]],
    );
    const { getBackofficeUserDetail } = load(source("lib/backoffice/service.ts"), {
      ...dependencies,
      [source("lib/backoffice/admin.ts")]: { BackofficeHttpError: Error },
      [source("lib/backoffice/entitlements.ts")]: { resolveBackofficeEffectiveEntitlement: async () => null },
    });
    const detail = await getBackofficeUserDetail({ postgres, env: {}, userId });
    assert.equal(detail.usage.aiCreditsUsed, 4);
    assert.deepEqual(detail.usageHistory.map((period) => [period.periodStart, period.aiCreditsUsed, period.aiRunCount]), [
      ["2031-06-20T00:00:00.000Z", 9, 0],
      ["2031-06-01T00:00:00.000Z", 4, 2],
    ]);
  });

  await t.test("inactive subscriptions never grant access and a plan grant does", async () => {
    const userId = await user();
    await saveBillingSubscriptions(postgres, [
      snapshot(userId, { provider: "stripe", providerSubscriptionId: "sub_past_due", plan: "max", status: "past_due", currentPeriodEnd: new Date(now.getTime() + day) }),
    ]);
    assert.equal(await plan(userId), "free");
    await sql.exec(`UPDATE user_entitlements SET override_json = '{"plan":"pro"}' WHERE user_id = $1`, userId);
    assert.equal(await plan(userId), "pro");
  });

  await t.test("a caller's older copy of the subscription cannot move the credit period back", async () => {
    const userId = await user();
    await subscribed(userId, "2031-10-01T00:00", "2031-11-01T00:00");
    assert.deepEqual(await creditPeriod(userId, "2031-10-02T00:00"), ["2031-10-01T00:00", "2031-11-01T00:00"]);
    const outdated = await readBillingSubscriptions(postgres, userId);
    await subscribed(userId, "2031-10-15T00:00", "2031-11-15T00:00", { plan: "max" });
    assert.deepEqual(await creditPeriod(userId, "2031-10-16T00:00"), ["2031-10-15T00:00", "2031-11-15T00:00"]);
    const fromOutdated = await resolveUserEntitlement(postgres, userId, utc("2031-10-16T00:00"), { subscriptions: outdated });
    assert.deepEqual(fromOutdated.period, { start: utc("2031-10-15T00:00"), end: utc("2031-11-15T00:00") });
    assert.deepEqual(await creditPeriod(userId, "2031-10-16T00:00"), ["2031-10-15T00:00", "2031-11-15T00:00"]);
  });

  const { resolveCreditUsagePeriod, assertCanSpendCredits } = load(billing("ai-usage"), {
    ...dependencies,
    ...tenantSchema,
    ...Object.fromEntries([
      source("services/ai-consent.ts"), source("services/agent-task.ts"), source("lib/ai-provider/pricing/store.ts"),
      source("lib/ai-provider/usage-cost.ts"), billing("usage-costs"),
    ].map((path) => [path, {}])),
  });
  const quota = (aiCredits) => ({
    aiCredits, maxFileBytes: 1, maxTasks: null, maxProjects: null, skills: false, mcpAccess: false,
    codeExecution: false, webAccess: false, customAgents: false, sandbox: false,
  });
  const aiEnv = {
    HYPERDRIVE: postgres,
    BILLING_PLAN_QUOTAS_JSON: { free: quota(1), pro: quota(2), max: quota(3) },
    AI_CREDIT_RULES_JSON: { minimumUsdPerRun: 0, roundingDecimalPlaces: 6 },
  };

  const { recordSandboxUsage } = load(billing("sandbox-usage"), {
    ...dependencies,
    ...tenantSchema,
    [billing("ai-usage")]: { resolveCreditUsagePeriod },
  });
  const sandboxWindow = (from) => ({
    sessionId: crypto.randomUUID(),
    instanceType: "standard-2",
    diskGb: 20,
    from,
    to: from + 60_000,
    cpuSeconds: 1.5,
    cpuSource: "measured",
    costBefore: 0,
    rules: { costMultiplier: 1.2, minimumUsdPerRun: 0, roundingDecimalPlaces: 6 },
  });

  await t.test("Sandbox merges checkpoints and a partial stop, while spending Credits once per checkpoint", async () => {
    const { tenant, db } = tenantOf(await user());
    const env = {
      ...aiEnv,
      AI_USAGE_DETAIL_MODE: "off",
      BILLING_PLAN_QUOTAS_JSON: { ...aiEnv.BILLING_PLAN_QUOTAS_JSON, free: quota(0.0001) },
    };
    const settle = (window) => recordSandboxUsage(env, db, "workbench", window);
    await tenant.sql.exec("INSERT INTO credit_wallets (balance, granted) VALUES (1, 1)");

    const first = sandboxWindow(now.getTime());
    const second = { ...first, from: first.to, to: first.to + 60_000, cpuSource: "estimated", costBefore: 0.00111 };
    const last = { ...first, from: second.to, to: second.to + 30_000, cpuSeconds: 0.75, costBefore: 0.00222 };
    await settle(first);
    const [checkpoint] = await tenant.sql.exec("SELECT ai_credits_used FROM usage_periods");
    assert.equal(checkpoint.ai_credits_used, 0.001332);

    await Promise.all([settle(second), settle(second)]);
    await settle(last);
    await settle(second);
    await settle(first);
    await assert.rejects(settle({ ...last, to: last.to + 30_000 }), /overlaps an existing charge/);

    const receipts = await tenant.sql.exec("SELECT cost_usd, pricing, created_at FROM ai_usage_costs");
    assert.equal(receipts.length, 1);
    const [receipt] = receipts;
    assert.equal(receipt.created_at, now.toISOString());
    assert.ok(Math.abs(receipt.cost_usd - 0.002775) < 1e-12);
    const { sandbox } = receipt.pricing;
    assert.deepEqual(
      [sandbox.from, sandbox.to, sandbox.cpuSource, sandbox.cpuSeconds, sandbox.estimatedCpuSeconds, sandbox.memoryGibSeconds, sandbox.diskGbSeconds, sandbox.credits],
      [first.from, last.to, "mixed", 3.75, 1.5, 900, 3000, 0.00333],
    );
    assert.ok(Math.abs(sandbox.durableObjectGbSeconds - 19.2) < 1e-12);
    const [period] = await tenant.sql.exec("SELECT ai_credits_used, ai_purchased_credits_used, ai_cost, ai_run_count FROM usage_periods");
    const [wallet] = await tenant.sql.exec("SELECT used::float8 AS used FROM credit_wallets");
    assert.equal(period.ai_run_count, 0);
    assert.equal(period.ai_cost, receipt.cost_usd);
    assert.equal(period.ai_credits_used.toFixed(6), "0.003330");
    assert.equal(period.ai_purchased_credits_used.toFixed(6), "0.003230");
    assert.equal(wallet.used.toFixed(6), "0.003230");
  });

  await t.test("Sandbox respects session, quote and billing period boundaries and recognizes legacy receipts", async () => {
    const userId = await user();
    const { tenant, db } = tenantOf(userId);
    const { period } = await resolveUserEntitlement(postgres, userId, now);
    const settle = (window) => recordSandboxUsage(aiEnv, db, "workbench", window);
    const legacy = sandboxWindow(period.end.getTime() - 180_000);
    const legacyId = `sandbox:${legacy.sessionId}:${legacy.from}:${legacy.to}`;
    await tenant.sql.exec(
      `INSERT INTO ai_usage_costs (id, provider, model, pricing, created_at)
       VALUES ($1, 'cloudflare', 'sandbox/basic', '{"kind":"sandbox"}', $2)`,
      legacyId, new Date(legacy.from).toISOString(),
    );
    await settle(legacy);
    assert.equal((await tenant.sql.exec("SELECT id FROM usage_periods")).length, 0);

    const first = { ...legacy, from: legacy.to, to: legacy.to + 60_000 };
    const price = { version: "updated", rates: { cpu: 0.00003, memory: 0.0000025, disk: 0.00000007, durableObject: 0.0000125 } };
    const second = { ...first, from: first.to, to: first.to + 60_000, price, costBefore: 0.00111 };
    const last = { ...second, from: second.to, to: second.to + 60_000, costBefore: 0.002235 };
    const restarted = { ...sandboxWindow(last.to), price };
    await settle(first);
    await settle(second);
    await settle(last);
    await settle(second);
    await settle(restarted);

    const receipts = await tenant.sql.exec("SELECT id, pricing FROM ai_usage_costs ORDER BY created_at");
    assert.equal(receipts[0].id, legacyId);
    assert.deepEqual(receipts.slice(1).map(({ pricing }) => [pricing.sandbox.from, pricing.sandbox.to]),
      [first, second, last, restarted].map(({ from, to }) => [from, to]));
    assert.notEqual(receipts[1].pricing.version, receipts[2].pricing.version);
    assert.equal(receipts[2].pricing.version, receipts[3].pricing.version);
    const periods = await tenant.sql.exec("SELECT period_start, ai_credits_used FROM usage_periods ORDER BY period_start");
    assert.deepEqual(periods.map(({ period_start }) => period_start), [period.start.toISOString(), period.end.toISOString()]);
    assert.equal(periods[0].ai_credits_used.toFixed(6), "0.002682");
    assert.equal(periods[1].ai_credits_used.toFixed(6), "0.002700");
  });

  await t.test("Free teams have zero included Credits and can spend purchased Credits", async () => {
    const ownerId = await user();
    await saveBillingSubscriptions(postgres, [snapshot(ownerId, {
      provider: "stripe", providerSubscriptionId: `owner:${ownerId}`, plan: "pro",
      currentPeriodEnd: new Date(now.getTime() + day),
    })]);
    const teamId = crypto.randomUUID();
    await sql.exec(
      `INSERT INTO "user" (id, kind, name, owner_user_id, created_at, updated_at)
       VALUES ($1, 'organization', 'Billing test team', $2, $3, $3)`,
      teamId, ownerId, now,
    );
    const { tenant, db } = tenantOf(teamId);
    const team = await resolveUserEntitlement(postgres, teamId, now, { subscriptions: [] });
    assert.equal(resolvePlanQuota(aiEnv, team).aiCredits, 0);

    const afterExpiry = new Date(now.getTime() + 2 * day);
    const owner = await resolveUserEntitlement(postgres, ownerId, afterExpiry);
    assert.equal(owner.plan, "free");
    assert.equal(resolvePlanQuota(aiEnv, owner).aiCredits, 1);
    await assert.rejects(() => assertCanSpendCredits(aiEnv, teamId, db, afterExpiry), {
      code: "ai_credits_exhausted",
    });

    await tenant.sql.exec(`INSERT INTO credit_wallets (balance, granted) VALUES (0.5, 0.5)`);
    assert.equal((await assertCanSpendCredits(aiEnv, teamId, db, afterExpiry)).quota.aiCredits, 0);
    const { period, allowance } = await resolveCreditUsagePeriod(aiEnv, db, afterExpiry);
    await usage.incrementAiUsagePeriod(db, period, {
      credits: 0.25, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cost: 0, runCount: 1,
    }, allowance);
    const [wallet] = await tenant.sql.exec(`SELECT balance::float8 AS balance FROM credit_wallets`);
    assert.equal(wallet.balance, 0.25);

    await sql.exec(`UPDATE user_entitlements SET override_json = '{"aiCredits":0.75}' WHERE user_id = $1`, teamId);
    const granted = await resolveUserEntitlement(postgres, teamId, afterExpiry);
    assert.equal(resolvePlanQuota(aiEnv, granted).aiCredits, 0.75);
    await sql.exec(`UPDATE user_entitlements SET override_json = NULL WHERE user_id = $1`, teamId);

    await saveBillingSubscriptions(postgres, [snapshot(teamId, {
      provider: "stripe", providerSubscriptionId: `team:${teamId}`, plan: "pro",
      currentPeriodStart: afterExpiry, currentPeriodEnd: new Date(afterExpiry.getTime() + day),
      observedAt: afterExpiry,
    })]);
    const subscriptions = await readBillingSubscriptions(postgres, teamId);
    const paidTeam = await resolveUserEntitlement(postgres, teamId, afterExpiry, { subscriptions });
    assert.equal(resolvePlanQuota(aiEnv, paidTeam).aiCredits, 2);
  });

  await t.test("a charge that settles late goes to the credit period that covers its time", async () => {
    const userId = await user();
    const { tenant, db } = tenantOf(userId);
    const chargedTo = async (at) => (await resolveCreditUsagePeriod(aiEnv, db, utc(at))).period.start.toISOString().slice(0, 10);
    await sql.exec(`UPDATE user_entitlements SET current_period_start = '2032-01-01T00:00:00Z', current_period_end = '2032-02-01T00:00:00Z' WHERE user_id = $1`, userId);
    await tenant.sql.exec(`INSERT INTO usage_periods (id, period_start, period_end) VALUES
      ('pro', '2031-12-01T00:00:00.000Z', '2032-01-01T00:00:00.000Z'), ('max', '2031-12-10T00:00:00.000Z', '2031-12-20T00:00:00.000Z')`);
    assert.equal(await chargedTo("2031-12-15T00:00"), "2031-12-10");
    assert.equal(await chargedTo("2031-12-25T00:00"), "2031-12-01");
    await tenant.sql.exec(`UPDATE usage_periods SET period_end = '2031-12-09T00:00:00.000Z' WHERE id = 'pro'`);
    assert.equal(await chargedTo("2031-12-25T00:00"), "2031-12-10");
    assert.equal(await chargedTo("2032-01-15T00:00"), "2032-01-01");
  });

  function subscriber(observedAt, products) {
    return Response.json({
      request_date_ms: observedAt,
      subscriber: {
        entitlements: Object.fromEntries(products.map(([entitlement]) => [entitlement, {
          product_identifier: entitlement, expires_date: new Date(observedAt + day).toISOString(),
        }])),
        subscriptions: Object.fromEntries(products.map(([entitlement, subscription]) => [entitlement, subscription])),
      },
    });
  }
  const revenueCat = load(billing("revenuecat-webhook"), dependencies);
  const revenueCatConfig = {
    apiBaseUrl: "https://revenuecat.example.test/v1", secretApiKey: "test", entitlementIds: { pro: "pro", max: "max" },
  };

  await t.test("a slow RevenueCat refresh cannot replace a newer snapshot and webhook replays converge", async () => {
    const userId = await user();
    const response = Promise.withResolvers();
    const started = Promise.withResolvers();
    const oldest = now.getTime();
    const sync = revenueCat.syncRevenueCatSubscriber({
      postgres, config: revenueCatConfig, userId,
      fetcher: async () => { started.resolve(); return response.promise; },
    });
    await started.promise;
    const payload = revenueCat.constructRevenueCatWebhookEvent({ api_version: "1.0", event: { type: "EXPIRATION", id: "evt-expired", app_user_id: userId } });
    try {
      const webhook = () => revenueCat.processRevenueCatWebhookEvent({
        postgres, config: revenueCatConfig, payload, fetcher: async () => subscriber(oldest + 1, []),
      });
      await Promise.all([webhook(), webhook()]);
      await webhook();
    } finally {
      response.resolve(subscriber(oldest, [["max", { is_sandbox: false }]]));
      await sync;
    }
    assert.equal(await plan(userId), "free");
    const rows = await subscriptionRows(userId);
    assert.equal(rows.length, 1);
    assert.equal(new Date(rows[0].updated_at).getTime(), oldest + 1);
    assert.equal(rows[0].plan, "free");
  });

  await t.test("RevenueCat decides sandbox access and its store and renewal state are stored as columns", async () => {
    const userId = await user();
    await revenueCat.syncRevenueCatSubscriber({
      postgres, config: revenueCatConfig, userId,
      fetcher: async () => subscriber(now.getTime(), [
        ["pro", { is_sandbox: false, store: "play_store" }],
        ["max", { is_sandbox: true, store: "app_store", unsubscribe_detected_at: now.toISOString() }],
      ]),
    });
    assert.equal(await plan(userId), "max");
    const [row] = await subscriptionRows(userId);
    assert.equal(row.environment, "sandbox");
    assert.equal(row.store, "app_store");
    assert.equal(row.cancel_at_period_end, true);
    const { providerStore, cancelAtPeriodEnd } = await summary(userId);
    assert.equal(providerStore, "app_store");
    assert.equal(cancelAtPeriodEnd, true);
    await revenueCat.syncRevenueCatSubscriber({
      postgres, config: revenueCatConfig, userId,
      fetcher: async () => subscriber(now.getTime() + 1, [["pro", { is_sandbox: false, store: "play_store" }]]),
    });
    assert.equal(await plan(userId), "pro");
    const [renewed] = await subscriptionRows(userId);
    assert.equal(renewed.environment, "production");
    assert.equal(renewed.store, "play_store");
    assert.equal(renewed.cancel_at_period_end, false);
  });

  await t.test("a Google Play base plan is stored as part of the product, as the store SDK names it", async () => {
    const userId = await user();
    const at = (minutes) => new Date(now.getTime() + minutes * 60_000).toISOString();
    await revenueCat.syncRevenueCatSubscriber({
      postgres, config: revenueCatConfig, userId,
      fetcher: async () => Response.json({
        request_date_ms: now.getTime(),
        subscriber: {
          entitlements: { pro: { product_identifier: "pro", product_plan_identifier: "monthly", expires_date: at(5) } },
          subscriptions: { pro: {
            is_sandbox: true, store: "play_store", product_plan_identifier: "monthly", store_transaction_id: "GPA.2",
            purchase_date: at(0), expires_date: at(5), price: { amount: 9, currency: "USD" },
          } },
        },
      }),
    });
    assert.equal(await plan(userId), "pro");
    assert.equal((await summary(userId)).providerProductId, "pro:monthly");
    assert.deepEqual((await paymentRows(userId)).map((row) => [row.id, row.product]), [["GPA.2", "pro:monthly"]]);
  });

  await t.test("a store plan change that waits for the renewal is read from RevenueCat API v2 and named by plan", async () => {
    const env = {
      REVENUECAT_ENTITLEMENT_PLAN_KEYS_JSON: { pro: "pro", max: "max" },
      REVENUECAT_SECRET_API_KEY: "sk_v1",
      REVENUECAT_V2_SECRET_API_KEY: "sk_v2",
    };
    const { readRevenueCatServerBillingConfig } = load(billing("revenuecat-config"), dependencies);
    const { REVENUECAT_V2_SECRET_API_KEY: _, ...withoutV2 } = env;
    assert.equal(readRevenueCatServerBillingConfig(withoutV2).v2SecretApiKey, null);
    assert.equal(readRevenueCatServerBillingConfig(env).v2SecretApiKey, "sk_v2");

    const userId = await user();
    const warnings = [];
    const requests = [];
    const answer = { observedAt: now.getTime(), items: [], status: 200, catalogStatus: 200 };
    const product = (store_identifier, duration) => ({ store_identifier, subscription: { duration } });
    const fetcher = async (url, init) => {
      const { pathname, search } = new URL(url);
      requests.push([pathname + search, init.headers.Authorization]);
      if (pathname.startsWith("/v1/")) return subscriber(answer.observedAt, [["max", { is_sandbox: true, store: "app_store" }]]);
      if (pathname === "/v2/projects") return Response.json({ items: [{ id: "proj_test" }] }, { status: answer.catalogStatus });
      if (pathname === "/v2/projects/proj_test/entitlements") {
        return Response.json({ items: [
          { lookup_key: "pro", products: { items: [product("pro_monthly", "P1M"), product("both_plans", "P1M"), product("pro_weekly", "P1W")] } },
          { lookup_key: "max", products: { items: [product("max", "P1M"), product("max_yearly", "P1Y"), product("both_plans", "P1M")] } },
          { lookup_key: "unmapped", products: { items: [product("unrelated", "P1M")] } },
        ] });
      }
      return Response.json({ items: answer.items }, { status: answer.status });
    };
    const mocks = recording(dependencies, warnings);
    const { syncRevenueCatSubscriber } = load(billing("revenuecat-webhook"), mocks);
    const config = { ...revenueCatConfig, v2SecretApiKey: "test-v2" };
    const synced = async (items, { status = 200, using = config } = {}) => {
      Object.assign(answer, { observedAt: answer.observedAt + 1, items, status });
      await syncRevenueCatSubscriber({ postgres, config: using, userId, fetcher });
      return (await readBillingSubscriptions(postgres, userId))[0].pendingProductId;
    };
    const waiting = (environment, store_identifier, gives_access = true) =>
      ({ environment, gives_access, pending_changes: { product: { store_identifier } } });
    const subscriptions = [`/v2/projects/proj_test/customers/${userId}/subscriptions?limit=100`, "Bearer test-v2"];
    const v1 = [`/v1/subscribers/${userId}`, "Bearer test"];

    assert.equal(await synced([waiting("sandbox", "pro_monthly")]), "pro_monthly");
    assert.deepEqual(requests, [
      v1,
      ["/v2/projects?limit=1", "Bearer test-v2"],
      subscriptions,
    ]);
    requests.length = 0;
    assert.equal(await synced([waiting("production", "pro_monthly")]), null);
    assert.deepEqual(requests, [v1, subscriptions]);
    assert.equal(await synced([waiting("sandbox", "pro_monthly", false)]), null);
    assert.equal(await synced([waiting("sandbox", "max")]), null);
    assert.equal(await synced([{ environment: "sandbox", gives_access: true, pending_changes: null }]), null);
    assert.equal(await synced([waiting("production", "max_yearly"), waiting("sandbox", "pro_monthly")]), "pro_monthly");
    assert.equal(await synced([], { status: 404 }), null);
    assert.deepEqual(warnings, []);
    assert.equal(await synced([], { status: 500 }), null);
    assert.deepEqual(warnings, ["store state lookup failed"]);
    assert.equal(await plan(userId), "max");
    requests.length = 0;
    assert.equal(await synced([waiting("sandbox", "pro_monthly")], { using: revenueCatConfig }), null);
    assert.deepEqual(requests, [v1]);

    assert.equal(await synced([waiting("sandbox", "pro_monthly")]), "pro_monthly");
    const rows = await readBillingSubscriptions(postgres, userId);
    const { readPendingStoreProducts } = load(billing("revenuecat-v2"), mocks, fetcher);
    const pendingChange = async () =>
      selectBillingSubscriptionSummary(rows, now, stripeConfig, await readPendingStoreProducts(env, rows)).pendingChange;
    warnings.length = 0;
    requests.length = 0;
    answer.catalogStatus = 403;
    assert.deepEqual(await pendingChange(), { plan: null, interval: null });
    assert.deepEqual(warnings, ["store product catalog lookup failed"]);
    answer.catalogStatus = 200;
    assert.deepEqual(await pendingChange(), { plan: "pro", interval: "monthly" });
    assert.deepEqual(requests.map(([path]) => path), [
      "/v2/projects?limit=1",
      "/v2/projects?limit=1",
      "/v2/projects/proj_test/entitlements?expand=items.product&limit=100",
    ]);
    assert.deepEqual(Object.fromEntries(await readPendingStoreProducts(env, rows)), {
      max: { plan: "max", interval: "monthly" },
      max_yearly: { plan: "max", interval: "yearly" },
      both_plans: { plan: "max", interval: "monthly" },
      pro_monthly: { plan: "pro", interval: "monthly" },
    });
    requests.length = 0;
    assert.equal(await readPendingStoreProducts(env, [{ provider: "stripe", pendingProductId: "pro_monthly" }]), null);
    assert.equal(await readPendingStoreProducts(withoutV2, rows), null);
    assert.deepEqual(requests, []);
  });

  await t.test("a store plan change that waits for the renewal is not stored as a cancellation", async () => {
    const userId = await user();
    const answer = { observedAt: now.getTime(), waiting: [] };
    const fetcher = async (url) => {
      const { pathname } = new URL(url);
      if (pathname.startsWith("/v1/")) {
        return subscriber(answer.observedAt, [
          ["max", { is_sandbox: true, store: "play_store", unsubscribe_detected_at: now.toISOString() }],
        ]);
      }
      if (pathname === "/v2/projects") return Response.json({ items: [{ id: "proj_test" }] });
      return Response.json({ items: answer.waiting });
    };
    const cancelling = async (pending_changes) => {
      Object.assign(answer, {
        observedAt: answer.observedAt + 1,
        waiting: [{ environment: "sandbox", gives_access: true, pending_changes }],
      });
      await revenueCat.syncRevenueCatSubscriber({
        postgres, config: { ...revenueCatConfig, v2SecretApiKey: "waiting-v2" }, userId, fetcher,
      });
      return (await summary(userId)).cancelAtPeriodEnd;
    };

    assert.equal(await cancelling({ product: { store_identifier: "pro_monthly" } }), false);
    assert.equal(await cancelling(null), true);
  });

  await t.test("with RevenueCat API v2 every store payment is recorded at the amount RevenueCat reports", async () => {
    const userId = await user();
    const start = now.getTime();
    const at = (minutes) => start + minutes * 60_000;
    const iso = (minutes) => new Date(at(minutes)).toISOString();
    const warnings = [];
    const requests = [];
    const held = (id, ends) => ({ id, environment: "sandbox", store: "app_store", gives_access: id === "sub_max", current_period_ends_at: ends });
    const paid = (id, product, from, to, gross, values) => ({
      id, product_store_identifier: product, purchased_at: at(from), expiration_date: at(to),
      revenue_in_local_currency: gross == null ? null : { currency: "EUR", gross }, ...values,
    });
    const answer = {
      observedAt: start,
      status: 200,
      latest: { is_sandbox: true, store: "app_store", store_transaction_id: "t3", purchase_date: iso(7), expires_date: iso(12), price: { amount: 24, currency: "EUR" } },
      subscriptions: [
        ...Array.from({ length: 8 }, (_, index) => held(`sub_filler_${index}`, at(-100 - index))),
        held("sub_oldest", at(-20)), held("sub_old", at(-10)), held("sub_pro", at(7)), held("sub_max", at(12)),
      ],
      transactions: {
        sub_old: [paid("t0", "pro", -15, -10, null, { revenue_in_usd: { currency: "USD", gross: 9 } }), paid("open", "pro", -10, 0, 1, { expiration_date: null })],
        sub_pro: [paid("t2", "pro", 5, 7, 5.99), paid("t1", "pro", 0, 5, 12)],
        sub_max: [paid("t3", "max", 7, 12, 24)],
      },
    };
    const { syncRevenueCatSubscriber } = load(billing("revenuecat-webhook"), recording(dependencies, warnings));
    const sync = async () => {
      answer.observedAt += 1;
      requests.length = 0;
      await syncRevenueCatSubscriber({
        postgres, userId,
        config: { ...revenueCatConfig, v2SecretApiKey: "payments-v2" },
        fetcher: async (url) => {
          const { pathname } = new URL(url);
          if (pathname.startsWith("/v1/")) return subscriber(answer.observedAt, [["max", answer.latest]]);
          if (pathname === "/v2/projects") return Response.json({ items: [{ id: "proj_test" }] });
          if (pathname.endsWith("/entitlements")) return Response.json({ items: [] });
          if (pathname.endsWith("/customers/" + userId + "/subscriptions")) return Response.json({ items: answer.subscriptions });
          const [, subscriptionId] = /\/subscriptions\/([^/]+)\/transactions$/.exec(pathname);
          requests.push(subscriptionId);
          return Response.json({ items: answer.transactions[subscriptionId] }, { status: answer.status });
        },
      });
      const rows = await paymentRows(userId);
      return rows.map((row) => [row.id, row.product, row.amount, row.currency, new Date(row.period_end).toISOString(), Boolean(row.refunded_at)]);
    };
    const versions = async () => Object.fromEntries((await sql.exec(
      `SELECT provider_transaction_id AS id, xmin::text AS version FROM billing_subscription_payments WHERE user_id = $1`, userId,
    )).map((row) => [row.id, row.version]));

    const recorded = [
      ["t0", "pro", 9, "USD", iso(-10), false],
      ["t1", "pro", 12, "EUR", iso(5), false],
      ["t2", "pro", 5.99, "EUR", iso(7), false],
      ["t3", "max", 24, "EUR", iso(12), false],
    ];
    assert.deepEqual(await sync(), recorded);
    assert.deepEqual([...requests].sort(), [
      ...Array.from({ length: 6 }, (_, index) => `sub_filler_${index}`), "sub_max", "sub_old", "sub_oldest", "sub_pro",
    ]);
    assert.deepEqual((await paymentRows(userId)).map((row) => [row.environment, row.store]), Array(4).fill(["sandbox", "app_store"]));

    const before = await versions();
    assert.deepEqual(await sync(), recorded);
    const after = await versions();
    assert.deepEqual([after.t0, after.t1, after.t2], [before.t0, before.t1, before.t2]);

    answer.transactions.sub_max = [paid("t3", "max", 7, 9, 12.5)];
    answer.latest = { ...answer.latest, expires_date: iso(9), refunded_at: iso(9) };
    assert.deepEqual((await sync()).at(-1), ["t3", "max", 12.5, "EUR", iso(9), true]);

    answer.status = 500;
    answer.latest = { ...answer.latest, expires_date: iso(10) };
    assert.deepEqual((await sync()).at(-1), ["t3", "max", 12.5, "EUR", iso(10), true]);
    assert.deepEqual(warnings, ["store state lookup failed"]);
    assert.equal(await plan(userId), "max");
  });

  await t.test("each store transaction is recorded once with its price, and a refund marks it", async () => {
    const userId = await user();
    const start = now.getTime();
    const at = (minutes) => new Date(start + minutes * 60_000).toISOString();
    const period = (index, values) => ({
      is_sandbox: true, store: "app_store", store_transaction_id: 2_000_000 + index,
      purchase_date: at(index * 5), expires_date: at(index * 5 + 5), price: { amount: 24, currency: "EUR" }, ...values,
    });
    const sync = (observedAt, products) => revenueCat.syncRevenueCatSubscriber({
      postgres, config: revenueCatConfig, userId, fetcher: async () => subscriber(observedAt, products),
    });
    await sync(start, [["max", period(0)], ["granted", { store: "promotional", purchase_date: at(0), expires_date: at(5) }]]);
    await sync(start + 1, [["max", period(0)]]);
    assert.deepEqual((await paymentRows(userId)).map((row) => row.id), ["2000000"]);
    await sync(start + 2, [
      ["max", period(1)],
      ["pro", period(2, { is_sandbox: false, store: "play_store", store_transaction_id: "GPA.1", price: { amount: 12, currency: "USD" } })],
    ]);
    await sync(start + 3, [["max", period(1, { refunded_at: at(6) })]]);
    const rows = await paymentRows(userId);
    assert.deepEqual(rows.map((row) => [row.id, row.product, row.amount, row.currency, row.environment, row.store, Boolean(row.refunded_at)]), [
      ["2000000", "max", 24, "EUR", "sandbox", "app_store", false],
      ["2000001", "max", 24, "EUR", "sandbox", "app_store", true],
      ["GPA.1", "pro", 12, "USD", "production", "play_store", false],
    ]);
    assert.deepEqual(rows.map((row) => new Date(row.period_end).toISOString()), [at(5), at(10), at(15)]);

    const { getBackofficeUserDetail } = load(source("lib/backoffice/service.ts"), {
      ...dependencies,
      [source("lib/backoffice/admin.ts")]: { BackofficeHttpError: Error },
      [source("lib/backoffice/entitlements.ts")]: { resolveBackofficeEffectiveEntitlement: async () => null },
    });
    const { subscriptionPayments } = await getBackofficeUserDetail({ postgres, env: {}, userId });
    assert.deepEqual(subscriptionPayments.map((payment) => payment.transactionId), ["GPA.1", "2000001", "2000000"]);
    assert.deepEqual(subscriptionPayments[1], {
      provider: "revenuecat", transactionId: "2000001", productId: "max", periodStart: at(5), periodEnd: at(10),
      amount: 24, currency: "EUR", environment: "sandbox", store: "app_store", refundedAt: at(6),
    });
  });

  await t.test("a paid Stripe subscription invoice is read with the amount paid and the period it bought", () => {
    const { normalizeStripeInvoice } = load(billing("stripe-client"));
    const line = (amount, start, end, price) => ({ amount, period: { start, end }, pricing: { price_details: { price } } });
    const invoice = (values) => normalizeStripeInvoice({
      id: "in_1", status: "paid", billing_reason: "subscription_cycle", currency: "usd", amount_paid: 1999,
      period_start: 10, period_end: 20, lines: { data: [line(1999, 100, 200, "price_pro")] }, ...values,
    });
    const read = (values) => {
      const { periodStart, periodEnd, ...rest } = invoice(values);
      return { ...rest, period: [periodStart.getTime() / 1000, periodEnd.getTime() / 1000] };
    };
    assert.deepEqual(read({}), { id: "in_1", amount: 19.99, currency: "USD", priceId: "price_pro", priceLookupKey: null, period: [100, 200] });
    assert.equal(read({ currency: "jpy", amount_paid: 3000 }).amount, 3000);
    assert.equal(read({ currency: "kwd", amount_paid: 2990 }).amount, 2.99);
    assert.deepEqual(
      read({
        billing_reason: "subscription_update", amount_paid: 0,
        lines: { data: [line(-1000, 150, 400, "price_pro"), line(500, 150, 160, "price_addon"), line(2000, 150, 200, "price_max")] },
      }),
      { id: "in_1", amount: 0, currency: "USD", priceId: "price_max", priceLookupKey: null, period: [150, 200] },
    );
    assert.deepEqual(read({ lines: { data: [line(-700, 150, 400, "price_pro")] } }).period, [150, 400]);
    assert.deepEqual(read({ lines: { data: [] } }).period, [10, 20]);
    assert.deepEqual(
      [read({ lines: { data: [{ amount: 1999, period: { start: 1, end: 2 }, price: { id: "price_old", lookup_key: "pro_monthly" } }] } })]
        .map((entry) => [entry.priceId, entry.priceLookupKey]),
      [["price_old", "pro_monthly"]],
    );
    for (const values of [{ status: "open" }, { billing_reason: "manual" }, { amount_paid: undefined }, { currency: null }]) {
      assert.equal(invoice(values), null, JSON.stringify(values));
    }
    assert.equal(normalizeStripeInvoice("in_unexpanded"), null);
  });

  await t.test("every paid Stripe invoice is recorded once with the amount paid, also one settled from account credit", async () => {
    const stripe = fakeStripe();
    const warnings = [];
    const { processStripeWebhookEvent } = load(billing("stripe-webhook"), recording(dependencies, warnings), stripe.fetcher);
    const userId = await user();
    await sql.exec(`UPDATE user_entitlements SET stripe_customer_id = 'cus_invoiced' WHERE user_id = $1`, userId);
    const deliver = (type) => processStripeWebhookEvent({
      postgres, config: stripeConfig, event: { id: crypto.randomUUID(), type, data: { object: { customer: "cus_invoiced" } } },
    });
    const first = Math.floor(now.getTime() / 1000);
    const month = 30 * 86_400;
    const invoice = (id, amount_paid, lines, values) => ({
      id, customer: "cus_invoiced", status: "paid", billing_reason: "subscription_cycle", currency: "usd", amount_paid,
      lines: { data: lines.map(([amount, start, end, price]) => ({ amount, period: { start, end }, pricing: { price_details: { price } } })) },
      ...values,
    });
    stripe.subscriptions.push(stripeSubscription({
      id: "sub_invoiced", customer: "cus_invoiced", lookupKey: "max_monthly",
      start: new Date(first * 1000), end: new Date((first + month) * 1000),
    }));
    stripe.invoices.push(
      invoice("in_upgrade", 0, [[-1000, first + 60, first + month, "price_pro_yearly"], [2000, first + 60, first + month, "price_max_monthly"]], { billing_reason: "subscription_update" }),
      invoice("in_first", 12_000, [[12_000, first, first + 12 * month, "price_pro_yearly"]], { billing_reason: "subscription_create" }),
      invoice("in_draft", 0, [[2000, first + month, first + 2 * month, "price_max_monthly"]], { status: "draft" }),
      invoice("in_other_customer", 500, [[500, first, first + month, "price_pro_monthly"]], { customer: "cus_other" }),
      invoice("in_topup", 500, [[500, first, first, "price_credits"]], { billing_reason: "manual" }),
    );
    await deliver("invoice.paid");
    await deliver("customer.subscription.updated");
    const rows = async () => (await paymentRows(userId)).map((row) => [
      row.id, row.product, row.amount, row.currency, row.environment, row.store,
      new Date(row.period_start).getTime() / 1000 - first, new Date(row.period_end).getTime() / 1000 - first,
    ]);
    const recorded = [
      ["in_first", "pro_yearly", 120, "USD", "test", null, 0, 12 * month],
      ["in_upgrade", "max_monthly", 0, "USD", "test", null, 60, month],
    ];
    assert.deepEqual(await rows(), recorded);
    assert.deepEqual(stripe.requests.map((request) => request.path), [
      "/v1/subscriptions", "/v1/invoices", "/v1/prices", "/v1/subscriptions", "/v1/invoices",
    ]);
    assert.deepEqual(stripe.requests[2].query.getAll("lookup_keys[]"), ["pro_monthly", "pro_yearly", "max_monthly", "max_yearly"]);

    stripe.invoices.push(invoice("in_renewal", 2000, [[2000, first + month, first + 2 * month, "price_max_monthly"]]));
    stripe.invoices.splice(1, 1);
    stripe.requests.length = 0;
    await deliver("invoice.paid");
    assert.deepEqual(await rows(), [...recorded, ["in_renewal", "max_monthly", 20, "USD", "test", null, month, 2 * month]]);
    assert.deepEqual(stripe.requests.map((request) => request.path), ["/v1/subscriptions", "/v1/invoices"]);

    stripe.invoices.length = 0;
    stripe.invoices.push({ customer: "cus_invoiced", id: "in_unreadable" });
    const failing = stripe.fetcher;
    stripe.requests.length = 0;
    const { syncStripeSubscriptions } = load(billing("stripe-subscriptions"), recording(dependencies, warnings), async (input, init) => new URL(input).pathname === "/v1/invoices"
      ? Response.json({ error: { message: "invoices unavailable" } }, { status: 500 })
      : failing(input, init));
    await syncStripeSubscriptions({ postgres, config: stripeConfig, userId, customerId: "cus_invoiced" });
    assert.deepEqual(warnings, ["Stripe invoices were not read"]);
    assert.equal((await rows()).length, 3);
    assert.equal(await plan(userId), "max");
  });

  await t.test("Stripe subscriptions normalize both period shapes and scheduled cancellations", () => {
    const { normalizeStripeSubscription } = load(billing("stripe-client"));
    const start = 1_795_000_000;
    const end = start + 365 * 86_400;
    const base = { customer: "cus", id: "sub", status: "active" };
    const itemPeriod = normalizeStripeSubscription({ ...base, items: { data: [{ current_period_start: start, current_period_end: end }] } });
    const legacyPeriod = normalizeStripeSubscription({ ...base, current_period_start: start, current_period_end: end, cancel_at_period_end: true });
    assert.equal(itemPeriod.currentPeriodEnd.getTime(), end * 1000);
    assert.equal(legacyPeriod.currentPeriodEnd.getTime(), itemPeriod.currentPeriodEnd.getTime());
    assert.equal(itemPeriod.cancelAtPeriodEnd, false);
    assert.equal(legacyPeriod.cancelAtPeriodEnd, true);
    const period = { current_period_start: start, current_period_end: end };
    assert.equal(normalizeStripeSubscription({ ...base, ...period, cancel_at: end, ended_at: null }).cancelAtPeriodEnd, true);
    assert.equal(normalizeStripeSubscription({ ...base, ...period, cancel_at: end, ended_at: end }).cancelAtPeriodEnd, false);
    assert.throws(() => normalizeStripeSubscription(base), /payload is incomplete/);
  });

  await t.test("Stripe webhooks refetch the customer instead of applying the event payload", async () => {
    const stripe = fakeStripe();
    const { processStripeWebhookEvent } = load(billing("stripe-webhook"), dependencies, stripe.fetcher);
    const userId = await user();
    const deliver = (type, object) =>
      processStripeWebhookEvent({ postgres, config: stripeConfig, event: { id: crypto.randomUUID(), type, data: { object } } });
    const subscription = stripeSubscription({
      id: "sub_signal", customer: "cus_signal", start: now, end: new Date(now.getTime() + 30 * day), metadata: { userId, plan: "pro" },
    });
    stripe.subscriptions.push(subscription);

    await deliver("customer.subscription.created", { id: "sub_signal", customer: "cus_unlinked" });
    await deliver("customer.subscription.created", { id: "sub_signal", customer: "cus_unlinked", metadata: { userId: "missing-user" } });
    assert.equal(stripe.requests.length, 0);
    assert.equal(await plan(userId), "free");

    await deliver("customer.subscription.updated", { id: "sub_signal", customer: "cus_signal", status: "canceled", metadata: { userId } });
    assert.equal(await plan(userId), "pro");
    assert.equal(await customerOf(userId), "cus_signal");
    const [created] = await subscriptionRows(userId);
    assert.equal(created.provider_customer_id, "cus_signal");
    assert.equal(created.provider_product_id, "pro_monthly");
    assert.equal(created.environment, "test");
    assert.equal(created.cancel_at_period_end, false);

    subscription.cancel_at_period_end = true;
    await deliver("customer.subscription.updated", { id: "sub_signal", customer: "cus_signal", cancel_at_period_end: false });
    assert.equal((await summary(userId)).cancelAtPeriodEnd, true);

    subscription.status = "canceled";
    const deleted = { id: "sub_signal", customer: "cus_signal", status: "active" };
    await deliver("customer.subscription.deleted", deleted);
    await deliver("customer.subscription.deleted", deleted);
    assert.equal(await plan(userId), "free");
    assert.equal((await subscriptionRows(userId)).length, 1);
    assert.deepEqual(stripe.requests.map((request) => request.path), Array(4).fill(["/v1/subscriptions", "/v1/invoices"]).flat());
  });

  await t.test("a completed Stripe checkout links its customer through the checkout reference", async () => {
    const stripe = fakeStripe();
    const { processStripeWebhookEvent } = load(billing("stripe-webhook"), dependencies, stripe.fetcher);
    const userId = await user();
    stripe.subscriptions.push(stripeSubscription({
      id: "sub_checkout", customer: "cus_checkout", lookupKey: "max_yearly", start: now, end: new Date(now.getTime() + 365 * day),
    }));
    const event = (type, mode) => ({ id: crypto.randomUUID(), type, data: { object: {
      id: "cs_checkout", mode, customer: "cus_checkout", client_reference_id: userId, subscription: "sub_checkout",
    } } });
    await processStripeWebhookEvent({ postgres, config: stripeConfig, event: event("checkout.session.expired", "subscription") });
    assert.equal(stripe.requests.length, 0);
    await processStripeWebhookEvent({ postgres, config: stripeConfig, event: event("checkout.session.completed", "subscription") });
    assert.equal(await plan(userId), "max");
    assert.equal(await customerOf(userId), "cus_checkout");
  });

  await t.test("checkout reuses one Stripe customer, closes earlier sessions and refuses a second subscription", async () => {
    const stripe = fakeStripe();
    const { startSubscriptionCheckout } = load(billing("stripe-subscriptions"), dependencies, stripe.fetcher);
    const userId = await user();
    await sql.exec(`UPDATE user_entitlements SET override_json = '{"plan":"max"}' WHERE user_id = $1`, userId);
    const checkout = (plan, interval) =>
      startSubscriptionCheckout({ postgres, config: stripeConfig, userId, userEmail: "payer@example.test", plan, interval });

    const first = await checkout("pro", "monthly");
    assert.deepEqual(stripe.customers.map(({ key, email, userId: owner }) => ({ key, email, owner })), [
      { key: `customer:${userId}`, email: "payer@example.test", owner: userId },
    ]);
    const customerId = stripe.customers[0].id;
    assert.equal(await customerOf(userId), customerId);
    const form = stripe.sessions[0].body;
    assert.equal(form.get("mode"), "subscription");
    assert.equal(form.get("customer"), customerId);
    assert.equal(form.get("customer_email"), null);
    assert.equal(form.get("client_reference_id"), userId);
    assert.equal(form.get("line_items[0][price]"), "price_pro_monthly");
    assert.equal(form.get("metadata[plan]"), "pro");
    assert.equal(form.get("subscription_data[metadata][userId]"), userId);
    assert.equal(form.get("subscription_data[metadata][priceLookupKey]"), "pro_monthly");

    stripe.sessions.push({ id: "cs_credits", status: "open", mode: "payment", customer: customerId });
    const second = await checkout("max", "yearly");
    assert.notEqual(second, first);
    assert.equal(stripe.customers.length, 1);
    assert.deepEqual(stripe.sessions.map((session) => session.status), ["expired", "open", "open"]);
    assert.equal(stripe.sessions[2].body.get("line_items[0][price]"), "price_max_yearly");
    assert.equal(stripe.sessions[2].body.get("subscription_data[metadata][priceLookupKey]"), "max_yearly");

    stripe.inactiveProducts.add("pro_monthly");
    const beforeUnavailable = stripe.requests.length;
    await assert.rejects(checkout("pro", "monthly"), { status: 503 });
    assert.deepEqual(stripe.requests.slice(beforeUnavailable).map(({ path }) => path), ["/v1/prices"]);
    assert.equal(stripe.sessions[2].status, "open");
    stripe.inactiveProducts.clear();

    stripe.subscriptions.push(stripeSubscription({
      id: "sub_paid", customer: customerId, lookupKey: "max_yearly", start: now, end: new Date(now.getTime() + 365 * day),
    }));
    await sql.exec(`UPDATE user_entitlements SET override_json = NULL WHERE user_id = $1`, userId);
    await assert.rejects(checkout("pro", "monthly"), /already active/);
    assert.equal(stripe.sessions.length, 3);
    assert.equal(await plan(userId), "max");
    const requests = stripe.requests.length;
    await assert.rejects(checkout("pro", "monthly"), /already active/);
    assert.equal(stripe.requests.length, requests);

    const leaving = await user();
    await sql.exec(`UPDATE "user" SET deletion_requested_at = now() WHERE id = $1`, leaving);
    await assert.rejects(
      startSubscriptionCheckout({ postgres, config: stripeConfig, userId: leaving, plan: "pro", interval: "monthly" }),
      /unavailable/,
    );
    assert.equal(stripe.customers.length, 1);
  });

  await t.test("a Stripe subscription reports the billing interval of its price lookup key", async () => {
    const intervalOf = async (values, stripePrices = stripeConfig) => {
      const userId = await user();
      await saveBillingSubscriptions(postgres, [snapshot(userId, {
        provider: "stripe", providerSubscriptionId: `sub_${userId}`, plan: "pro",
        currentPeriodEnd: new Date(now.getTime() + 30 * day), ...values,
      })]);
      return selectBillingSubscriptionSummary(await readBillingSubscriptions(postgres, userId), now, stripePrices).interval;
    };
    assert.equal(await intervalOf({ providerProductId: "pro_monthly" }), "monthly");
    assert.equal(await intervalOf({ providerProductId: "max_yearly", plan: "max" }), "yearly");
    assert.equal(await intervalOf({ providerProductId: "pro_yearly", status: "canceled" }), "yearly");
    assert.equal(await intervalOf({ providerProductId: "price_without_lookup_key" }), null);
    assert.equal(await intervalOf({ providerProductId: null }), null);
    assert.equal(await intervalOf({ providerProductId: "pro_monthly" }, null), null);
    assert.equal(await intervalOf({ provider: "revenuecat", providerProductId: "pro_yearly", store: "app_store" }), null);
  });

  await t.test("a subscription summary says whether access is lifetime", async () => {
    const later = new Date(now.getTime() + day);
    const lifetimeOf = async (values) => {
      const userId = await user();
      await saveBillingSubscriptions(postgres, [snapshot(userId, {
        provider: "revenuecat", providerSubscriptionId: userId, plan: "max", currentPeriodEnd: now, ...values,
      })]);
      const { lifetime, status } = await summary(userId, later);
      return { lifetime, status };
    };
    assert.deepEqual(await lifetimeOf({ lifetime: true }), { lifetime: true, status: "active" });
    assert.deepEqual(await lifetimeOf({}), { lifetime: false, status: "expired" });
  });

  await t.test("the portal opens on the chosen plan change or cancellation, and on its home page when that page is unavailable", async () => {
    const stripe = fakeStripe();
    const warnings = [];
    const { startStripePortal } = load(billing("stripe-subscriptions"), {
      ...dependencies,
      [source("lib/log.ts")]: { log: { ...log, warn: (_tag, message, fields) => warnings.push({ message, ...fields }) } },
    }, stripe.fetcher);
    const page = (name) => `https://stripe.example.test/portal/${name}`;
    const session = { customer: "cus_portal", return_url: "https://app.example.test/billing" };
    const open = async (request) => {
      stripe.requests.length = 0;
      const url = await startStripePortal(stripeConfig, "cus_portal", request);
      return {
        url,
        paths: stripe.requests.map((entry) => entry.path),
        forms: stripe.requests.filter((entry) => entry.method === "POST").map((entry) => Object.fromEntries(entry.body)),
      };
    };

    assert.deepEqual(await open(), { url: page("home"), paths: ["/v1/billing_portal/sessions"], forms: [session] });
    assert.deepEqual(await open({ flow: "cancel" }), {
      url: page("home"), paths: ["/v1/subscriptions", "/v1/billing_portal/sessions"], forms: [session],
    });

    const end = new Date(now.getTime() + 30 * day);
    stripe.subscriptions.push(
      stripeSubscription({ id: "sub_ended", customer: "cus_portal", status: "canceled", start: now, end }),
      stripeSubscription({ id: "sub_portal", customer: "cus_portal", start: now, end }),
      stripeSubscription({ id: "sub_other_customer", customer: "cus_other", start: now, end }),
    );
    const cancel = await open({ flow: "cancel" });
    assert.equal(cancel.url, page("subscription_cancel"));
    assert.deepEqual(cancel.forms, [{
      ...session,
      "flow_data[type]": "subscription_cancel",
      "flow_data[subscription_cancel][subscription]": "sub_portal",
    }]);

    const update = await open({ flow: "update", plan: "max", interval: "yearly" });
    assert.equal(update.url, page("subscription_update_confirm"));
    assert.deepEqual(update.forms, [{
      ...session,
      "flow_data[type]": "subscription_update_confirm",
      "flow_data[subscription_update_confirm][subscription]": "sub_portal",
      "flow_data[subscription_update_confirm][items][0][id]": "si_sub_portal",
      "flow_data[subscription_update_confirm][items][0][price]": "price_max_yearly",
    }]);

    stripe.portal.flowError = 400;
    const refused = await open({ flow: "update", plan: "pro", interval: "yearly" });
    assert.equal(refused.url, page("home"));
    assert.deepEqual(refused.forms.map((form) => form["flow_data[type]"]), ["subscription_update_confirm", undefined]);
    assert.deepEqual(warnings, [{
      message: "Stripe portal flow unavailable", flow: "subscription_update_confirm", reason: "flow rejected",
    }]);
    stripe.portal.flowError = 500;
    await assert.rejects(open({ flow: "cancel" }), /flow rejected/);
    stripe.portal.flowError = null;

    stripe.subscriptions.push(stripeSubscription({ id: "sub_duplicate", customer: "cus_portal", status: "trialing", start: now, end }));
    assert.deepEqual((await open({ flow: "cancel" })).forms, [session]);
    assert.equal(warnings.length, 1);
  });

  await t.test("a plan change Stripe holds until the renewal is stored, reported and can be undone", async () => {
    const stripe = fakeStripe();
    const { syncStripeSubscriptions, keepStripePlan } = load(billing("stripe-subscriptions"), dependencies, stripe.fetcher);
    const userId = await user();
    const end = new Date(now.getTime() + 30 * day);
    const renewal = Math.floor(end.getTime() / 1000);
    const price = (lookupKey) => ({ id: `price_${lookupKey}`, lookup_key: lookupKey });
    const next = { start_date: renewal, items: [{ price: price("pro_yearly") }] };
    const schedule = {
      id: "sub_sched_1",
      current_phase: { end_date: renewal },
      phases: [{ start_date: renewal - 30 * 86_400, items: [{ price: price("max_monthly") }] }, next],
    };
    stripe.schedules.push(schedule);
    stripe.subscriptions.push(stripeSubscription({
      id: "sub_scheduled", customer: "cus_scheduled", lookupKey: "max_monthly", start: now, end, schedule: schedule.id,
    }));
    const account = { postgres, config: stripeConfig, userId, customerId: "cus_scheduled" };
    const synced = async () => {
      await syncStripeSubscriptions(account);
      const rows = await readBillingSubscriptions(postgres, userId);
      return [rows[0].pendingProductId, selectBillingSubscriptionSummary(rows, new Date(), stripeConfig).pendingChange, await plan(userId)];
    };

    assert.deepEqual(await synced(), ["pro_yearly", { plan: "pro", interval: "yearly" }, "max"]);
    assert.deepEqual(stripe.requests.map((request) => request.path), ["/v1/subscriptions", "/v1/invoices", "/v1/subscription_schedules/sub_sched_1"]);
    assert.equal(stripe.requests[2].query.get("expand[]"), "phases.items.price");

    next.items[0].price = "price_without_lookup_key";
    assert.deepEqual(await synced(), ["price_without_lookup_key", { plan: null, interval: null }, "max"]);
    next.items[0].price = price("max_monthly");
    assert.deepEqual(await synced(), [null, null, "max"]);
    schedule.current_phase = null;
    next.items[0].price = price("pro_yearly");
    assert.deepEqual(await synced(), [null, null, "max"]);
    schedule.current_phase = { end_date: renewal };
    assert.equal((await synced())[0], "pro_yearly");

    stripe.requests.length = 0;
    await keepStripePlan(account);
    await keepStripePlan(account);
    assert.deepEqual(
      stripe.requests.filter((request) => request.method === "POST").map((request) => request.path),
      ["/v1/subscription_schedules/sub_sched_1/release"],
    );
    const [row] = await readBillingSubscriptions(postgres, userId);
    assert.deepEqual([row.pendingProductId, row.plan, row.status], [null, "max", "active"]);
  });

  await t.test("a missed Stripe renewal is repaired by the scheduled sync", async () => {
    const stripe = fakeStripe();
    const userId = await user();
    await saveBillingSubscriptions(postgres, [snapshot(userId, {
      provider: "stripe", providerCustomerId: "cus_renewed", providerSubscriptionId: "sub_renewed", providerProductId: "pro_monthly",
      plan: "pro", currentPeriodStart: new Date(now.getTime() - 30 * day), currentPeriodEnd: now, observedAt: new Date(now.getTime() - day),
    })]);
    assert.equal(await plan(userId), "free");
    const end = new Date(Math.floor(now.getTime() / 1000) * 1000 + 30 * day);
    stripe.subscriptions.push(stripeSubscription({ id: "sub_renewed", customer: "cus_renewed", start: now, end }));
    const { reconcileDueSubscriptions } = load(billing("reconcile-subscriptions"), dependencies, stripe.fetcher);
    await reconcileDueSubscriptions(stripeEnv, now);
    await reconcileDueSubscriptions(stripeEnv, now);
    assert.deepEqual(
      stripe.requests.filter((request) => request.query.get("customer") === "cus_renewed").map((request) => request.path),
      ["/v1/subscriptions", "/v1/invoices"],
    );
    assert.equal(await plan(userId), "pro");
    assert.equal((await summary(userId)).currentPeriodEnd, end.toISOString());
  });

  await t.test("a store plan change at renewal is read from RevenueCat once the recorded period has ended", async () => {
    const userId = await user();
    const failing = await user();
    const ended = new Date(now.getTime() - 1000);
    const lapsed = (id) => snapshot(id, {
      provider: "revenuecat", providerSubscriptionId: id, providerProductId: "max", plan: "max",
      currentPeriodStart: new Date(now.getTime() - 300_000), currentPeriodEnd: ended, observedAt: new Date(now.getTime() - 30_000),
    });
    await saveBillingSubscriptions(postgres, [lapsed(userId), lapsed(failing)]);
    assert.equal(await plan(userId), "free");
    const requests = [];
    const { readCurrentBillingSubscriptions } = load(billing("reconcile-subscriptions"), dependencies, async (url) => {
      const path = new URL(url).pathname;
      requests.push(path);
      if (path.endsWith(failing)) return Response.json({}, { status: 500 });
      return Response.json({
        request_date_ms: now.getTime(),
        subscriber: {
          entitlements: {
            max: { product_identifier: "max", expires_date: ended.toISOString() },
            pro: { product_identifier: "pro", purchase_date: ended.toISOString(), expires_date: new Date(now.getTime() + 300_000).toISOString() },
          },
          subscriptions: { max: { is_sandbox: true, store: "app_store" }, pro: { is_sandbox: true, store: "app_store" } },
        },
      });
    });
    const env = {
      HYPERDRIVE: postgres, REVENUECAT_SECRET_API_KEY: "test", REVENUECAT_API_BASE_URL: "https://revenuecat.example.test/v1",
      REVENUECAT_ENTITLEMENT_PLAN_KEYS_JSON: { pro: "pro", max: "max" },
    };
    const read = async (id, at = now) =>
      (await readCurrentBillingSubscriptions(env, id, at)).map((row) => [row.plan, row.providerProductId]);

    assert.deepEqual(await read(userId), [["pro", "pro"]]);
    assert.deepEqual(await read(userId), [["pro", "pro"]]);
    assert.equal(await plan(userId), "pro");
    assert.deepEqual(await read(failing), [["max", "max"]]);
    assert.deepEqual(await read(failing), [["max", "max"]]);
    assert.deepEqual(requests, [`/v1/subscribers/${userId}`, `/v1/subscribers/${failing}`]);
    await read(failing, new Date(now.getTime() + 61_000));
    assert.equal(requests.length, 3);
    assert.equal(await plan(failing), "free");
  });

  await t.test("account cleanup closes open checkouts and records subscriptions Stripe already created", async () => {
    const stripe = fakeStripe();
    const { startSubscriptionCheckout, closeStripeCheckouts } = load(billing("stripe-subscriptions"), dependencies, stripe.fetcher);
    const userId = await user();
    await closeStripeCheckouts(stripeEnv, userId);
    assert.equal(stripe.requests.length, 0);
    await startSubscriptionCheckout({ postgres, config: stripeConfig, userId, plan: "pro", interval: "monthly" });
    stripe.subscriptions.push(stripeSubscription({
      id: "sub_unrecorded", customer: stripe.customers[0].id, start: now, end: new Date(now.getTime() + 30 * day),
    }));
    await closeStripeCheckouts(stripeEnv, userId);
    assert.equal(stripe.sessions[0].status, "expired");
    assert.deepEqual((await subscriptionRows(userId)).map((row) => [row.provider_subscription_id, row.status]), [["sub_unrecorded", "active"]]);
  });
});

test("a sync keeps the plan while payments cannot be recorded and records them once they can", async (t) => {
  const { postgres, dependencies, sql } = await database(t);
  const owner = new pg.Client({ connectionString: postgres.connectionString });
  await owner.connect();
  try {
    const warnings = [];
    const { syncRevenueCatSubscriber } = load(billing("revenuecat-webhook"), {
      ...dependencies,
      [source("lib/log.ts")]: { log: { ...log, warn: (tag, message) => warnings.push([tag, message]) }, errorMessage: String },
    });
    await sql.exec(`INSERT INTO "user" (id, email, name, created_at, updated_at) VALUES ('payer', 'payer@example.test', 'Billing test', now(), now())`);
    const start = Date.now();
    const sync = (observedAt) => syncRevenueCatSubscriber({
      postgres, userId: "payer",
      config: { apiBaseUrl: "https://revenuecat.example.test/v1", secretApiKey: "test", entitlementIds: { pro: "pro", max: "max" } },
      fetcher: async () => Response.json({
        request_date_ms: observedAt,
        subscriber: {
          entitlements: { pro: { product_identifier: "pro_monthly", expires_date: new Date(start + day).toISOString() } },
          subscriptions: { pro_monthly: {
            is_sandbox: false, store: "app_store", store_transaction_id: "1000", price: { amount: 9.99, currency: "USD" },
            purchase_date: new Date(start).toISOString(), expires_date: new Date(start + day).toISOString(),
          } },
        },
      }),
    });
    const plans = async () => (await sql.exec(`SELECT plan FROM billing_subscriptions`)).map((row) => row.plan);

    await owner.query(`ALTER TABLE billing_subscription_payments RENAME TO billing_subscription_payments_missing`);
    await sync(start);
    assert.deepEqual(await plans(), ["pro"]);
    assert.deepEqual(warnings, [["billing", "subscription payments were not recorded"]]);

    await owner.query(`ALTER TABLE billing_subscription_payments_missing RENAME TO billing_subscription_payments`);
    await sync(start + 1);
    assert.equal(warnings.length, 1);
    const payments = await sql.exec(`SELECT provider_transaction_id AS id, amount::float8 AS amount, currency FROM billing_subscription_payments`);
    assert.deepEqual(payments.map((row) => ({ ...row })), [{ id: "1000", amount: 9.99, currency: "USD" }]);
  } finally {
    await owner.end();
  }
});

test("migration 0012 links Stripe customers, backfills subscription columns and removes decision records and the credit ledger", (t) =>
  temporaryMigrations(async (directory) => {
    const { postgres, sql, PostgresStore } = await database(t, { directory });

    const users = ["canceling", "scheduled", "shared-a", "shared-b", "store", "corrupt"];
    for (const id of users) {
      await sql.exec(`INSERT INTO "user" (id, email, name, created_at, updated_at) VALUES ($1, $2, 'Billing test', now(), now())`, id, `${id}@example.test`);
      await sql.exec(`INSERT INTO user_entitlements (user_id, current_period_start, current_period_end, created_at, updated_at) VALUES ($1, now(), now() + interval '1 month', now(), now())`, id);
    }
    const subscription = (id, userId, provider, customerId, raw, updatedAt = "2026-11-01T00:00:00Z") => sql.exec(
      `INSERT INTO billing_subscriptions (id, user_id, provider, provider_customer_id, provider_subscription_id, plan, status, current_period_start, current_period_end, environment, raw_status_json, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $1, 'pro', 'active', now(), now() + interval '1 month', 'production', $5, $6, $6)`,
      id, userId, provider, customerId, raw, updatedAt,
    );
    await subscription("sub_canceling", "canceling", "stripe", "cus_canceling", JSON.stringify({ cancel_at_period_end: true }));
    await subscription("sub_old", "scheduled", "stripe", "cus_old", null, "2026-10-01T00:00:00Z");
    await subscription("sub_scheduled", "scheduled", "stripe", "cus_scheduled", JSON.stringify({ cancel_at_period_end: false, cancel_at: 1_800_000_000, ended_at: null }));
    await subscription("sub_ended", "scheduled", "stripe", "cus_scheduled", JSON.stringify({ cancel_at: 1_800_000_000, ended_at: 1_800_000_000 }), "2026-10-15T00:00:00Z");
    await subscription("sub_shared_a", "shared-a", "stripe", "cus_shared", JSON.stringify({ cancel_at_period_end: false }));
    await subscription("sub_shared_b", "shared-b", "stripe", "cus_shared", JSON.stringify([]));
    await subscription("store", "store", "revenuecat", "store", JSON.stringify({
      cancel_at_period_end: true, customer_info: {}, selected: { subscription: { store: "play_store" } },
    }));
    await subscription("sub_corrupt", "corrupt", "stripe", "cus_corrupt", "{not json");
    const usage = new PostgresStore(postgres, "canceling").sql;
    await usage.exec(`INSERT INTO ai_usage_costs (id, decision_id, provider, model, pricing) VALUES ('decision-cost', 'decision', 'cloudflare', 'model', '{}')`);
    await usage.exec(`INSERT INTO ai_usage_costs (id, agent_task_id, provider, model, pricing) VALUES ('task-cost', 'run', 'cloudflare', 'model', '{}')`);
    await usage.exec(`INSERT INTO ai_usage_costs (id, provider, model, pricing) VALUES ('sandbox-cost', 'cloudflare', 'sandbox/basic', '{"kind":"sandbox"}')`);
    await usage.exec(`INSERT INTO usage_periods (id, period_start, period_end, ai_credits_used, ai_decision_count) VALUES ('period', '2026-11-01', '2026-12-01', 3, 2)`);
    await usage.exec(`INSERT INTO credit_wallets (balance, granted, used) VALUES (3, 5, 2)`);
    await usage.exec(`INSERT INTO credit_topups (id, amount_cents, status, applied_cents) VALUES ('topup', 500, 'paid', 500)`);
    await usage.exec(`INSERT INTO credit_transactions (id, topup_id, kind, amount, balance) VALUES ('purchase', 'topup', 'purchase', 5, 5)`);

    await migratePostgres({ connectionString: postgres.connectionString });

    assert.deepEqual((await usage.exec(`SELECT id FROM ai_usage_costs ORDER BY id`)).map((row) => row.id), ["sandbox-cost", "task-cost"]);
    assert.equal((await usage.exec(`SELECT ai_credits_used FROM usage_periods`))[0].ai_credits_used, 3);
    const [costs] = await sql.exec(`SELECT relforcerowsecurity AS forced FROM pg_class WHERE relname = 'ai_usage_costs'`);
    assert.equal(costs.forced, true);
    const [credits] = await usage.exec(`SELECT balance::float8 AS balance, (SELECT count(*)::integer FROM credit_topups) AS topups FROM credit_wallets`);
    assert.deepEqual({ ...credits }, { balance: 3, topups: 1 });
    const [{ ledger }] = await sql.exec(`SELECT to_regclass('public.credit_transactions') AS ledger`);
    assert.equal(ledger, null);

    const customers = await sql.exec(`SELECT user_id, stripe_customer_id FROM user_entitlements ORDER BY user_id`);
    assert.deepEqual(Object.fromEntries(customers.map((row) => [row.user_id, row.stripe_customer_id])), {
      canceling: "cus_canceling", corrupt: "cus_corrupt", scheduled: "cus_scheduled", "shared-a": null, "shared-b": null, store: null,
    });
    const rows = await sql.exec(`SELECT id, store, cancel_at_period_end FROM billing_subscriptions ORDER BY id`);
    assert.deepEqual(Object.fromEntries(rows.map((row) => [row.id, [row.store, row.cancel_at_period_end]])), {
      store: ["play_store", true],
      sub_canceling: [null, true],
      sub_corrupt: [null, false],
      sub_ended: [null, false],
      sub_old: [null, false],
      sub_scheduled: [null, true],
      sub_shared_a: [null, false],
      sub_shared_b: [null, false],
    });
  }, { before: "0012_billing_lifecycles" }));
