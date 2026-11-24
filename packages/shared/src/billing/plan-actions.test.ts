import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  billingPurchaseChannel,
  canChangePlan,
  resolveManageAction,
  resolvePlanAction,
  subscriptionNoticeKey,
  type PlanAction,
  type PlanActionContext,
} from "./plan-actions.ts";
import type {
  BillingInterval,
  BillingPlan,
  BillingSubscriptionSummary,
  PaidBillingPlan,
} from "./usage.ts";

function subscription(
  values: Partial<BillingSubscriptionSummary> = {},
): BillingSubscriptionSummary {
  return {
    provider: "stripe",
    plan: "pro",
    status: "active",
    cancelAtPeriodEnd: false,
    currentPeriodEnd: "2026-12-16T00:00:00Z",
    interval: "monthly",
    lifetime: false,
    providerProductId: "liaoran_pro_monthly",
    providerStore: null,
    pendingChange: null,
    ...values,
  };
}

function context(
  values: Partial<Omit<PlanActionContext, "usage">> & {
    plan?: BillingPlan;
    subscription?: BillingSubscriptionSummary | null;
    checkoutAvailable?: boolean;
    portalAvailable?: boolean;
  } = {},
): PlanActionContext {
  const current = values.subscription ?? null;
  return {
    platform: values.platform ?? "web",
    organization: values.organization ?? false,
    canManage: values.canManage ?? true,
    storeAvailable: values.storeAvailable ?? true,
    usage: {
      entitlement: {
        userId: "user",
        plan: values.plan ?? current?.plan ?? "free",
        currentPeriodStart: "2026-11-01T00:00:00Z",
        currentPeriodEnd: "2026-12-01T00:00:00Z",
        quotaOverride: null,
      },
      billing: {
        checkoutAvailable: values.checkoutAvailable ?? true,
        portalAvailable: values.portalAvailable ?? true,
        subscription: current,
      },
    },
  };
}

function describeAction(result: PlanAction | null): string {
  if (!result) return "-";
  return [
    result.kind,
    result.labelKey.replace("billing.", ""),
    result.primary ? "primary" : "secondary",
    result.disabled ? "disabled" : "enabled",
    result.noticeKey?.replace("billing.", "") ?? "-",
  ].join(" ");
}

type Input = Parameters<typeof context>[0];

function action(
  input: Input,
  plan: PaidBillingPlan,
  interval: BillingInterval = "monthly",
): string {
  return describeAction(resolvePlanAction(context(input), plan, interval));
}

const manage = (input: Input) =>
  describeAction(resolveManageAction(context(input)));
const notice = (input: Input) => subscriptionNoticeKey(context(input));
const changeable = (input: Input) => canChangePlan(context(input));

const current = "current currentPlan secondary disabled -";
const locked = "none upgradePlan secondary disabled -";
const canceling = subscription({ cancelAtPeriodEnd: true });
const changing = subscription({
  plan: "max",
  pendingChange: { plan: "pro", interval: "monthly" },
});
const appStore = subscription({
  provider: "revenuecat",
  providerStore: "app_store",
  interval: null,
});
const playStore = subscription({
  provider: "revenuecat",
  providerStore: "play_store",
  interval: null,
});

describe("billing purchase channel", () => {
  it("uses Stripe on web and Android teams, the store for personal native plans", () => {
    const channel = (platform: PlanActionContext["platform"], organization: boolean, canManage = true) =>
      billingPurchaseChannel({ platform, organization, canManage });
    assert.equal(channel("web", false), "stripe");
    assert.equal(channel("web", true), "stripe");
    assert.equal(channel("android", true), "stripe");
    assert.equal(channel("android", false), "store");
    assert.equal(channel("ios", false), "store");
    assert.equal(channel("ios", true), null);
    assert.equal(channel("web", true, false), null);
    assert.equal(channel("android", false, false), null);
  });
});

describe("plan actions", () => {
  it("starts Stripe Checkout for subscribers without a paid plan", () => {
    assert.equal(action({}, "pro"), "checkout upgradePlan primary enabled -");
    assert.equal(action({ checkoutAvailable: false }, "max"), "checkout upgradePlan primary disabled checkoutUnavailable");
    assert.equal(action({ plan: "max" }, "pro"), "checkout downgradePlan secondary enabled -");
    assert.equal(action({ plan: "max" }, "max"), "checkout upgradePlan secondary enabled -");
    for (const status of ["expired", "canceled", "refunded"]) {
      assert.equal(
        action({ plan: "free", subscription: subscription({ status }) }, "pro"),
        "checkout upgradePlan primary enabled -",
      );
    }
  });

  it("marks the subscribed plan as current and offers its other billing cycle", () => {
    const monthly = subscription();
    const yearly = subscription({ interval: "yearly" });
    assert.equal(action({ subscription: monthly }, "pro", "monthly"), current);
    assert.equal(action({ subscription: yearly }, "pro", "yearly"), current);
    assert.equal(action({ subscription: monthly }, "pro", "yearly"), "portalUpdate switchToYearly secondary enabled -");
    assert.equal(action({ subscription: yearly }, "pro", "monthly"), "portalUpdate switchToMonthly secondary enabled -");
    assert.equal(
      action({ subscription: monthly, portalAvailable: false }, "pro", "yearly"),
      "portalUpdate switchToYearly secondary disabled checkoutUnavailable",
    );
    assert.equal(action({ subscription: subscription({ interval: null }) }, "pro", "yearly"), current);
    assert.equal(action({ platform: "ios", subscription: appStore }, "pro", "yearly"), current);
    assert.equal(
      action({ platform: "ios", subscription: { ...appStore, interval: "monthly" } }, "pro", "yearly"),
      "purchase switchToYearly secondary enabled -",
    );
  });

  it("sends Stripe subscribers to the portal page for the plan they chose", () => {
    const active = subscription();
    assert.equal(action({ subscription: active }, "max"), "portalUpdate upgradePlan primary enabled -");
    assert.equal(action({ subscription: active }, "max", "yearly"), "portalUpdate upgradePlan primary enabled -");
    assert.equal(
      action({ subscription: subscription({ plan: "max" }) }, "pro"),
      "portalUpdate downgradePlan secondary enabled -",
    );
    assert.equal(
      action({ subscription: active, portalAvailable: false }, "max"),
      "portalUpdate upgradePlan primary disabled checkoutUnavailable",
    );
    assert.equal(
      action({ platform: "android", organization: true, subscription: active }, "max"),
      "portalUpdate upgradePlan primary enabled -",
    );
  });

  it("purchases through the store on personal native spaces", () => {
    for (const platform of ["ios", "android"] as const) {
      assert.equal(action({ platform }, "pro"), "purchase upgradePlan primary enabled -");
      assert.equal(action({ platform, storeAvailable: false }, "pro"), "purchase upgradePlan primary disabled checkoutUnavailable");
    }
    assert.equal(action({ platform: "ios", subscription: appStore }, "pro"), current);
    assert.equal(action({ platform: "ios", subscription: appStore }, "max"), "purchase upgradePlan primary enabled -");
    assert.equal(
      action({ platform: "ios", subscription: { ...appStore, cancelAtPeriodEnd: true } }, "max"),
      "purchase upgradePlan primary enabled -",
    );
    assert.equal(
      action({ platform: "ios", subscription: subscription({ provider: "revenuecat", providerStore: "test_store", plan: "max" }) }, "pro"),
      "purchase downgradePlan secondary enabled -",
    );
  });

  it("requires the current Play product before changing an Android subscription", () => {
    const play = { ...playStore, providerProductId: null };
    assert.equal(
      action({ platform: "android", subscription: play }, "max"),
      "none upgradePlan primary enabled nativeSubscription.productChangeUnavailable",
    );
    assert.equal(action({ platform: "android", subscription: play }, "pro"), current);
    assert.equal(
      action({ platform: "android", subscription: { ...play, interval: "monthly" } }, "pro", "yearly"),
      "none switchToYearly secondary enabled nativeSubscription.productChangeUnavailable",
    );
    assert.equal(
      action({ platform: "android", subscription: { ...play, providerProductId: "liaoran_pro:monthly-auto" } }, "max"),
      "purchase upgradePlan primary enabled -",
    );
    assert.equal(
      action({ platform: "ios", subscription: { ...appStore, providerProductId: null } }, "max"),
      "purchase upgradePlan primary enabled -",
    );
  });

  it("bills a Play plan change by its direction and knows which store changes wait for the renewal", () => {
    const change = (
      platform: "ios" | "android",
      from: Partial<BillingSubscriptionSummary>,
      plan: PaidBillingPlan,
      interval: BillingInterval,
      entitled?: BillingPlan,
    ) => {
      const store = platform === "ios" ? appStore : playStore;
      const { kind, replacementMode, atRenewal } = resolvePlanAction(
        context({ platform, plan: entitled, subscription: { ...store, ...from } }),
        plan,
        interval,
      );
      return `${kind} ${replacementMode ?? "-"} ${atRenewal ? "renewal" : "now"}`;
    };
    const proMonthly = { plan: "pro", interval: "monthly" } as const;
    const proYearly = { plan: "pro", interval: "yearly" } as const;
    const maxMonthly = { plan: "max", interval: "monthly" } as const;

    assert.equal(change("android", proMonthly, "max", "monthly"), "purchase CHARGE_FULL_PRICE now");
    assert.equal(change("android", proYearly, "max", "monthly"), "purchase CHARGE_FULL_PRICE now");
    assert.equal(change("android", proMonthly, "pro", "yearly"), "purchase CHARGE_FULL_PRICE now");
    assert.equal(change("android", proYearly, "pro", "monthly"), "purchase WITHOUT_PRORATION now");
    assert.equal(change("android", maxMonthly, "pro", "monthly"), "purchase DEFERRED renewal");
    assert.equal(change("android", maxMonthly, "pro", "yearly"), "purchase DEFERRED renewal");
    assert.equal(change("android", { plan: "max", interval: null }, "pro", "monthly"), "purchase DEFERRED renewal");
    assert.equal(change("android", proMonthly, "max", "monthly", "max"), "purchase CHARGE_FULL_PRICE now");

    assert.equal(change("ios", proMonthly, "max", "yearly"), "purchase - now");
    assert.equal(change("ios", maxMonthly, "pro", "monthly"), "purchase - renewal");
    assert.equal(change("ios", proMonthly, "pro", "yearly"), "purchase - renewal");

    for (const platform of ["ios", "android"] as const) {
      const first = resolvePlanAction(context({ platform }), "pro", "monthly");
      assert.equal(first.replacementMode, undefined);
      assert.equal(first.atRenewal, undefined);
    }
  });

  it("locks plan changes where the space cannot purchase or the subscription is managed elsewhere", () => {
    assert.equal(action({ platform: "ios", organization: true }, "pro"), locked);
    assert.equal(action({ organization: true, canManage: false }, "max"), locked);
    const team = { platform: "android", organization: true, canManage: false, subscription: subscription({ plan: "max" }) } as const;
    assert.equal(action(team, "pro"), "none downgradePlan secondary disabled -");
    assert.equal(action(team, "max"), current);
    assert.equal(action({ subscription: canceling }, "max"), locked);
    assert.equal(action({ subscription: changing }, "pro"), "none downgradePlan secondary disabled -");
    assert.equal(action({ subscription: appStore }, "max"), locked);
    assert.equal(action({ subscription: appStore }, "pro"), current);
    assert.equal(action({ platform: "ios", subscription: subscription() }, "max"), locked);
    assert.equal(action({ platform: "ios", subscription: playStore }, "max"), locked);
  });
});

describe("subscription management", () => {
  it("says where a subscription from another provider is managed", () => {
    const stripe = subscription();
    assert.equal(notice({ subscription: appStore }), "billing.mobileSubscriptionWebNotice");
    assert.equal(notice({ platform: "ios", subscription: stripe }), "billing.stripeSubscriptionMobileNotice");
    assert.equal(notice({ platform: "android", subscription: stripe }), "billing.stripeSubscriptionMobileNotice");
    assert.equal(notice({ platform: "ios", subscription: playStore }), "billing.nativeSubscription.originalStoreNotice");
    assert.equal(notice({ platform: "android", subscription: appStore }), "billing.nativeSubscription.originalStoreNotice");
    for (const elsewhere of [
      { subscription: appStore },
      { platform: "ios", subscription: stripe },
      { platform: "ios", subscription: playStore },
    ] as const) {
      assert.equal(manage(elsewhere), "-");
      assert.equal(changeable(elsewhere), false);
    }
  });

  it("reports nothing to explain for a subscription managed here or no subscription", () => {
    assert.equal(notice({}), null);
    assert.equal(notice({ subscription: subscription() }), null);
    assert.equal(notice({ platform: "android", organization: true, subscription: subscription() }), null);
    assert.equal(notice({ platform: "ios", subscription: appStore }), null);
    assert.equal(notice({ platform: "ios", subscription: subscription({ provider: "revenuecat", providerStore: "test_store" }) }), null);
    assert.equal(notice({ subscription: { ...appStore, status: "expired" } }), null);
    assert.equal(notice({ organization: true, canManage: false, subscription: appStore }), null);
  });

  it("offers cancel or resume in the Stripe portal and the store's own subscription screen", () => {
    assert.equal(manage({ subscription: subscription() }), "portalCancel cancelSubscription secondary enabled -");
    assert.equal(manage({ subscription: canceling }), "portal resumeSubscription primary enabled -");
    assert.equal(manage({ subscription: changing }), "keepPlan keepPlan primary enabled -");
    assert.equal(
      manage({ subscription: { ...changing, pendingChange: { plan: null, interval: null } } }),
      "keepPlan keepPlan primary enabled -",
    );
    assert.equal(
      manage({ subscription: changing, portalAvailable: false }),
      "keepPlan keepPlan primary disabled checkoutUnavailable",
    );
    assert.equal(
      manage({ subscription: { ...changing, cancelAtPeriodEnd: true } }),
      "portal resumeSubscription primary enabled -",
    );
    assert.equal(
      manage({ platform: "android", organization: true, subscription: changing }),
      "keepPlan keepPlan primary enabled -",
    );
    assert.equal(
      manage({ subscription: subscription(), portalAvailable: false }),
      "portalCancel cancelSubscription secondary disabled checkoutUnavailable",
    );
    assert.equal(
      manage({ platform: "android", organization: true, subscription: canceling }),
      "portal resumeSubscription primary enabled -",
    );
    assert.equal(
      manage({ platform: "ios", subscription: appStore }),
      "customerCenter nativeSubscription.customerCenter secondary enabled -",
    );
    assert.equal(
      manage({ platform: "ios", subscription: { ...appStore, cancelAtPeriodEnd: true } }),
      "customerCenter resumeSubscription primary enabled -",
    );
    assert.equal(
      manage({ platform: "android", subscription: playStore, storeAvailable: false }),
      "customerCenter nativeSubscription.customerCenter secondary disabled checkoutUnavailable",
    );
    assert.equal(manage({}), "-");
    assert.equal(manage({ plan: "free", subscription: subscription({ status: "expired" }) }), "-");
    assert.equal(manage({ organization: true, canManage: false, subscription: subscription() }), "-");
  });

  it("allows plan changes unless a Stripe cancellation or plan change is scheduled", () => {
    assert.equal(changeable({}), true);
    assert.equal(changeable({ platform: "ios" }), true);
    assert.equal(changeable({ subscription: subscription() }), true);
    assert.equal(changeable({ subscription: canceling }), false);
    assert.equal(changeable({ subscription: changing }), false);
    assert.equal(changeable({ subscription: { ...changing, pendingChange: { plan: null, interval: null } } }), false);
    assert.equal(
      changeable({ platform: "ios", subscription: { ...appStore, pendingChange: changing.pendingChange } }),
      true,
    );
    assert.equal(changeable({ platform: "ios", subscription: { ...appStore, cancelAtPeriodEnd: true } }), true);
    assert.equal(changeable({ platform: "ios", organization: true }), false);
    assert.equal(changeable({ organization: true, canManage: false }), false);
  });
});
