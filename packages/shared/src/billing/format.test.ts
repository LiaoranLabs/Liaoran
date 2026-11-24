import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  createBillingFormatters,
  formatBillingPeriod,
  subscriptionFacts,
} from "./format.ts";
import type { BillingSubscriptionSummary } from "./usage.ts";

describe("billing credit display", () => {
  it("preserves settlement precision for backoffice while retaining the default display", () => {
    const detailed = createBillingFormatters("en-US", {
      creditFractionDigits: 4,
    });
    assert.equal(detailed.credits(0.095362), "9.5362 Credits");
    assert.equal(detailed.credits(0.000067), "0.0067 Credits");
    assert.equal(detailed.credits(0.000001), "0.0001 Credits");
    assert.equal(detailed.credits(0), "0 Credits");
    assert.equal(detailed.credits(3), "300 Credits");
    assert.equal(
      createBillingFormatters("en-US").credits(0.095362),
      "10 Credits",
    );
  });
});

const formatters = {
  date: (value: string) => `date:${value.slice(0, 10)}`,
  dateTime: (value: string) => `datetime:${value}`,
};

describe("billing period display", () => {
  it("shows times for same-date billing periods", () => {
    const period = formatBillingPeriod(
      {
        currentPeriodStart: "2026-06-11T01:29:51Z",
        currentPeriodEnd: "2026-06-11T01:34:51Z",
      },
      formatters,
    );

    assert.deepEqual(period, {
      start: "datetime:2026-06-11T01:29:51Z",
      end: "datetime:2026-06-11T01:34:51Z",
    });
  });

  it("keeps normal multi-day billing periods date-only", () => {
    const period = formatBillingPeriod(
      {
        currentPeriodStart: "2026-06-11T01:29:51Z",
        currentPeriodEnd: "2026-07-11T01:29:51Z",
      },
      formatters,
    );

    assert.deepEqual(period, {
      start: "date:2026-06-11",
      end: "date:2026-07-11",
    });
  });
});

describe("subscription facts", () => {
  const t = (key: string) => key.replace("billing.", "");
  const now = new Date("2026-11-22T10:00:00Z");
  const subscription: BillingSubscriptionSummary = {
    provider: "stripe",
    plan: "pro",
    status: "active",
    cancelAtPeriodEnd: false,
    currentPeriodEnd: "2027-11-22T08:00:00Z",
    interval: "yearly",
    lifetime: false,
    providerProductId: "pro_yearly",
    providerStore: null,
    pendingChange: null,
  };
  const facts = (values: Partial<BillingSubscriptionSummary> = {}) =>
    subscriptionFacts({ ...subscription, ...values }, t, formatters, now).map(
      (fact) => `${fact.label}=${fact.value}`,
    );
  const cycle = "billingCycle=cycleYearly";
  const stripe = "billedThrough=Stripe";

  it("lists the billing cycle, the renewal date and where the plan is billed", () => {
    assert.deepEqual(facts(), [cycle, "renewsOn=date:2027-11-22", stripe]);
    assert.deepEqual(facts({ interval: "monthly", status: "trialing" }), [
      "billingCycle=cycleMonthly",
      "renewsOn=date:2027-11-22",
      stripe,
    ]);
  });

  it("shows when access ends once cancellation is scheduled", () => {
    assert.deepEqual(facts({ cancelAtPeriodEnd: true }), [cycle, "accessUntil=date:2027-11-22", stripe]);
    assert.deepEqual(facts({ status: "grace", cancelAtPeriodEnd: true }), [cycle, "accessUntil=date:2027-11-22", stripe]);
  });

  it("names the plan that follows the renewal while a change is scheduled", () => {
    assert.deepEqual(facts({ plan: "max", pendingChange: { plan: "pro", interval: "monthly" } }), [
      cycle,
      "renewsOn=date:2027-11-22",
      "afterRenewal=landing.plans.pro.name · cycleMonthly",
      stripe,
    ]);
    assert.deepEqual(facts({ pendingChange: { plan: null, interval: null } }), [cycle, "renewsOn=date:2027-11-22", stripe]);
    assert.deepEqual(facts({ status: "expired", pendingChange: { plan: "pro", interval: "monthly" } }), []);
  });

  it("adds the time when the period ends today", () => {
    assert.deepEqual(facts({ currentPeriodEnd: "2026-11-22T10:05:00Z" }), [
      cycle,
      "renewsOn=datetime:2026-11-22T10:05:00Z",
      stripe,
    ]);
    assert.deepEqual(facts({ currentPeriodEnd: "2026-11-23T10:05:00Z", cancelAtPeriodEnd: true }), [
      cycle,
      "accessUntil=date:2026-11-23",
      stripe,
    ]);
  });

  it("leaves out what is unknown or does not apply", () => {
    const store = { provider: "revenuecat", interval: null };
    assert.deepEqual(facts({ ...store, providerStore: "app_store" }), ["renewsOn=date:2027-11-22", "billedThrough=App Store"]);
    assert.deepEqual(facts({ ...store, providerStore: "play_store" }), ["renewsOn=date:2027-11-22", "billedThrough=Google Play"]);
    assert.deepEqual(facts({ ...store, providerStore: "test_store" }), ["renewsOn=date:2027-11-22"]);
    assert.deepEqual(facts({ lifetime: true }), [cycle, stripe]);
    assert.deepEqual(facts({ lifetime: true, cancelAtPeriodEnd: true }), [cycle, stripe]);
    assert.deepEqual(facts({ status: "grace" }), [cycle, stripe]);
  });

  it("lists nothing without an active paid subscription", () => {
    const inactive: Partial<BillingSubscriptionSummary>[] = [
      { status: "expired" },
      { status: "canceled", cancelAtPeriodEnd: true },
      { plan: "free" },
    ];
    for (const values of inactive) assert.deepEqual(facts(values), [], JSON.stringify(values));
    assert.deepEqual(subscriptionFacts(null, t, formatters, now), []);
  });
});
