import * as tenantSchema from "../src/db/schema/tenant";
import { readPurchasedCreditBalance } from "../src/lib/billing/credits";
import { assertCanStartAi } from "../src/lib/billing/ai-usage";
import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BillingUsageResponseSchema } from "@liaoran/shared";
import { createGlobalDb, getTenantDb } from "../src/db";
import { incrementAiUsagePeriod } from "../src/lib/billing/usage-periods";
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

  it("rejects checkout when the user already has a paid subscription", async () => {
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
    await db.insert(globalSchema.billingSubscriptions).values({
      id: `stripe:sub_checkout_${userId}`,
      userId,
      provider: "stripe",
      providerCustomerId: "cus_checkout",
      providerSubscriptionId: `sub_checkout_${userId}`,
      providerProductId: "liaoran_pro_monthly",
      plan: "pro",
      status: "active",
      currentPeriodStart: now,
      currentPeriodEnd: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
      environment: "test",
      createdAt: now,
      updatedAt: now,
    });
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

describe("Stripe credit top-up", () => {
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
    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    await db
      .update(globalSchema.userEntitlements)
      .set({ plan: "pro" })
      .where(eq(globalSchema.userEntitlements.userId, f.userId));
    await checkout(f.token, 500);
    expect((await readEntitlement(f.userId))?.plan).toBe("pro");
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
    expect((await f.balance()).remaining).toBe(10);
    expect(
      await f.db.select().from(tenantSchema.creditTransactions),
    ).toHaveLength(1);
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
