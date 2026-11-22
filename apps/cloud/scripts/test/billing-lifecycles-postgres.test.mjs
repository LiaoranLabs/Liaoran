import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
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
    [source("lib/log.ts")]: { log },
    [source("db/index.ts")]: { createGlobalDb },
  };
  return { postgres, dependencies, PostgresStore, sql: new PostgresStore(postgres).sql };
}

let customerSequence = 0;

function fakeStripe() {
  const customers = [];
  const subscriptions = [];
  const sessions = [];
  const requests = [];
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
    if (url.pathname === "/v1/prices") {
      const lookup_key = url.searchParams.get("lookup_keys[]");
      return Response.json({ data: [{ id: `price_${lookup_key}`, lookup_key }] });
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
    if (url.pathname === "/v1/billing_portal/sessions") {
      const flow = body.get("flow_data[type]");
      if (flow && portal.flowError) return Response.json({ error: { message: "flow rejected" } }, { status: portal.flowError });
      return Response.json({ url: `https://stripe.example.test/portal/${flow ?? "home"}` });
    }
    throw new Error(`Unexpected Stripe request: ${method} ${url.pathname}`);
  };
  return { customers, subscriptions, sessions, requests, portal, fetcher };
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
  const { postgres, dependencies, sql } = await database(t);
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
  const { resolveUserEntitlement, createDefaultFreeEntitlement } = load(billing("entitlements"), dependencies);
  const { saveBillingSubscriptions, readBillingSubscriptions, selectBillingSubscriptionSummary } = load(billing("subscriptions"), dependencies);
  const now = new Date();
  const plan = async (userId, at = now) => (await resolveUserEntitlement(postgres, userId, at)).plan;
  const summary = async (userId, at = now) =>
    selectBillingSubscriptionSummary(await readBillingSubscriptions(postgres, userId), at);
  const subscriptionRows = (userId) =>
    sql.exec(`SELECT * FROM billing_subscriptions WHERE user_id = $1 ORDER BY id`, userId);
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

  await t.test("expired paid access falls back to another active plan without changing the usage period", async () => {
    const userId = await user();
    const currentPeriodEnd = new Date(now.getTime() + day);
    await saveBillingSubscriptions(postgres, [
      snapshot(userId, { provider: "stripe", providerSubscriptionId: "sub_max", plan: "max", currentPeriodEnd }),
      snapshot(userId, { provider: "revenuecat", providerSubscriptionId: userId, plan: "pro", status: "grace", currentPeriodEnd: new Date(now.getTime() + 3 * day) }),
    ]);
    const initial = await resolveUserEntitlement(postgres, userId, now);
    assert.equal(initial.plan, "max");
    assert.notEqual(initial.period.end.toISOString(), currentPeriodEnd.toISOString());
    const afterMax = await resolveUserEntitlement(postgres, userId, currentPeriodEnd);
    assert.equal(afterMax.plan, "pro");
    assert.deepEqual(afterMax.period, initial.period);
    const expired = new Date(now.getTime() + 4 * day);
    assert.equal(await plan(userId, expired), "free");
    assert.equal((await summary(userId, expired)).status, "expired");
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
    assert.deepEqual(stripe.requests.map((request) => request.path), Array(4).fill("/v1/subscriptions"));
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
    assert.equal(stripe.requests.filter((request) => request.query.get("customer") === "cus_renewed").length, 1);
    assert.equal(await plan(userId), "pro");
    assert.equal((await summary(userId)).currentPeriodEnd, end.toISOString());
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
