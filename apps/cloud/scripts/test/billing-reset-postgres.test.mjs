import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { resetBilling } from "../lib/billing-reset.mjs";
import { migratePostgres } from "../lib/postgres-migrations.mjs";
import { createTestDatabase } from "../lib/postgres-test-database.mjs";
import { createTestSourceLoader } from "../lib/test-source-loader.mjs";

const load = createTestSourceLoader(fileURLToPath(new URL("../../..", import.meta.url)));
const TENANT_TABLES = ["credit_topups", "credit_wallets"];

test("billing reset clears payment records and keeps grants and usage", async (t) => {
  const fixture = await createTestDatabase();
  const { connectionString } = fixture;
  const admin = new pg.Client({ connectionString });
  t.after(async () => {
    await admin.end();
    await fixture.drop();
  });
  await migratePostgres({ connectionString });
  const database = new URL(connectionString).pathname.slice(1);
  await admin.connect();
  const { PostgresStore } = load("cloud/src/db/postgres.ts", {
    "../lib/sql-log": { tracePostgresQuery: (_, __, ___, ____, execute) => execute() },
  });
  const tenant = new PostgresStore({ connectionString }, "payer").sql;

  for (const id of ["payer", "subscriber"]) {
    await admin.query(`INSERT INTO "user" (id, email, name, created_at, updated_at) VALUES ($1, $2, 'Billing test', now(), now())`, [id, `${id}@example.test`]);
    await admin.query(`INSERT INTO user_entitlements (user_id, current_period_start, current_period_end, created_at, updated_at) VALUES ($1, '2026-11-01', '2026-12-01', now(), now())`, [id]);
  }
  await admin.query(`UPDATE user_entitlements SET stripe_customer_id = 'cus_payer', override_json = '{"plan":"max"}' WHERE user_id = 'payer'`);
  const subscription = (id, userId, provider, status, environment) => admin.query(
    `INSERT INTO billing_subscriptions (id, user_id, provider, provider_subscription_id, plan, status, current_period_start, current_period_end, environment, created_at, updated_at)
     VALUES ($1, $2, $3, $1, 'pro', $4, now(), now() + interval '1 month', $5, now(), now())`,
    [id, userId, provider, status, environment],
  );
  await subscription("sub_active", "payer", "stripe", "active", "test");
  await subscription("sub_old", "payer", "stripe", "canceled", "test");
  await subscription("subscriber", "subscriber", "revenuecat", "active", "sandbox");
  const payment = (id, environment) => admin.query(
    `INSERT INTO billing_subscription_payments (provider, provider_transaction_id, user_id, period_start, period_end, amount, currency, environment, created_at)
     VALUES ('revenuecat', $1, 'subscriber', now(), now() + interval '1 month', 9.99, 'USD', $2, now())`,
    [id, environment],
  );
  await payment("sandbox-payment", "sandbox");
  await payment("production-payment", "production");
  await tenant.exec(`INSERT INTO credit_wallets (balance, granted) VALUES (5, 5)`);
  await tenant.exec(`INSERT INTO credit_topups (id, amount_cents, status) VALUES ('topup', 500, 'paid')`);
  await tenant.exec(`INSERT INTO usage_periods (id, period_start, period_end, ai_credits_used) VALUES ('period', '2026-11-01', '2026-12-01', 3)`);

  const requests = [];
  let stripeStatus = 200;
  const fetch = async (url, init) => {
    requests.push({ url, method: init.method, authorization: init.headers.Authorization });
    return Response.json({ status: "canceled" }, { status: stripeStatus });
  };
  const reset = (options) => resetBilling({ connectionString, stripeSecretKey: "sk_test_fixture", fetch, ...options });
  const counts = async () => ({
    subscriptions: (await admin.query(`SELECT count(*)::integer AS count FROM billing_subscriptions`)).rows[0].count,
    credits: (await Promise.all(TENANT_TABLES.map((table) => tenant.exec(`SELECT 1 FROM ${table}`)))).map((rows) => rows.length),
  });
  const entitlement = async () =>
    (await admin.query(`SELECT stripe_customer_id, override_json, current_period_end FROM user_entitlements WHERE user_id = 'payer'`)).rows[0];
  const before = await entitlement();
  const seeded = { subscriptions: 3, credits: [1, 1] };

  const preview = await reset();
  assert.deepEqual(preview, {
    database,
    applied: false,
    deleted: { billing_subscriptions: 3, billing_subscription_payments: 1, credit_topups: 1, credit_wallets: 1 },
    entitlements: 1,
    stripeSubscriptions: 1,
    cancelsStripe: true,
    storeSubscriptions: 1,
  });
  assert.deepEqual(await counts(), seeded);

  await assert.rejects(reset({ confirm: "liaoran" }), /must name the target database/);
  await assert.rejects(reset({ confirm: database, stripeSecretKey: "sk_live_fixture" }), /not a test key/);
  assert.deepEqual(requests, []);
  stripeStatus = 500;
  await assert.rejects(reset({ confirm: database }), /Stripe could not cancel sub_active \(HTTP 500\)/);
  assert.deepEqual(await counts(), seeded);

  stripeStatus = 200;
  requests.length = 0;
  const applied = await reset({ confirm: database });
  assert.deepEqual({ ...applied, applied: false }, preview);
  assert.equal(applied.applied, true);
  assert.deepEqual(requests, [
    { url: "https://api.stripe.com/v1/subscriptions/sub_active", method: "DELETE", authorization: "Bearer sk_test_fixture" },
  ]);
  assert.deepEqual(await counts(), { subscriptions: 0, credits: [0, 0] });
  assert.deepEqual(await entitlement(), { ...before, stripe_customer_id: null });
  assert.equal((await tenant.exec(`SELECT ai_credits_used FROM usage_periods`))[0].ai_credits_used, 3);
  const { rows: forced } = await admin.query(`SELECT relname FROM pg_class WHERE relname = ANY($1) AND relforcerowsecurity ORDER BY relname`, [TENANT_TABLES]);
  assert.deepEqual(forced.map((row) => row.relname), TENANT_TABLES);

  const again = await reset({ confirm: database });
  assert.deepEqual(Object.values(again.deleted), [0, 0, 0, 0]);
  const { rows: payments } = await admin.query(`SELECT provider_transaction_id AS id FROM billing_subscription_payments`);
  assert.deepEqual(payments, [{ id: "production-payment" }]);
  assert.equal(again.entitlements, 0);

  await subscription("sub_unreachable", "payer", "stripe", "active", "test");
  requests.length = 0;
  const withoutKey = await reset({ confirm: database, stripeSecretKey: undefined });
  assert.equal(withoutKey.stripeSubscriptions, 1);
  assert.equal(withoutKey.cancelsStripe, false);
  assert.deepEqual(requests, []);

  await subscription("sub_live", "payer", "stripe", "active", "live");
  await assert.rejects(reset({ confirm: database }), /holds 1 live subscription/);
  await admin.query(`UPDATE billing_subscriptions SET provider = 'revenuecat', environment = 'production' WHERE id = 'sub_live'`);
  await assert.rejects(reset(), /holds 1 live subscription/);
  assert.equal((await counts()).subscriptions, 1);
});
