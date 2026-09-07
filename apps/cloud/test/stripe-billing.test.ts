import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createGlobalDb } from "../src/db";
import { tenantStore } from "./postgres-helpers";

import * as globalSchema from "../src/db/schema/global";
import { billingRouter, getStripeCheckoutEmail } from "../src/routes/billing";
import {
  authedGet,
  authedPost,
  createBillingFixture,
  jsonResponse,
  routeEnv,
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
      setName: async () => {},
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

async function readEntitlement(userId: string) {
  const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
  return db.query.userEntitlements.findFirst({
    where: eq(globalSchema.userEntitlements.userId, userId),
  });
}

async function readBillingSubscription(userId: string) {
  const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
  return db.query.billingSubscriptions.findFirst({
    where: eq(globalSchema.billingSubscriptions.userId, userId),
  });
}

async function countUsagePeriods(userId: string) {
  const store = tenantStore(userId);
  const row = (
    await store.sql.exec<{ count: number }>(
      "SELECT COUNT(*) AS count FROM usage_periods",
    )
  )[0];
  return row?.count ?? 0;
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

  it("creates a subscription checkout session for a paid plan", async () => {
    const { userId, token } = await createStripeBillingFixture();
    const stripeRequests: Array<{ url: string; body: URLSearchParams }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        stripeRequests.push({ url, body: requestBody(init) });
        if (url.startsWith("https://stripe.test/v1/prices?")) {
          return jsonResponse({
            data: [{ id: "price_pro", lookup_key: "liaoran_pro_monthly" }],
          });
        }
        if (url === "https://stripe.test/v1/checkout/sessions") {
          return jsonResponse({ url: "https://checkout.stripe.test/session" });
        }
        return jsonResponse({ error: { message: "unexpected request" } }, 500);
      }),
    );

    const response = await billingRouter.request(
      "https://example.test/checkout",
      authedPost(token, { plan: "pro" }),
      stripeRouteEnv(),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      url: "https://checkout.stripe.test/session",
    });
    const checkoutBody = stripeRequests.at(-1)?.body;
    expect(checkoutBody?.get("mode")).toBe("subscription");
    expect(checkoutBody?.get("client_reference_id")).toBe(userId);
    expect(checkoutBody?.get("line_items[0][price]")).toBe("price_pro");
    expect(checkoutBody?.get("metadata[plan]")).toBe("pro");
    expect(checkoutBody?.get("metadata[interval]")).toBe("monthly");
    expect(checkoutBody?.get("subscription_data[metadata][userId]")).toBe(
      userId,
    );
  });

  it("creates a yearly subscription checkout session using the matching Stripe lookup key", async () => {
    const { token } = await createStripeBillingFixture();
    const stripeRequests: Array<{ url: string; body: URLSearchParams }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        stripeRequests.push({ url, body: requestBody(init) });
        if (url.startsWith("https://stripe.test/v1/prices?")) {
          expect(decodeURIComponent(url)).toContain(
            "lookup_keys[]=liaoran_max_yearly",
          );
          return jsonResponse({
            data: [
              { id: "price_max_yearly", lookup_key: "liaoran_max_yearly" },
            ],
          });
        }
        if (url === "https://stripe.test/v1/checkout/sessions") {
          return jsonResponse({ url: "https://checkout.stripe.test/yearly" });
        }
        return jsonResponse({ error: { message: "unexpected request" } }, 500);
      }),
    );

    const response = await billingRouter.request(
      "https://example.test/checkout",
      authedPost(token, { plan: "max", interval: "yearly" }),
      stripeRouteEnv(),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      url: "https://checkout.stripe.test/yearly",
    });
    const checkoutBody = stripeRequests.at(-1)?.body;
    expect(checkoutBody?.get("line_items[0][price]")).toBe("price_max_yearly");
    expect(checkoutBody?.get("metadata[plan]")).toBe("max");
    expect(checkoutBody?.get("metadata[interval]")).toBe("yearly");
    expect(
      checkoutBody?.get("subscription_data[metadata][priceLookupKey]"),
    ).toBe("liaoran_max_yearly");
  });

  it("rejects checkout when the user already has a paid entitlement", async () => {
    const { userId, token } = await createStripeBillingFixture();
    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    const now = new Date();
    await db
      .update(globalSchema.userEntitlements)
      .set({
        plan: "pro",
        currentPeriodStart: now,
        currentPeriodEnd: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
        overrideJson: null,
        updatedAt: now,
      })
      .where(eq(globalSchema.userEntitlements.userId, userId));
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
    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    const now = new Date();
    const currentPeriodEnd = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);
    await db
      .update(globalSchema.userEntitlements)
      .set({
        plan: "pro",
        currentPeriodStart: now,
        currentPeriodEnd,
        overrideJson: null,
        updatedAt: now,
      })
      .where(eq(globalSchema.userEntitlements.userId, userId));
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
      rawStatusJson: JSON.stringify({ cancel_at_period_end: true }),
      createdAt: now,
      updatedAt: now,
    });

    const response = await billingRouter.request(
      "https://example.test/usage",
      authedGet(token),
      stripeRouteEnv({ UserWorkspace: fakeUserWorkspaceNamespace(0) }),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      billing?: {
        subscription?: {
          provider: string;
          plan: string;
          status: string;
          cancelAtPeriodEnd: boolean;
          currentPeriodEnd: string;
          providerProductId: string | null;
          providerStore: string | null;
        } | null;
      };
    };
    expect(body.billing?.subscription).toEqual({
      provider: "stripe",
      plan: "pro",
      status: "active",
      cancelAtPeriodEnd: true,
      currentPeriodEnd: currentPeriodEnd.toISOString(),
      providerProductId: "liaoran_pro_monthly",
      providerStore: null,
    });
  });

  it("treats Stripe cancel_at as a scheduled cancellation", async () => {
    const { userId, token } = await createStripeBillingFixture();
    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    const now = new Date("2026-06-16T11:49:54.000Z");
    const currentPeriodStart = new Date("2026-06-16T09:44:59.000Z");
    const currentPeriodEnd = new Date("2026-07-16T09:44:59.000Z");
    await db
      .update(globalSchema.userEntitlements)
      .set({
        plan: "max",
        currentPeriodStart,
        currentPeriodEnd,
        overrideJson: null,
        updatedAt: now,
      })
      .where(eq(globalSchema.userEntitlements.userId, userId));
    await db.insert(globalSchema.billingSubscriptions).values({
      id: `stripe:sub_cancel_at_${userId}`,
      userId,
      provider: "stripe",
      providerCustomerId: "cus_cancel_at",
      providerSubscriptionId: `sub_cancel_at_${userId}`,
      providerProductId: "liaoran_max_yearly",
      plan: "max",
      status: "active",
      currentPeriodStart,
      currentPeriodEnd,
      environment: "test",
      rawStatusJson: JSON.stringify({
        cancel_at_period_end: false,
        cancel_at: Math.floor(currentPeriodEnd.getTime() / 1000),
        canceled_at: Math.floor(now.getTime() / 1000),
        ended_at: null,
      }),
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
      billing: {
        subscription: {
          provider: "stripe",
          plan: "max",
          status: "active",
          cancelAtPeriodEnd: true,
          currentPeriodEnd: currentPeriodEnd.toISOString(),
        },
      },
    });
  });

  it("creates a billing portal session for an existing Stripe customer", async () => {
    const { userId, token } = await createStripeBillingFixture();
    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    const now = new Date();
    await db.insert(globalSchema.billingSubscriptions).values({
      id: `stripe:sub_existing_${userId}`,
      userId,
      provider: "stripe",
      providerCustomerId: "cus_existing",
      providerSubscriptionId: `sub_existing_${userId}`,
      providerProductId: "liaoran_pro_monthly",
      plan: "pro",
      status: "active",
      currentPeriodStart: now,
      currentPeriodEnd: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
      environment: "test",
      rawStatusJson: null,
      createdAt: now,
      updatedAt: now,
    });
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

  it("updates entitlement from a verified checkout completed webhook", async () => {
    const { userId } = await createStripeBillingFixture();
    let subscriptionFetches = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        expect(String(input)).toContain("/v1/subscriptions/sub_pro");
        subscriptionFetches += 1;
        return jsonResponse({
          id: "sub_pro",
          customer: "cus_pro",
          status: "active",
          current_period_start: 1_780_000_000,
          current_period_end: 1_782_592_000,
          metadata: { userId, plan: "pro" },
          items: {
            data: [
              {
                price: {
                  id: "price_pro",
                  lookup_key: "liaoran_pro_monthly",
                },
              },
            ],
          },
        });
      }),
    );
    const event = {
      id: `evt_${crypto.randomUUID()}`,
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_test",
          mode: "subscription",
          client_reference_id: userId,
          customer: "cus_pro",
          subscription: "sub_pro",
          metadata: { userId, plan: "pro" },
        },
      },
    };
    const payload = JSON.stringify(event);
    const signature = await stripeSignature(
      payload,
      Math.floor(Date.now() / 1000),
    );

    const response = await billingRouter.request(
      "https://example.test/stripe/webhook",
      {
        method: "POST",
        headers: { "stripe-signature": signature },
        body: payload,
      },
      stripeRouteEnv(),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      received: true,
      processed: true,
    });
    const entitlement = await readEntitlement(userId);
    expect(entitlement).toMatchObject({
      plan: "pro",
    });
    expect(entitlement?.currentPeriodStart).toEqual(
      new Date(1_780_000_000 * 1000),
    );
    expect(entitlement?.currentPeriodEnd).toEqual(
      new Date(1_782_592_000 * 1000),
    );
    await expect(readBillingSubscription(userId)).resolves.toMatchObject({
      provider: "stripe",
      providerCustomerId: "cus_pro",
      providerSubscriptionId: "sub_pro",
      providerProductId: "liaoran_pro_monthly",
      plan: "pro",
      status: "active",
      environment: "test",
    });
    expect(subscriptionFetches).toBe(1);
  });

  it("keeps the usage period when cancellation is toggled", async () => {
    const now = new Date("2026-06-08T00:00:00.000Z");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    const { userId, token } = await createStripeBillingFixture();
    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    const periodStart = new Date("2026-06-01T00:00:00.000Z");
    const periodEnd = new Date("2026-07-01T00:00:00.000Z");
    const shiftedPeriodStart = new Date("2026-06-08T00:00:00.000Z");
    const shiftedPeriodEnd = new Date("2026-07-08T00:00:00.000Z");
    const laterShiftedPeriodStart = new Date("2026-06-09T00:00:00.000Z");
    const laterShiftedPeriodEnd = new Date("2026-07-09T00:00:00.000Z");
    await db
      .update(globalSchema.userEntitlements)
      .set({
        plan: "pro",
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        overrideJson: null,
        updatedAt: now,
      })
      .where(eq(globalSchema.userEntitlements.userId, userId));
    await db.insert(globalSchema.billingSubscriptions).values({
      id: "stripe:sub_resumed",
      userId,
      provider: "stripe",
      providerCustomerId: "cus_resumed",
      providerSubscriptionId: "sub_resumed",
      providerProductId: "liaoran_pro_monthly",
      plan: "pro",
      status: "active",
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      environment: "test",
      rawStatusJson: JSON.stringify({ cancel_at_period_end: false }),
      createdAt: now,
      updatedAt: now,
    });

    async function postSubscriptionUpdated(input: {
      previousAttributes: Record<string, unknown>;
      cancelAtPeriodEnd: boolean;
      cancelAt: number | null;
      currentPeriodStart: Date;
      currentPeriodEnd: Date;
    }) {
      const event = {
        id: `evt_${crypto.randomUUID()}`,
        type: "customer.subscription.updated",
        data: {
          previous_attributes: input.previousAttributes,
          object: {
            id: "sub_resumed",
            customer: "cus_resumed",
            status: "active",
            cancel_at_period_end: input.cancelAtPeriodEnd,
            cancel_at: input.cancelAt,
            current_period_start: Math.floor(
              input.currentPeriodStart.getTime() / 1000,
            ),
            current_period_end: Math.floor(
              input.currentPeriodEnd.getTime() / 1000,
            ),
            metadata: { userId, plan: "pro" },
            items: {
              data: [
                {
                  price: {
                    id: "price_pro",
                    lookup_key: "liaoran_pro_monthly",
                  },
                },
              ],
            },
          },
        },
      };
      const payload = JSON.stringify(event);
      const signature = await stripeSignature(
        payload,
        Math.floor(Date.now() / 1000),
      );

      return billingRouter.request(
        "https://example.test/stripe/webhook",
        {
          method: "POST",
          headers: { "stripe-signature": signature },
          body: payload,
        },
        stripeRouteEnv(),
      );
    }

    const firstUsage = await billingRouter.request(
      "https://example.test/usage",
      authedGet(token),
      stripeRouteEnv({ UserWorkspace: fakeUserWorkspaceNamespace(2_048) }),
    );
    expect(firstUsage.status).toBe(200);
    expect(await countUsagePeriods(userId)).toBe(1);

    const cancelResponse = await postSubscriptionUpdated({
      previousAttributes: { cancel_at: null },
      cancelAtPeriodEnd: true,
      cancelAt: Math.floor(periodEnd.getTime() / 1000),
      currentPeriodStart: shiftedPeriodStart,
      currentPeriodEnd: shiftedPeriodEnd,
    });
    expect(cancelResponse.status).toBe(200);
    const secondUsage = await billingRouter.request(
      "https://example.test/usage",
      authedGet(token),
      stripeRouteEnv({ UserWorkspace: fakeUserWorkspaceNamespace(2_048) }),
    );
    expect(secondUsage.status).toBe(200);
    await expect(secondUsage.clone().json()).resolves.toMatchObject({
      billing: {
        subscription: {
          cancelAtPeriodEnd: true,
        },
      },
    });
    let entitlement = await readEntitlement(userId);
    expect(entitlement?.currentPeriodStart).toEqual(periodStart);
    expect(entitlement?.currentPeriodEnd).toEqual(periodEnd);
    expect(await countUsagePeriods(userId)).toBe(1);
    let subscription = await readBillingSubscription(userId);
    expect(subscription).toMatchObject({
      status: "active",
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
    });
    expect(JSON.parse(subscription?.rawStatusJson ?? "{}")).toMatchObject({
      cancel_at_period_end: true,
    });

    const resumeResponse = await postSubscriptionUpdated({
      previousAttributes: { cancel_at: Math.floor(periodEnd.getTime() / 1000) },
      cancelAtPeriodEnd: false,
      cancelAt: null,
      currentPeriodStart: laterShiftedPeriodStart,
      currentPeriodEnd: laterShiftedPeriodEnd,
    });
    expect(resumeResponse.status).toBe(200);
    const thirdUsage = await billingRouter.request(
      "https://example.test/usage",
      authedGet(token),
      stripeRouteEnv({ UserWorkspace: fakeUserWorkspaceNamespace(2_048) }),
    );
    expect(thirdUsage.status).toBe(200);
    await expect(thirdUsage.clone().json()).resolves.toMatchObject({
      billing: {
        subscription: {
          cancelAtPeriodEnd: false,
        },
      },
    });
    entitlement = await readEntitlement(userId);
    expect(entitlement?.currentPeriodStart).toEqual(periodStart);
    expect(entitlement?.currentPeriodEnd).toEqual(periodEnd);
    expect(await countUsagePeriods(userId)).toBe(1);
    subscription = await readBillingSubscription(userId);
    expect(subscription).toMatchObject({
      status: "active",
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
    });
    expect(JSON.parse(subscription?.rawStatusJson ?? "{}")).toMatchObject({
      cancel_at_period_end: false,
    });
  });

  it("updates the usage period when a subscription enters a new cycle", async () => {
    const { userId } = await createStripeBillingFixture();
    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    const now = new Date("2026-06-08T00:00:00.000Z");
    const periodStart = new Date("2026-06-01T00:00:00.000Z");
    const periodEnd = new Date("2026-07-01T00:00:00.000Z");
    const nextPeriodEnd = new Date("2026-08-01T00:00:00.000Z");
    await db
      .update(globalSchema.userEntitlements)
      .set({
        plan: "pro",
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        overrideJson: null,
        updatedAt: now,
      })
      .where(eq(globalSchema.userEntitlements.userId, userId));
    await db.insert(globalSchema.billingSubscriptions).values({
      id: "stripe:sub_cycle",
      userId,
      provider: "stripe",
      providerCustomerId: "cus_cycle",
      providerSubscriptionId: "sub_cycle",
      providerProductId: "liaoran_pro_monthly",
      plan: "pro",
      status: "active",
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      environment: "test",
      rawStatusJson: JSON.stringify({ latest_invoice: "in_old" }),
      createdAt: now,
      updatedAt: now,
    });
    const event = {
      id: `evt_${crypto.randomUUID()}`,
      type: "customer.subscription.updated",
      data: {
        previous_attributes: {
          latest_invoice: "in_old",
          items: {
            data: [
              {
                id: "si_cycle",
                current_period_start: Math.floor(periodStart.getTime() / 1000),
                current_period_end: Math.floor(periodEnd.getTime() / 1000),
              },
            ],
          },
        },
        object: {
          id: "sub_cycle",
          customer: "cus_cycle",
          status: "active",
          current_period_start: Math.floor(periodEnd.getTime() / 1000),
          current_period_end: Math.floor(nextPeriodEnd.getTime() / 1000),
          latest_invoice: "in_new",
          metadata: { userId, plan: "pro" },
          items: {
            data: [
              {
                id: "si_cycle",
                current_period_start: Math.floor(periodEnd.getTime() / 1000),
                current_period_end: Math.floor(nextPeriodEnd.getTime() / 1000),
                price: {
                  id: "price_pro",
                  lookup_key: "liaoran_pro_monthly",
                },
              },
            ],
          },
        },
      },
    };
    const payload = JSON.stringify(event);
    const signature = await stripeSignature(
      payload,
      Math.floor(Date.now() / 1000),
    );

    const response = await billingRouter.request(
      "https://example.test/stripe/webhook",
      {
        method: "POST",
        headers: { "stripe-signature": signature },
        body: payload,
      },
      stripeRouteEnv(),
    );

    expect(response.status).toBe(200);
    const entitlement = await readEntitlement(userId);
    expect(entitlement?.currentPeriodStart).toEqual(periodEnd);
    expect(entitlement?.currentPeriodEnd).toEqual(nextPeriodEnd);
    await expect(readBillingSubscription(userId)).resolves.toMatchObject({
      currentPeriodStart: periodEnd,
      currentPeriodEnd: nextPeriodEnd,
    });
  });

  it("keeps the usage period when an active subscription is canceled immediately", async () => {
    const now = new Date("2026-06-08T00:00:00.000Z");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    const { userId, token } = await createStripeBillingFixture();
    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    const periodStart = new Date("2026-06-01T00:00:00.000Z");
    const periodEnd = new Date("2026-07-01T00:00:00.000Z");
    await db
      .update(globalSchema.userEntitlements)
      .set({
        plan: "pro",
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        overrideJson: null,
        updatedAt: now,
      })
      .where(eq(globalSchema.userEntitlements.userId, userId));
    await db.insert(globalSchema.billingSubscriptions).values({
      id: "stripe:sub_deleted",
      userId,
      provider: "stripe",
      providerCustomerId: "cus_deleted",
      providerSubscriptionId: "sub_deleted",
      providerProductId: "liaoran_pro_monthly",
      plan: "pro",
      status: "active",
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      environment: "test",
      rawStatusJson: JSON.stringify({ status: "active" }),
      createdAt: now,
      updatedAt: now,
    });

    const firstUsage = await billingRouter.request(
      "https://example.test/usage",
      authedGet(token),
      stripeRouteEnv({ UserWorkspace: fakeUserWorkspaceNamespace(2_048) }),
    );
    expect(firstUsage.status).toBe(200);
    expect(await countUsagePeriods(userId)).toBe(1);

    const event = {
      id: `evt_${crypto.randomUUID()}`,
      type: "customer.subscription.deleted",
      data: {
        object: {
          id: "sub_deleted",
          customer: "cus_deleted",
          status: "canceled",
          current_period_start: Math.floor(now.getTime() / 1000),
          current_period_end: Math.floor(
            new Date("2026-07-08T00:00:00.000Z").getTime() / 1000,
          ),
          metadata: { userId, plan: "pro" },
          items: {
            data: [
              {
                price: {
                  id: "price_pro",
                  lookup_key: "liaoran_pro_monthly",
                },
              },
            ],
          },
        },
      },
    };
    const payload = JSON.stringify(event);
    const signature = await stripeSignature(
      payload,
      Math.floor(Date.now() / 1000),
    );

    const response = await billingRouter.request(
      "https://example.test/stripe/webhook",
      {
        method: "POST",
        headers: { "stripe-signature": signature },
        body: payload,
      },
      stripeRouteEnv(),
    );

    expect(response.status).toBe(200);
    const secondUsage = await billingRouter.request(
      "https://example.test/usage",
      authedGet(token),
      stripeRouteEnv({ UserWorkspace: fakeUserWorkspaceNamespace(2_048) }),
    );
    expect(secondUsage.status).toBe(200);
    const entitlement = await readEntitlement(userId);
    expect(entitlement).toMatchObject({ plan: "free" });
    expect(entitlement?.currentPeriodStart).toEqual(periodStart);
    expect(entitlement?.currentPeriodEnd).toEqual(periodEnd);
    expect(await countUsagePeriods(userId)).toBe(1);
  });

  it("skips a webhook event that was already processed", async () => {
    const { userId } = await createStripeBillingFixture();
    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    const eventId = `evt_${crypto.randomUUID()}`;
    const now = new Date();
    await db.insert(globalSchema.billingProviderEvents).values({
      provider: "stripe",
      eventId,
      eventType: "checkout.session.completed",
      processedAt: now,
      createdAt: now,
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const payload = JSON.stringify({
      id: eventId,
      type: "checkout.session.completed",
      data: {
        object: {
          mode: "subscription",
          client_reference_id: userId,
          subscription: "sub_duplicate",
        },
      },
    });
    const signature = await stripeSignature(
      payload,
      Math.floor(Date.now() / 1000),
    );

    const response = await billingRouter.request(
      "https://example.test/stripe/webhook",
      {
        method: "POST",
        headers: { "stripe-signature": signature },
        body: payload,
      },
      stripeRouteEnv(),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      received: true,
      processed: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
