import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
function load(path, dependencies) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const module = { exports: {} };
  new Function("exports", "module", "require", outputText)(module.exports, module,
    (name) => name in dependencies ? dependencies[name] : require(name));
  return module.exports;
}

function fixture(kind = "organization", role = "owner", { subscription = null, entitlementPlan = "free" } = {}) {
  const calls = [];
  const actor = { id: "real-user", email: "owner@example.com", name: "Owner" };
  const tenantId = kind === "organization" ? "org_team" : actor.id;
  const space = { actorUserId: actor.id, tenantId, kind, role, name: "Team" };
  const db = { userId: tenantId };
  const record = (kind, result) => async (...args) => { calls.push({ kind, args }); return result; };
  const shared = load("../../../../packages/shared/src/billing/usage.ts", {
    "../files/workspace-upload.ts": { WORKSPACE_MAX_BYTES: Number.MAX_SAFE_INTEGER },
  });
  const policy = load("../../src/lib/tenant-context.ts", { "../db/postgres": {}, "./auth": {}, "./account-state": {} });
  const { billingRouter } = load("../../src/routes/billing.ts", {
    "@liaoran/shared": { ...shared, isInternalAuthEmail: () => false }, agents: {},
    "../lib/with-auth": { withAuthedTenantDb: (c, run) => run(actor, db, space) },
    "../lib/tenant-context": policy,
    "../lib/billing/config": { BillingConfigError: class extends Error {} },
    "../lib/billing/credits": {
      CreditTopupError: class extends Error {},
      startCreditCheckout: record("credits", { url: "https://checkout.example/credits" }),
    },
    "../lib/billing/entitlements": { resolveUserEntitlement: record("entitlement", { plan: entitlementPlan }) },
    "../lib/billing/errors": {}, "../lib/billing/plan-features": {},
    "../lib/billing/revenuecat-config": {
      readRevenueCatServerBillingConfig: () => ({}),
      resolveRevenueCatBillingConfigResponse: (_env, id) => {
        calls.push({ kind: "revenuecat-config", args: [id] });
        return { available: true, appUserId: id, platformApiKeys: { ios: "public", android: "public" } };
      },
    },
    "../lib/billing/revenuecat-webhook": { syncRevenueCatSubscriber: record("revenuecat-sync") },
    "../lib/billing/stripe-client": { createStripeCheckoutSession: record("checkout", "https://checkout.example/subscription") },
    "../lib/billing/stripe-config": { readStripeBillingConfig: () => ({}) },
    "../lib/billing/stripe-webhook": {},
    "../lib/billing/subscriptions": {
      findBillingProviderCustomerId: record("customer", null),
      resolveBillingSubscriptionSummary: record("subscription", subscription),
    },
    "../lib/billing/usage-periods": {},
  });
  const request = (path, body, method = "POST") => billingRouter.request(path, {
    method, headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }, { HYPERDRIVE: {} });
  return { calls, request, actor, tenantId };
}

test("organization checkout charges its own payer and uses the real owner's email", async () => {
  const { request, calls, tenantId, actor } = fixture();
  assert.equal((await request("/checkout", { plan: "pro" })).status, 200);
  assert.equal(calls.find((call) => call.kind === "subscription").args[0].userId, tenantId);
  assert.equal(calls.find((call) => call.kind === "customer").args[0].userId, tenantId);
  const checkout = calls.find((call) => call.kind === "checkout").args[1];
  assert.equal(checkout.userId, tenantId);
  assert.equal(checkout.userEmail, actor.email);
});

test("organization credit purchases use its own tenant database", async () => {
  const { request, calls, tenantId } = fixture();
  assert.equal((await request("/credits/checkout", {
    amountCents: 1000, requestId: "00000000-0000-4000-8000-000000000001",
  })).status, 200);
  assert.equal(calls.find((call) => call.kind === "credits").args[0].db.userId, tenantId);
});

for (const role of ["editor", "viewer"]) {
  test(`${role} cannot invoke organization billing management`, async () => {
    const { request, calls } = fixture("organization", role);
    for (const path of ["/checkout", "/credits/checkout", "/credits/topups/test/reconcile", "/portal", "/revenuecat/sync"])
      assert.equal((await request(path, { plan: "pro" })).status, 403, path);
    assert.deepEqual(calls, []);
  });
}

test("organization cannot configure or restore personal store subscriptions", async () => {
  const { request, calls, tenantId } = fixture();
  const config = await request("/revenuecat/config", undefined, "GET");
  assert.equal(config.status, 200);
  assert.deepEqual(await config.json(), {
    available: false, appUserId: tenantId, platformApiKeys: { ios: null, android: null },
  });
  assert.equal((await request("/revenuecat/sync")).status, 409);
  assert.deepEqual(calls, []);
});

test("personal billing retains its Stripe and RevenueCat identities", async () => {
  const { request, calls, actor } = fixture("personal");
  assert.equal((await request("/checkout", { plan: "pro" })).status, 200);
  assert.equal(calls.find((call) => call.kind === "checkout").args[1].userId, actor.id);
  const config = await request("/revenuecat/config", undefined, "GET");
  assert.equal((await config.json()).appUserId, actor.id);
  assert.equal((await request("/revenuecat/sync")).status, 200);
  assert.equal(calls.find((call) => call.kind === "revenuecat-sync").args[0].userId, actor.id);
});

test("manual plan grants do not prevent starting a paid subscription", async () => {
  const { request } = fixture("personal", "owner", { entitlementPlan: "max" });
  assert.equal((await request("/checkout", { plan: "pro" })).status, 200);
});

for (const status of ["expired", "canceled", "refunded"]) {
  test(`${status} subscribers can start a new subscription`, async () => {
    const { request } = fixture("personal", "owner", {
      subscription: { provider: "revenuecat", plan: "pro", status },
    });
    assert.equal((await request("/checkout", { plan: "max" })).status, 200);
  });
}

for (const status of ["active", "trialing", "grace"]) {
  test(`${status} subscribers cannot create duplicate subscriptions`, async () => {
    const { request, calls } = fixture("personal", "owner", {
      subscription: { provider: "stripe", plan: "pro", status, cancelAtPeriodEnd: true },
    });
    assert.equal((await request("/checkout", { plan: "max" })).status, 409);
    assert.equal(calls.some((call) => call.kind === "checkout"), false);
  });
}


test("organization reminder delivery and receipt cleanup retain each real device owner", async () => {
  const revoked = [];
  const sent = [];
  const tokens = ["member-a", "member-b"].map((ownerUserId) => ({
    ownerUserId, token: `token-${ownerUserId}`, deviceId: `device-${ownerUserId}`, claimId: `claim-${ownerUserId}`,
  }));
  const service = load("../../src/services/mobile-push.ts", {
    "../lib/log": { log: { warn() {}, error() {} } },
    "./push-token": {
      listActiveDevicePushTokens: async () => tokens,
      revokeDevicePushToken: async (_binding, ownerUserId, claim) => revoked.push({ ownerUserId, claim }),
    },
    "./task": { getTask: async () => ({ description: "Organization work" }) },
  });
  const options = {
    postgres: {}, userId: "shared-account",
    fetch: async (_url, request) => {
      sent.push(...JSON.parse(request.body));
      return new Response(JSON.stringify({ data: [
        { status: "error", details: { error: "DeviceNotRegistered" } },
        { status: "ok", id: "receipt-b" },
      ] }));
    },
  };
  const receipts = await service.sendTaskReminderPushNotifications({}, {
    kind: "task_reminder", taskId: "task-1",
    payload: { title: "Team task", source: "dueDate", triggerAt: "2026-11-14T00:00:00Z" },
  }, options);
  assert.equal(sent.length, 2);
  assert.ok(sent.every((message) => message.data.spaceId === "shared-account"));
  assert.equal(revoked[0].ownerUserId, "member-a");
  assert.equal(receipts[0].ownerUserId, "member-b");
  await service.checkTaskReminderPushReceipts(receipts, {
    ...options,
    fetch: async () => new Response(JSON.stringify({ data: {
      "receipt-b": { status: "error", details: { error: "DeviceNotRegistered" } },
    } })),
  });
  assert.deepEqual(revoked.map((claim) => claim.ownerUserId), ["member-a", "member-b"]);
});

test("default entitlements use the existing person or organization identity without an auxiliary payer", async () => {
  const inserts = [];
  const entitlements = {};
  const service = load("../../src/lib/billing/entitlements.ts", {
    "@liaoran/shared": {},
    "../../db": { createGlobalDb: () => ({
      insert: (table) => ({ values: (value) => ({ onConflictDoNothing: async () => inserts.push({ table, value }) }) }),
    }) },
    "../../db/schema/global": { userEntitlements: entitlements },
    "./config": {},
  });
  for (const userId of ["real-user", "org_team"])
    await service.createDefaultFreeEntitlement({}, userId, new Date("2026-11-01T00:00:00Z"));
  assert.deepEqual(inserts.map(({ table }) => table), [entitlements, entitlements]);
  assert.deepEqual(inserts.map(({ value }) => value.userId), ["real-user", "org_team"]);
  assert.ok(inserts.every(({ value }) => value.plan === "free"));
});

function revenueCatFixture(identities) {
  const calls = [];
  const processed = new Set();
  const service = load("../../src/lib/billing/revenuecat-webhook.ts", {
    "@liaoran/shared": { parseDateOrNull: (value) => typeof value === "string" ? new Date(value) : null },
    "../../db/postgres": { PostgresStore: class {
      sql = { exec: async (sql, id) => {
        assert.match(sql, /SELECT kind FROM "user" WHERE id = \$1/);
        calls.push({ kind: "identity", id });
        return identities[id] ? [{ kind: identities[id] }] : [];
      } };
    } },
    "../log": { log: { info() {}, warn() {} } },
    "./config": { BillingConfigError: class extends Error {} },
    "./entitlements": { addOneMonth: (date) => new Date(date.getTime() + 30 * 86400000) },
    "./subscriptions": {
      hasProcessedBillingProviderEvent: async ({ eventId }) => processed.has(eventId),
      markBillingProviderEventProcessed: async ({ eventId }) => processed.add(eventId),
      upsertBillingSubscription: async (value) => calls.push({ kind: "subscription", value }),
      recomputeUserEntitlementFromBillingSubscriptions: async (value) => calls.push({ kind: "entitlement", value }),
    },
  });
  const input = {
    postgres: {},
    config: { apiBaseUrl: "https://revenuecat.example/v1", secretApiKey: "test", entitlementIds: { pro: "pro", max: "max" } },
    now: new Date("2026-11-01T00:00:00Z"),
    fetcher: async (url) => {
      const id = decodeURIComponent(url.split("/").at(-1));
      calls.push({ kind: "provider", id });
      return Response.json({ subscriber: { original_app_user_id: id, entitlements: {}, subscriptions: {} } });
    },
  };
  return { ...service, calls, input };
}

test("RevenueCat excludes organization identities by kind even without an organization ID prefix", async () => {
  const fixture = revenueCatFixture({ "shared-space": "organization", "org_person": "person" });
  await fixture.syncRevenueCatSubscriber({ ...fixture.input, userId: "shared-space" });
  assert.equal(fixture.calls.some((call) => call.kind === "provider" || call.kind === "subscription"), false);
  await fixture.syncRevenueCatSubscriber({ ...fixture.input, userId: "org_person" });
  assert.deepEqual(fixture.calls.filter((call) => call.kind === "provider").map((call) => call.id), ["org_person"]);
  assert.equal(fixture.calls.find((call) => call.kind === "subscription").value.userId, "org_person");
});

test("RevenueCat transfer events reconcile both personal identities while excluding organization recipients", async () => {
  const fixture = revenueCatFixture({ "person-a": "person", "person-b": "person", "shared-space": "organization" });
  const payload = fixture.constructRevenueCatWebhookEvent({ api_version: "1.0", event: {
    id: "transfer-1", type: "TRANSFER", transferred_from: ["person-a"], transferred_to: ["shared-space", "person-b", "person-b"],
  } });
  assert.deepEqual(await fixture.processRevenueCatWebhookEvent({ ...fixture.input, payload }), { processed: true });
  assert.deepEqual(fixture.calls.filter((call) => call.kind === "provider").map((call) => call.id), ["person-a", "person-b"]);
  assert.deepEqual(fixture.calls.filter((call) => call.kind === "subscription").map((call) => call.value.userId), ["person-a", "person-b"]);
  assert.deepEqual(await fixture.processRevenueCatWebhookEvent({ ...fixture.input, payload }), { processed: false });
});

test("credit reconciliation accepts the retained organization user identity without an auxiliary billing account", async () => {
  const queries = [];
  const tenantId = "shared-space";
  const service = load("../../src/lib/billing/credits.ts", {
    "@liaoran/shared": { BillingCreditTopupResponseSchema: { parse: (value) => value } },
    "../../db/postgres": { PostgresStore: class {
      constructor(_binding, userId, options) {
        assert.equal(userId, tenantId);
        assert.equal(options.allowDeletedTenant, true);
      }
      transaction(run) { return run(); }
      sql = { exec: async (sql, ...params) => {
        queries.push({ sql, params });
        if (sql.startsWith("SELECT")) return [{
          id: "topup-1", amount_cents: 1000, checkout_session_id: "checkout-1", payment_intent_id: null,
          applied_cents: 0, paid_at: null, status: "pending",
        }];
        return [];
      } };
    } },
    "../../db/schema/tenant": {},
    "./stripe-client": {
      retrieveStripeCreditPayment: async () => ({
        id: "checkout-1", mode: "payment", currency: "usd", client_reference_id: tenantId,
        metadata: { userId: tenantId, kind: "credits", topupId: "topup-1" },
        amount_total: 1000, amount_subtotal: 1000, payment_status: "unpaid", status: "open",
      }),
    },
  });
  const result = await service.reconcileCreditTopup({ postgres: {}, config: {}, userId: tenantId, topupId: "topup-1" });
  assert.equal(result.status, "pending");
  assert.match(queries[0].sql, /EXISTS \(SELECT 1 FROM "user" WHERE id = \$2\)/);
  assert.doesNotMatch(queries[0].sql, /billing_accounts|deleted_at/);
  assert.deepEqual(queries[0].params, ["topup-1", tenantId]);
});
