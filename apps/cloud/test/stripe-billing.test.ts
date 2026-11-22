import * as tenantSchema from "../src/db/schema/tenant";
import { readPurchasedCreditBalance } from "../src/lib/billing/credits";
import { assertCanStartAi } from "../src/lib/billing/ai-usage";
import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BillingUsageResponseSchema } from "@liaoran/shared";
import { createGlobalDb, getTenantDb } from "../src/db";
import { resolveUserEntitlement } from "../src/lib/billing/entitlements";
import { incrementAiUsagePeriod } from "../src/lib/billing/usage-periods";

import * as globalSchema from "../src/db/schema/global";
import { billingRouter, getStripeCheckoutEmail } from "../src/routes/billing";
import {
  authedGet,
  authedPost,
  createBillingFixture,
  jsonResponse,
  routeEnv,
  setSubscriptionPlan,
} from "./billing-helpers";

const STRIPE_ENV = {
  STRIPE_SECRET_KEY: "sk_test_liaoran",
  STRIPE_WEBHOOK_SECRET: "whsec_liaoran",
  STRIPE_PRICE_LOOKUP_KEYS_JSON: JSON.stringify({
    pro: {
      monthly: "liaoran_pro_monthly",
      yearly: "liaoran_pro_yearly",
    },
    max: {
      monthly: "liaoran_max_monthly",
      yearly: "liaoran_max_yearly",
    },
  }),
  STRIPE_CHECKOUT_SUCCESS_URL:
    "https://liaoran.test/settings/billing?checkout=success",
  STRIPE_CHECKOUT_CANCEL_URL:
    "https://liaoran.test/settings/billing?checkout=cancelled",
  STRIPE_PORTAL_RETURN_URL: "https://liaoran.test/settings/billing",
  STRIPE_API_BASE_URL: "https://stripe.test",
};

function createStripeBillingFixture() {
  return createBillingFixture("stripe-billing-test");
}

function fakeUserWorkspaceNamespace(totalBytes: number): Env["UserWorkspace"] {
  const namespace = {
    idFromName: (name: string) => name,
    get: () => ({
      __unsafe_ensureInitialized: async () => {},
      getWorkspaceInfo: async () => ({ totalBytes }),
    }),
    jurisdiction: () => namespace,
  };
  return namespace as unknown as Env["UserWorkspace"];
}

function stripeRouteEnv(overrides: Partial<Env> = {}): Env {
  return routeEnv(STRIPE_ENV, overrides);
}

function requestBody(init?: RequestInit): URLSearchParams {
  return new URLSearchParams(String(init?.body ?? ""));
}

async function stripeSignature(payload: string, timestamp: number) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(STRIPE_ENV.STRIPE_WEBHOOK_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const bytes = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      key,
      encoder.encode(`${timestamp}.${payload}`),
    ),
  );
  const signature = Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `t=${timestamp},v1=${signature}`;
}

async function readBillingSubscription(userId: string) {
  const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
  return db.query.billingSubscriptions.findFirst({
    where: eq(globalSchema.billingSubscriptions.userId, userId),
  });
}

async function postWebhook(
  type: string,
  object: Record<string, unknown>,
  eventId = `evt_${crypto.randomUUID()}`,
) {
  const payload = JSON.stringify({ id: eventId, type, data: { object } });
  return billingRouter.request(
    "https://example.test/stripe/webhook",
    {
      method: "POST",
      headers: {
        "stripe-signature": await stripeSignature(
          payload,
          Math.floor(Date.now() / 1000),
        ),
      },
      body: payload,
    },
    stripeRouteEnv(),
  );
}

async function linkStripeCustomer(userId: string, customerId: string) {
  await createGlobalDb(env.HYPERDRIVE, { schema: globalSchema })
    .update(globalSchema.userEntitlements)
    .set({ stripeCustomerId: customerId })
    .where(eq(globalSchema.userEntitlements.userId, userId));
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Stripe billing", () => {
  it("never sends internal auth placeholder addresses to Stripe", () => {
    expect(getStripeCheckoutEmail("user@example.com")).toBe("user@example.com");
    expect(
      getStripeCheckoutEmail("apple-hash@identity.invalid"),
    ).toBeUndefined();
    expect(getStripeCheckoutEmail("")).toBeUndefined();
  });

  it("rejects checkout when the user already has a paid subscription", async () => {
    const { userId, token } = await createStripeBillingFixture();
    await setSubscriptionPlan(userId, "pro");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await billingRouter.request(
      "https://example.test/checkout",
      authedPost(token, { plan: "max" }),
      stripeRouteEnv(),
    );

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: "A paid subscription is already active",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns subscription cancellation state from billing usage", async () => {
    const { userId, token } = await createStripeBillingFixture();
    await linkStripeCustomer(userId, "cus_canceling");
    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    const now = new Date();
    const currentPeriodEnd = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);
    await db.insert(globalSchema.billingSubscriptions).values({
      id: `stripe:sub_canceling_${userId}`,
      userId,
      provider: "stripe",
      providerCustomerId: "cus_canceling",
      providerSubscriptionId: `sub_canceling_${userId}`,
      providerProductId: "liaoran_pro_monthly",
      plan: "pro",
      status: "active",
      currentPeriodStart: now,
      currentPeriodEnd,
      environment: "test",
      cancelAtPeriodEnd: true,
      createdAt: now,
      updatedAt: now,
    });

    const response = await billingRouter.request(
      "https://example.test/usage",
      authedGet(token),
      stripeRouteEnv({ UserWorkspace: fakeUserWorkspaceNamespace(0) }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      entitlement: { plan: "pro" },
      billing: {
        portalAvailable: true,
        subscription: {
          provider: "stripe",
          plan: "pro",
          status: "active",
          cancelAtPeriodEnd: true,
          currentPeriodEnd: currentPeriodEnd.toISOString(),
          interval: "monthly",
          providerProductId: "liaoran_pro_monthly",
          providerStore: null,
        },
      },
    });
  });

  it("creates a billing portal session for the user's Stripe customer", async () => {
    const { userId, token } = await createStripeBillingFixture();
    await linkStripeCustomer(userId, "cus_existing");
    let portalBody: URLSearchParams | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        portalBody = requestBody(init);
        return jsonResponse({ url: "https://billing.stripe.test/session" });
      }),
    );

    const response = await billingRouter.request(
      "https://example.test/portal",
      authedPost(token),
      stripeRouteEnv(),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      url: "https://billing.stripe.test/session",
    });
    expect(portalBody?.get("customer")).toBe("cus_existing");
    expect(portalBody?.get("return_url")).toBe(
      STRIPE_ENV.STRIPE_PORTAL_RETURN_URL,
    );
  });

  it("refuses a billing portal session without a Stripe customer", async () => {
    const { token } = await createStripeBillingFixture();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await billingRouter.request(
      "https://example.test/portal",
      authedPost(token),
      stripeRouteEnv(),
    );

    expect(response.status).toBe(409);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refreshes subscriptions from Stripe when the owner asks for a sync", async () => {
    const { userId, token } = await createStripeBillingFixture();
    const sync = () =>
      billingRouter.request(
        "https://example.test/stripe/sync",
        authedPost(token),
        stripeRouteEnv(),
      );
    const unlinked = vi.fn();
    vi.stubGlobal("fetch", unlinked);
    expect((await sync()).status).toBe(200);
    expect(unlinked).not.toHaveBeenCalled();

    await linkStripeCustomer(userId, "cus_sync");
    const periodStart = Math.floor(Date.now() / 1000);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      expect(url.pathname).toBe("/v1/subscriptions");
      expect(url.searchParams.get("customer")).toBe("cus_sync");
      return jsonResponse({
        has_more: false,
        data: [
          {
            id: "sub_sync",
            customer: "cus_sync",
            status: "active",
            cancel_at_period_end: true,
            items: {
              data: [
                {
                  current_period_start: periodStart,
                  current_period_end: periodStart + 365 * 24 * 60 * 60,
                  price: { id: "price_max", lookup_key: "liaoran_max_yearly" },
                },
              ],
            },
          },
        ],
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    const response = await sync();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ synced: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expect(readBillingSubscription(userId)).resolves.toMatchObject({
      providerCustomerId: "cus_sync",
      providerSubscriptionId: "sub_sync",
      providerProductId: "liaoran_max_yearly",
      plan: "max",
      status: "active",
      environment: "test",
      cancelAtPeriodEnd: true,
    });
  });
});

describe("Stripe credit top-up", () => {
  function mockStripe() {
    const sessions = new Map<string, Record<string, unknown>>();
    const keys = new Map<string, string>();
    const refunds: Array<{
      id: string;
      status: string;
      amount: number;
      payment_intent?: string;
    }> = [];
    const disputes: typeof refunds = [];
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        if (init?.method === "POST") {
          const key = new Headers(init.headers).get("Idempotency-Key")!;
          const existing = keys.get(key);
          if (existing)
            return jsonResponse({
              id: existing,
              url: `https://checkout.stripe.test/${existing}`,
            });
          const body = requestBody(init),
            id = `cs_${crypto.randomUUID()}`;
          keys.set(key, id);
          sessions.set(id, {
            id,
            url: `https://checkout.stripe.test/${id}`,
            mode: "payment",
            status: "open",
            payment_status: "unpaid",
            currency: "usd",
            amount_total: Number(
              body.get("line_items[0][price_data][unit_amount]"),
            ),
            amount_subtotal: Number(
              body.get("line_items[0][price_data][unit_amount]"),
            ),
            client_reference_id: body.get("client_reference_id"),
            payment_intent: `pi_${id}`,
            metadata: {
              kind: body.get("metadata[kind]"),
              userId: body.get("metadata[userId]"),
              topupId: body.get("metadata[topupId]"),
            },
          });
          return jsonResponse({
            id,
            url: `https://checkout.stripe.test/${id}`,
          });
        }
        if (url.pathname === "/v1/refunds" || url.pathname === "/v1/disputes") {
          const adjustments =
            url.pathname === "/v1/refunds" ? refunds : disputes;
          const firstPayment = sessions.values().next().value?.payment_intent;
          return jsonResponse({
            data: adjustments.filter(
              (adjustment) =>
                (adjustment.payment_intent ?? firstPayment) ===
                url.searchParams.get("payment_intent"),
            ),
            has_more: false,
          });
        }
        if (url.pathname === "/v1/checkout/sessions")
          return jsonResponse({
            data: [...sessions.values()].filter(
              (s) =>
                s.payment_intent === url.searchParams.get("payment_intent"),
            ),
          });
        const session = sessions.get(url.pathname.split("/").at(-1)!);
        if (!session)
          throw new Error(`Unexpected Stripe request: ${url.pathname}`);
        return jsonResponse(session);
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    return { sessions, keys, refunds, disputes, fetchMock };
  }

  async function checkout(
    token: string,
    amountCents = 1000,
    requestId = crypto.randomUUID(),
  ) {
    const response = await billingRouter.request(
      "https://example.test/credits/checkout",
      authedPost(token, { amountCents, requestId }),
      stripeRouteEnv(),
    );
    expect(response.status).toBe(200);
    return (await response.json()) as { topupId: string; url: string };
  }
  function reconcile(token: string, id: string) {
    return billingRouter.request(
      `https://example.test/credits/topups/${id}/reconcile`,
      authedPost(token),
      stripeRouteEnv(),
    );
  }
  async function fixture(amountCents = 1000) {
    const user = await createStripeBillingFixture(),
      stripe = mockStripe();
    const order = await checkout(user.token, amountCents);
    const session = [...stripe.sessions.values()][0]!;
    const db = await getTenantDb(user.userId, env);
    const balance = () => readPurchasedCreditBalance(db);
    const paid = () =>
      Object.assign(session, { payment_status: "paid", status: "complete" });
    return { ...user, stripe, order, session, db, balance, paid };
  }

  it("creates exact-cent card payments with a stable idempotency key and return order ID", async () => {
    const f = await fixture(525);
    await checkout(f.token, 525, f.order.topupId);
    expect(f.stripe.sessions.size).toBe(1);
    expect(
      f.stripe.fetchMock.mock.calls.filter(
        (call) => call[1]?.method === "POST",
      ),
    ).toHaveLength(1);
    const call = f.stripe.fetchMock.mock.calls[0],
      body = requestBody(call[1]);
    expect(body.get("line_items[0][price_data][unit_amount]")).toBe("525");
    expect(body.get("payment_method_types[0]")).toBe("card");
    expect(body.get("mode")).toBe("payment");
    expect(new URL(body.get("success_url")!).searchParams.get("topupId")).toBe(
      f.order.topupId,
    );
    expect(body.get("success_url")).toContain(
      "session_id={CHECKOUT_SESSION_ID}",
    );
    expect(new Headers(call[1]!.headers).get("Idempotency-Key")).toBe(
      `credits:${f.userId}:${f.order.topupId}`,
    );
    expect((await f.balance()).remaining).toBe(0);
  });

  it.each([499, 100001, 525.5, "1000", null])(
    "rejects invalid amount %s before calling Stripe",
    async (amountCents) => {
      const { token } = await createStripeBillingFixture(),
        stripe = mockStripe();
      const response = await billingRouter.request(
        "https://example.test/credits/checkout",
        authedPost(token, { amountCents, requestId: crypto.randomUUID() }),
        stripeRouteEnv(),
      );
      expect(response.status).toBe(400);
      expect(stripe.fetchMock).not.toHaveBeenCalled();
    },
  );

  it("does not reuse a request ID for a changed amount", async () => {
    const f = await fixture();
    expect(
      (
        await billingRouter.request(
          "https://example.test/credits/checkout",
          authedPost(f.token, {
            requestId: f.order.topupId,
            amountCents: 2000,
          }),
          stripeRouteEnv(),
        )
      ).status,
    ).toBe(409);
    expect(f.stripe.sessions.size).toBe(1);
  });

  it("allows paid-plan users to buy Credits without changing their subscription", async () => {
    const f = await fixture();
    await setSubscriptionPlan(f.userId, "pro");
    await checkout(f.token, 500);
    expect((await resolveUserEntitlement(env.HYPERDRIVE, f.userId)).plan).toBe(
      "pro",
    );
  });

  it("rejects another user's order without accessing Stripe or their wallet", async () => {
    const f = await fixture(),
      other = await createStripeBillingFixture();
    const count = f.stripe.fetchMock.mock.calls.length;
    expect((await reconcile(other.token, f.order.topupId)).status).toBe(404);
    expect(f.stripe.fetchMock.mock.calls).toHaveLength(count);
    expect(
      await (await getTenantDb(other.userId, env))
        .select()
        .from(tenantSchema.creditTopups),
    ).toHaveLength(0);
  });

  it("grants once across concurrent callbacks, repeats and the return-page reconciliation", async () => {
    const f = await fixture();
    f.paid();
    const responses = await Promise.all([
      postWebhook("checkout.session.completed", f.session),
      postWebhook("checkout.session.async_payment_succeeded", f.session),
      reconcile(f.token, f.order.topupId),
    ]);
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await f.balance()).toMatchObject({ remaining: 10, granted: 10 });
    await postWebhook("checkout.session.completed", f.session);
    expect((await f.balance()).remaining).toBe(10);
  });

  it("waits for real payment confirmation and records expired sessions without a grant", async () => {
    const f = await fixture();
    await postWebhook("checkout.session.completed", f.session);
    expect((await f.balance()).remaining).toBe(0);
    f.session.status = "expired";
    expect(
      await (await reconcile(f.token, f.order.topupId)).json(),
    ).toMatchObject({ status: "expired" });
    expect((await f.balance()).remaining).toBe(0);
  });

  it("grants asynchronous success only after Stripe reports paid", async () => {
    const f = await fixture();
    await postWebhook("checkout.session.completed", f.session);
    f.paid();
    await postWebhook("checkout.session.async_payment_succeeded", f.session);
    expect((await f.balance()).remaining).toBe(10);
  });

  it("records failed payments without credits and ignores stale failure after success", async () => {
    const f = await fixture();
    await postWebhook("checkout.session.async_payment_failed", f.session);
    expect(
      await (await reconcile(f.token, f.order.topupId)).json(),
    ).toMatchObject({ status: "failed" });
    expect((await f.balance()).remaining).toBe(0);
    f.paid();
    await postWebhook("checkout.session.async_payment_failed", f.session);
    expect(
      await (await reconcile(f.token, f.order.topupId)).json(),
    ).toMatchObject({ status: "paid" });
    expect((await f.balance()).remaining).toBe(10);
  });

  it("acknowledges callbacks for a deleted account without granting credits", async () => {
    const f = await fixture();
    f.paid();
    await createGlobalDb(env.HYPERDRIVE, { schema: globalSchema })
      .delete(globalSchema.user)
      .where(eq(globalSchema.user.id, f.userId));
    expect(
      (await postWebhook("checkout.session.completed", f.session)).status,
    ).toBe(200);
    expect((await f.balance()).remaining).toBe(0);
  });

  it.each([
    { currency: "eur" },
    { amount_total: 999 },
    { amount_subtotal: 999 },
    { client_reference_id: "other" },
  ])("rejects inconsistent provider payment %j", async (override) => {
    const f = await fixture();
    f.paid();
    Object.assign(f.session, override);
    expect((await reconcile(f.token, f.order.topupId)).status).toBe(409);
    expect((await f.balance()).remaining).toBe(0);
  });

  it("applies partial refunds once and restores failed refunds from the latest snapshot", async () => {
    const f = await fixture();
    f.paid();
    await reconcile(f.token, f.order.topupId);
    f.stripe.refunds.push({ id: "re_1", status: "pending", amount: 250 });
    const object = { payment_intent: f.session.payment_intent };
    await postWebhook("refund.created", object);
    await postWebhook("charge.refunded", object);
    expect((await f.balance()).remaining).toBe(7.5);
    f.stripe.refunds[0].status = "failed";
    await postWebhook("refund.failed", object);
    await postWebhook("refund.created", object); // Old event must not restore the old refund snapshot.
    expect((await f.balance()).remaining).toBe(10);
  });

  it("handles a refund arriving before the checkout callback without temporary spendable credit", async () => {
    const f = await fixture();
    f.paid();
    f.stripe.refunds.push({ id: "re_full", status: "succeeded", amount: 1000 });
    await postWebhook("refund.updated", {
      payment_intent: f.session.payment_intent,
    });
    await postWebhook("checkout.session.completed", f.session);
    expect(await f.balance()).toMatchObject({
      remaining: 0,
      debt: 0,
      granted: 10,
    });
  });

  it("reconciles every refund page rather than only the first provider page", async () => {
    const f = await fixture();
    f.paid();
    const fetch = f.stripe.fetchMock.getMockImplementation()!;
    f.stripe.fetchMock.mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname !== "/v1/refunds") return fetch(input, init);
      const after = url.searchParams.get("starting_after");
      return jsonResponse({
        data: after
          ? [{ id: "re_last", status: "succeeded", amount: 50 }]
          : [{ id: "re_first", status: "succeeded", amount: 250 }],
        has_more: !after,
      });
    });
    await reconcile(f.token, f.order.topupId);
    expect((await f.balance()).remaining).toBe(7);
    expect(
      f.stripe.fetchMock.mock.calls.filter((call) =>
        String(call[0]).includes("starting_after=re_first"),
      ),
    ).toHaveLength(1);
  });

  it("creates debt after a spent purchase is refunded and repays it with a later purchase", async () => {
    const f = await fixture();
    f.paid();
    await reconcile(f.token, f.order.topupId);
    const period = {
      start: new Date("2026-06-01"),
      end: new Date("2026-07-01"),
    };
    await incrementAiUsagePeriod(
      f.db,
      period,
      {
        credits: 8,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cost: 8,
        runCount: 1,
      },
      0,
    );
    f.stripe.refunds.push({ id: "re_full", status: "succeeded", amount: 1000 });
    await postWebhook("refund.updated", {
      payment_intent: f.session.payment_intent,
    });
    expect(await f.balance()).toMatchObject({ remaining: 0, debt: 8 });
    await expect(assertCanStartAi(env, f.userId, f.db)).rejects.toMatchObject({
      code: "ai_credits_exhausted",
      details: { purchasedCreditsDebt: 8 },
    });
    const next = await checkout(f.token, 1000);
    const session = f.stripe.sessions.get(next.url.split("/").at(-1)!)!;
    Object.assign(session, { payment_status: "paid", status: "complete" });
    expect((await reconcile(f.token, next.topupId)).status).toBe(200);
    expect(await f.balance()).toMatchObject({ remaining: 2, debt: 0 });
    await postWebhook("refund.updated", {
      payment_intent: f.session.payment_intent,
    });
    expect(await f.balance()).toMatchObject({ remaining: 2, debt: 0 });
  });

  it("reverses disputes once, avoids double reversal, and restores a won dispute", async () => {
    const f = await fixture();
    f.paid();
    await reconcile(f.token, f.order.topupId);
    f.stripe.disputes.push({
      id: "dp_1",
      status: "needs_response",
      amount: 1000,
    });
    f.stripe.refunds.push({ id: "re_part", status: "succeeded", amount: 250 });
    const object = { payment_intent: f.session.payment_intent };
    await postWebhook("charge.dispute.created", object);
    await postWebhook("charge.dispute.updated", object);
    expect((await f.balance()).remaining).toBe(0);
    f.stripe.disputes[0].status = "won";
    await postWebhook("charge.dispute.closed", object);
    expect((await f.balance()).remaining).toBe(7.5);
  });
});
