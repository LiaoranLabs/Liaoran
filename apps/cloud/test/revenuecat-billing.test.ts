import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createGlobalDb } from "../src/db";

import * as globalSchema from "../src/db/schema/global";
import { resolveUserEntitlement } from "../src/lib/billing/entitlements";
import { billingRouter } from "../src/routes/billing";
import {
  authedGet,
  authedPost,
  createBillingFixture,
  jsonResponse,
  routeEnv,
} from "./billing-helpers";

const REVENUECAT_ENV = {
  IS_DEV: "1",
  REVENUECAT_SECRET_API_KEY: "sk_rc_liaoran",
  REVENUECAT_WEBHOOK_AUTHORIZATION: "Bearer rc_webhook_liaoran",
  REVENUECAT_TEST_PUBLIC_API_KEY: "REDACTED_REVENUECAT_TEST_STORE_KEY",
  REVENUECAT_IOS_PUBLIC_API_KEY: "appl_public_liaoran",
  REVENUECAT_ANDROID_PUBLIC_API_KEY: "goog_public_liaoran",
  REVENUECAT_ENTITLEMENT_PLAN_KEYS_JSON:
    '{"liaoran_pro":"pro","liaoran_max":"max"}',
  REVENUECAT_API_BASE_URL: "https://revenuecat.test/v1",
};

function createRevenueCatBillingFixture() {
  return createBillingFixture("revenuecat-billing-test");
}

function revenueCatRouteEnv(overrides: Partial<Env> = {}): Env {
  return routeEnv(REVENUECAT_ENV, overrides);
}

function revenueCatWebhookRequest(body: unknown): RequestInit {
  return {
    method: "POST",
    headers: {
      Authorization: REVENUECAT_ENV.REVENUECAT_WEBHOOK_AUTHORIZATION,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  };
}

function revenueCatEvent(userId: string, id = crypto.randomUUID()) {
  return {
    api_version: "1.0",
    event: {
      id,
      type: "INITIAL_PURCHASE",
      app_user_id: userId,
      original_app_user_id: userId,
      environment: "SANDBOX",
      event_timestamp_ms: Date.parse("2026-06-01T00:00:00Z"),
    },
  };
}

function revenueCatSubscriber(input: {
  userId: string;
  entitlementId?: string;
  productId?: string;
  expiresDate?: string | null;
  unsubscribeDetectedAt?: string | null;
}) {
  const entitlementId = input.entitlementId ?? "liaoran_max";
  const productId = input.productId ?? "liaoran_max:monthly-auto";
  const expiresDate = input.expiresDate ?? "2026-07-01T00:00:00Z";
  return {
    request_date: "2026-06-01T00:00:01Z",
    subscriber: {
      first_seen: "2026-05-01T00:00:00Z",
      original_app_user_id: input.userId,
      management_url: "https://apps.apple.com/account/subscriptions",
      entitlements: {
        [entitlementId]: {
          expires_date: expiresDate,
          grace_period_expires_date: null,
          product_identifier: productId,
          purchase_date: "2026-06-01T00:00:00Z",
        },
      },
      subscriptions: {
        [productId]: {
          auto_resume_date: null,
          billing_issues_detected_at: null,
          expires_date: expiresDate,
          grace_period_expires_date: null,
          is_sandbox: true,
          original_purchase_date: "2026-06-01T00:00:00Z",
          ownership_type: "PURCHASED",
          period_type: "normal",
          purchase_date: "2026-06-01T00:00:00Z",
          refunded_at: null,
          store: "app_store",
          store_transaction_id: "1000000123456789",
          unsubscribe_detected_at: input.unsubscribeDetectedAt ?? null,
        },
      },
    },
  };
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

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("RevenueCat billing", () => {
  it("returns native billing configuration to authenticated mobile clients", async () => {
    const { userId, token } = await createRevenueCatBillingFixture();

    const response = await billingRouter.request(
      "https://example.test/revenuecat/config",
      authedGet(token),
      revenueCatRouteEnv(),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      available: true,
      appUserId: userId,
      platformApiKeys: {
        ios: "appl_public_liaoran",
        android: "goog_public_liaoran",
      },
    });
  });

  it("can use a dev Test Store key and only the Liaoran Pro entitlement", async () => {
    const { userId, token } = await createRevenueCatBillingFixture();

    const response = await billingRouter.request(
      "https://example.test/revenuecat/config",
      authedGet(token),
      revenueCatRouteEnv({
        REVENUECAT_IOS_PUBLIC_API_KEY: "",
        REVENUECAT_ANDROID_PUBLIC_API_KEY: "",
        REVENUECAT_ENTITLEMENT_PLAN_KEYS_JSON: '{"Liaoran Pro":"pro"}',
      } as Partial<Env>),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      available: true,
      appUserId: userId,
      platformApiKeys: {
        ios: "REDACTED_REVENUECAT_TEST_STORE_KEY",
        android: "REDACTED_REVENUECAT_TEST_STORE_KEY",
      },
    });
  });

  it("syncs a RevenueCat webhook into billing subscriptions and entitlements", async () => {
    const { userId } = await createRevenueCatBillingFixture();
    const before = await readEntitlement(userId);
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        expect(String(input)).toBe(
          `https://revenuecat.test/v1/subscribers/${encodeURIComponent(userId)}`,
        );
        expect(init?.headers).toEqual({
          Authorization: "Bearer sk_rc_liaoran",
        });
        return jsonResponse(revenueCatSubscriber({ userId }));
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    const event = revenueCatEvent(userId);
    const response = await billingRouter.request(
      "https://example.test/revenuecat/webhook",
      revenueCatWebhookRequest(event),
      revenueCatRouteEnv(),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ received: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const subscribed = {
      provider: "revenuecat",
      providerCustomerId: userId,
      providerSubscriptionId: userId,
      providerProductId: "liaoran_max:monthly-auto",
      plan: "max",
      status: "active",
      environment: "sandbox",
      store: "app_store",
      cancelAtPeriodEnd: false,
      currentPeriodEnd: new Date("2026-07-01T00:00:00Z"),
    };
    await expect(
      resolveUserEntitlement(
        env.HYPERDRIVE,
        userId,
        new Date("2026-06-02T00:00:00Z"),
      ),
    ).resolves.toMatchObject({
      plan: "max",
      currentPeriodStart: before?.currentPeriodStart,
      currentPeriodEnd: before?.currentPeriodEnd,
    });
    await expect(readBillingSubscription(userId)).resolves.toMatchObject(
      subscribed,
    );

    const duplicate = await billingRouter.request(
      "https://example.test/revenuecat/webhook",
      revenueCatWebhookRequest(event),
      revenueCatRouteEnv(),
    );

    expect(duplicate.status).toBe(200);
    await expect(duplicate.json()).resolves.toEqual({ received: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await expect(readBillingSubscription(userId)).resolves.toMatchObject(
      subscribed,
    );
  });

  it("logs safe RevenueCat subscriber diagnostics when debug logging is enabled", async () => {
    const { userId, token } = await createRevenueCatBillingFixture();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          revenueCatSubscriber({
            userId,
            entitlementId: "liaoran_pro",
            productId: "liaoran_pro:yearly-auto",
          }),
        ),
      ),
    );
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const response = await billingRouter.request(
      "https://example.test/revenuecat/sync",
      authedPost(token),
      revenueCatRouteEnv({ REVENUECAT_DEBUG: "1" } as Partial<Env>),
    );

    expect(response.status).toBe(200);
    const parsedLogs = logSpy.mock.calls
      .map(([line]) => {
        try {
          return JSON.parse(String(line)) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .filter(Boolean);
    expect(parsedLogs).toContainEqual(
      expect.objectContaining({
        level: "info",
        tag: "billing:revenuecat",
        msg: "subscriber sync snapshot",
        userId,
        configuredEntitlementIds: { pro: "liaoran_pro", max: "liaoran_max" },
        revenueCatEntitlementIds: ["liaoran_pro"],
        revenueCatSubscriptionProductIds: ["liaoran_pro:yearly-auto"],
        selectedPlan: "pro",
        selectedProductId: "liaoran_pro:yearly-auto",
      }),
    );
    expect(logSpy.mock.calls.join("\n")).not.toContain("sk_rc_liaoran");
  });

  it("downgrades the entitlement when RevenueCat has no active paid entitlement", async () => {
    const { userId } = await createRevenueCatBillingFixture();
    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    const now = new Date("2026-06-01T00:00:00Z");
    await db.insert(globalSchema.billingSubscriptions).values({
      id: `revenuecat:${userId}`,
      userId,
      provider: "revenuecat",
      providerCustomerId: userId,
      providerSubscriptionId: userId,
      providerProductId: "liaoran_pro:monthly-auto",
      plan: "pro",
      status: "active",
      currentPeriodStart: now,
      currentPeriodEnd: new Date("2026-07-01T00:00:00Z"),
      environment: "sandbox",
      rawStatusJson: "{}",
      createdAt: now,
      updatedAt: now,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          request_date: "2026-07-02T00:00:00Z",
          subscriber: {
            original_app_user_id: userId,
            entitlements: {},
            subscriptions: {},
          },
        }),
      ),
    );

    const response = await billingRouter.request(
      "https://example.test/revenuecat/webhook",
      revenueCatWebhookRequest(
        revenueCatEvent(userId, "rc-event-expired-subscription"),
      ),
      revenueCatRouteEnv(),
    );

    expect(response.status).toBe(200);
    await expect(
      resolveUserEntitlement(
        env.HYPERDRIVE,
        userId,
        new Date("2026-06-15T00:00:00Z"),
      ),
    ).resolves.toMatchObject({ plan: "free" });
    await expect(readBillingSubscription(userId)).resolves.toMatchObject({
      provider: "revenuecat",
      plan: "free",
      status: "expired",
    });
  });
});
