import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  activeBillingSubscription,
  BillingSubscriptionSummarySchema,
  BILLING_UNLIMITED_QUOTA,
  BillingCheckoutRequestSchema,
  BillingCreditCheckoutRequestSchema,
  BillingPurchasedCreditsSchema,
  isUnlimitedBillingQuota,
  parseCreditTopupAmount,
  billingCreditBalance,
  type BillingSubscriptionSummary,
} from "./usage.ts";

describe("billing subscription purchase eligibility", () => {
  const subscription: BillingSubscriptionSummary = {
    provider: "stripe",
    plan: "pro",
    status: "active",
    cancelAtPeriodEnd: false,
    currentPeriodEnd: "2026-12-16T00:00:00Z",
    interval: "monthly",
    lifetime: false,
    providerProductId: "pro-monthly",
    providerStore: null,
    pendingChange: null,
  };

  it("lets expired, canceled and refunded subscribers purchase again", () => {
    for (const status of ["expired", "canceled", "refunded"]) {
      assert.equal(activeBillingSubscription({ ...subscription, status }), null);
    }
    assert.equal(activeBillingSubscription(null), null);
    assert.equal(activeBillingSubscription(undefined), null);
    assert.equal(
      activeBillingSubscription({ ...subscription, plan: "free" }),
      null,
    );
  });

  it("reads a summary from an older Worker as an unknown interval that is not lifetime", () => {
    const { interval, lifetime, ...older } = subscription;
    assert.equal(BillingSubscriptionSummarySchema.parse(older).interval, null);
    assert.equal(BillingSubscriptionSummarySchema.parse(older).lifetime, false);
    assert.equal(BillingSubscriptionSummarySchema.parse(subscription).interval, "monthly");
    assert.equal(
      BillingSubscriptionSummarySchema.safeParse({ ...subscription, interval: "weekly" }).success,
      false,
    );
  });

  it("keeps paid subscriptions in trials, grace and scheduled cancellation manageable", () => {
    for (const status of ["active", "trialing", "grace"]) {
      const paid = { ...subscription, status, cancelAtPeriodEnd: true };
      assert.equal(activeBillingSubscription(paid), paid);
    }
  });
});

describe("billing checkout request", () => {
  it("defaults older checkout requests to monthly", () => {
    assert.deepEqual(BillingCheckoutRequestSchema.parse({ plan: "pro" }), {
      plan: "pro",
      interval: "monthly",
    });
  });

  it("accepts yearly paid-plan checkout requests", () => {
    assert.deepEqual(
      BillingCheckoutRequestSchema.parse({ plan: "max", interval: "yearly" }),
      { plan: "max", interval: "yearly" },
    );
  });
});

describe("billing unlimited quota sentinel", () => {
  it("uses the maximum safe integer as the shared unlimited marker", () => {
    assert.equal(BILLING_UNLIMITED_QUOTA, Number.MAX_SAFE_INTEGER);
    assert.equal(isUnlimitedBillingQuota(Number.MAX_SAFE_INTEGER), true);
    assert.equal(isUnlimitedBillingQuota(Number.MAX_SAFE_INTEGER - 1), false);
  });
});

describe("credit top-up request", () => {
  it("accepts exact cents in the agreed range and rejects malformed orders", () => {
    const requestId = "3c3c8b4b-6b41-4657-b733-08f6e1e6b963";
    for (const amountCents of [500, 525, 100000])
      assert.equal(
        BillingCreditCheckoutRequestSchema.safeParse({ amountCents, requestId })
          .success,
        true,
      );
    for (const amountCents of [499, 100001, 525.5, "1000", NaN, Infinity])
      assert.equal(
        BillingCreditCheckoutRequestSchema.safeParse({ amountCents, requestId })
          .success,
        false,
      );
    assert.equal(
      BillingCreditCheckoutRequestSchema.safeParse({ amountCents: 500 })
        .success,
      false,
    );
  });

  it("parses dollar input without silently stripping punctuation or losing cents", () => {
    for (const [raw, expected] of [
      ["5", 500],
      ["5.01", 501],
      ["10.1", 1010],
      ["1000.00", 100000],
    ] as const)
      assert.equal(parseCreditTopupAmount(raw), expected);
    for (const raw of [
      "",
      "5.001",
      "1e2",
      "5,25",
      "-10",
      "4.99",
      "1000.01",
      "abc",
      "5.",
    ])
      assert.equal(parseCreditTopupAmount(raw), null);
  });

  it("keeps purchased spending separate from the plan and blocks debt", () => {
    const input = {
      quotas: { aiCredits: 10 },
      usage: { aiCreditsUsed: 15, aiPurchasedCreditsUsed: 8 },
      purchasedCredits: { granted: 20, used: 8, remaining: 12, debt: 0 },
    };
    assert.deepEqual(billingCreditBalance(input), {
      planRemaining: 3,
      purchasedRemaining: 12,
      debt: 0,
      available: 15,
    });
    assert.equal(
      billingCreditBalance({
        ...input,
        purchasedCredits: { ...input.purchasedCredits, debt: 2, remaining: 0 },
      }).available,
      0,
    );
  });

  it("never accepts a negative purchased balance", () => {
    assert.equal(
      BillingPurchasedCreditsSchema.safeParse({
        granted: 1,
        used: 2,
        remaining: -1,
      }).success,
      false,
    );
  });
});
