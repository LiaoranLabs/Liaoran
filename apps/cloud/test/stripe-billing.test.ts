import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ACCESS_TOKEN_COOKIE_NAME,
  signAccessToken,
} from "../src/lib/access-token";
import * as control from "../src/db/control/schema";
import { getD1Manager } from "../src/lib/d1-manager";
import { provisionUser } from "../src/lib/provision";
import { billingRouter } from "../src/routes/billing";

const STRIPE_ENV = {
  STRIPE_SECRET_KEY: "sk_test_liaoran",
  STRIPE_WEBHOOK_SECRET: "whsec_liaoran",
  STRIPE_PRICE_LOOKUP_KEYS_JSON:
    '{"pro":"liaoran_pro_monthly","max":"liaoran_max_monthly"}',
  STRIPE_CHECKOUT_SUCCESS_URL:
    "https://liaoran.test/settings/billing?checkout=success",
  STRIPE_CHECKOUT_CANCEL_URL:
    "https://liaoran.test/settings/billing?checkout=cancelled",
  STRIPE_PORTAL_RETURN_URL: "https://liaoran.test/settings/billing",
  STRIPE_API_BASE_URL: "https://stripe.test",
};

async function createStripeBillingFixture(): Promise<{
  userId: string;
  token: string;
}> {
  const userId = crypto.randomUUID();
  const d1 = getD1Manager(env);
  const provisioned = await provisionUser(env.liaoran_control, d1, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });
  const token = await signAccessToken(env, {
    userId,
    databaseId: provisioned.databaseId,
    sessionId: "stripe-billing-test",
  });
  return { userId, token };
}

function routeEnv(): Env {
  return {
    ...env,
    ...STRIPE_ENV,
  } as unknown as Env;
}

function authedRequest(
  path: string,
  token: string,
  body?: unknown,
): RequestInit {
  return {
    method: "POST",
    headers: {
      Cookie: `${ACCESS_TOKEN_COOKIE_NAME}=${token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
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
  const db = drizzle(env.liaoran_control, { schema: control });
  return db.query.userEntitlements.findFirst({
    where: eq(control.userEntitlements.userId, userId),
  });
}

async function readBillingSubscription(userId: string) {
  const db = drizzle(env.liaoran_control, { schema: control });
  return db.query.billingSubscriptions.findFirst({
    where: eq(control.billingSubscriptions.userId, userId),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Stripe billing", () => {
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
      authedRequest("/checkout", token, { plan: "pro" }),
      routeEnv(),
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
    expect(checkoutBody?.get("subscription_data[metadata][userId]")).toBe(
      userId,
    );
  });

  it("creates a billing portal session for an existing Stripe customer", async () => {
    const { userId, token } = await createStripeBillingFixture();
    const db = drizzle(env.liaoran_control, { schema: control });
    const now = new Date();
    await db.insert(control.billingSubscriptions).values({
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
      authedRequest("/portal", token),
      routeEnv(),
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
      routeEnv(),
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

  it("skips a webhook event that was already processed", async () => {
    const { userId } = await createStripeBillingFixture();
    const db = drizzle(env.liaoran_control, { schema: control });
    const eventId = `evt_${crypto.randomUUID()}`;
    const now = new Date();
    await db.insert(control.billingProviderEvents).values({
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
      routeEnv(),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      received: true,
      processed: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
