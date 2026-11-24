import type { TranslationKey } from "../locales/schema.ts";
import { PLAN_RANK } from "./plan-catalog.ts";
import {
  activeBillingSubscription,
  type BillingInterval,
  type BillingPlan,
  type BillingUsageResponse,
  type PaidBillingPlan,
} from "./usage.ts";

export type BillingClientPlatform = "web" | "ios" | "android";

export type BillingPurchaseChannel = "stripe" | "store";

export type PlayReplacementMode =
  | "CHARGE_FULL_PRICE"
  | "DEFERRED"
  | "WITHOUT_PRORATION";

export type PlanActionKind =
  | "checkout"
  | "portal"
  | "portalUpdate"
  | "portalCancel"
  | "keepPlan"
  | "purchase"
  | "customerCenter"
  | "current"
  | "none";

export interface PlanAction {
  kind: PlanActionKind;
  labelKey: TranslationKey;
  primary: boolean;
  disabled: boolean;
  noticeKey?: TranslationKey;
  replacementMode?: PlayReplacementMode;
  atRenewal?: boolean;
}

export interface PlanActionContext {
  platform: BillingClientPlatform;
  organization: boolean;
  canManage: boolean;
  storeAvailable: boolean;
  usage: Pick<BillingUsageResponse, "entitlement" | "billing">;
}

type PlanActionLabel = Pick<PlanAction, "labelKey" | "primary">;

const STORE_PLATFORMS: Record<string, BillingClientPlatform> = {
  app_store: "ios",
  play_store: "android",
};

const SWITCH_INTERVAL_LABEL_KEYS: Record<BillingInterval, TranslationKey> = {
  monthly: "billing.switchToMonthly",
  yearly: "billing.switchToYearly",
};

export function billingPurchaseChannel(
  context: Pick<PlanActionContext, "platform" | "organization" | "canManage">,
): BillingPurchaseChannel | null {
  if (!context.canManage) return null;
  if (
    context.platform === "web" ||
    (context.platform === "android" && context.organization)
  ) {
    return "stripe";
  }
  return context.organization ? null : "store";
}

function available(
  kind: PlanActionKind,
  label: PlanActionLabel,
  configured: boolean,
): PlanAction {
  return configured
    ? { kind, ...label, disabled: false }
    : { kind, ...label, disabled: true, noticeKey: "billing.checkoutUnavailable" };
}

export function subscriptionNoticeKey(
  context: PlanActionContext,
): TranslationKey | null {
  const subscription = activeBillingSubscription(
    context.usage.billing.subscription,
  );
  const channel = billingPurchaseChannel(context);
  if (!subscription || !channel) return null;
  if (channel === "stripe") {
    return subscription.provider === "stripe"
      ? null
      : "billing.mobileSubscriptionWebNotice";
  }
  if (subscription.provider === "stripe") {
    return "billing.stripeSubscriptionMobileNotice";
  }
  const store = STORE_PLATFORMS[subscription.providerStore ?? ""];
  return store && store !== context.platform
    ? "billing.nativeSubscription.originalStoreNotice"
    : null;
}

export function canChangePlan(context: PlanActionContext): boolean {
  const subscription = activeBillingSubscription(
    context.usage.billing.subscription,
  );
  if (!billingPurchaseChannel(context) || subscriptionNoticeKey(context)) {
    return false;
  }
  return !(
    subscription?.provider === "stripe" &&
    (subscription.cancelAtPeriodEnd || subscription.pendingChange)
  );
}

export function resolveManageAction(
  context: PlanActionContext,
): PlanAction | null {
  const { billing } = context.usage;
  const subscription = activeBillingSubscription(billing.subscription);
  const channel = billingPurchaseChannel(context);
  if (!subscription || !channel || subscriptionNoticeKey(context)) return null;
  const resume: PlanActionLabel = {
    labelKey: "billing.resumeSubscription",
    primary: true,
  };
  if (channel === "stripe") {
    if (subscription.cancelAtPeriodEnd) {
      return available("portal", resume, billing.portalAvailable);
    }
    return subscription.pendingChange
      ? available(
          "keepPlan",
          { labelKey: "billing.keepPlan", primary: true },
          billing.portalAvailable,
        )
      : available(
          "portalCancel",
          { labelKey: "billing.cancelSubscription", primary: false },
          billing.portalAvailable,
        );
  }
  return available(
    "customerCenter",
    subscription.cancelAtPeriodEnd
      ? resume
      : { labelKey: "billing.nativeSubscription.customerCenter", primary: false },
    context.storeAvailable,
  );
}

function storePlanChange(
  platform: BillingClientPlatform,
  currentPlan: BillingPlan,
  plan: PaidBillingPlan,
  interval: BillingInterval,
): Pick<PlanAction, "replacementMode" | "atRenewal"> {
  const step = PLAN_RANK[plan] - PLAN_RANK[currentPlan];
  if (platform !== "android") return { atRenewal: step <= 0 };
  if (step < 0) return { replacementMode: "DEFERRED", atRenewal: true };
  return {
    replacementMode:
      step > 0 || interval === "yearly"
        ? "CHARGE_FULL_PRICE"
        : "WITHOUT_PRORATION",
    atRenewal: false,
  };
}

export function resolvePlanAction(
  context: PlanActionContext,
  plan: PaidBillingPlan,
  interval: BillingInterval,
): PlanAction {
  const { billing, entitlement } = context.usage;
  const subscription = activeBillingSubscription(billing.subscription);
  const samePlan = subscription?.plan === plan;
  if (
    samePlan &&
    (!subscription?.interval || subscription.interval === interval)
  ) {
    return {
      kind: "current",
      labelKey: "billing.currentPlan",
      primary: false,
      disabled: true,
    };
  }
  const rank = PLAN_RANK[plan] - PLAN_RANK[entitlement.plan];
  const change: PlanActionLabel = samePlan
    ? { labelKey: SWITCH_INTERVAL_LABEL_KEYS[interval], primary: false }
    : {
        labelKey: rank < 0 ? "billing.downgradePlan" : "billing.upgradePlan",
        primary: rank > 0,
      };

  if (!canChangePlan(context)) {
    return {
      kind: "none",
      labelKey: change.labelKey,
      primary: false,
      disabled: true,
    };
  }
  if (billingPurchaseChannel(context) === "stripe") {
    return subscription
      ? available("portalUpdate", change, billing.portalAvailable)
      : available("checkout", change, billing.checkoutAvailable);
  }
  if (
    context.platform === "android" &&
    subscription &&
    !subscription.providerProductId
  ) {
    return {
      kind: "none",
      ...change,
      disabled: false,
      noticeKey: "billing.nativeSubscription.productChangeUnavailable",
    };
  }
  return {
    ...available("purchase", change, context.storeAvailable),
    ...(subscription &&
      storePlanChange(context.platform, subscription.plan, plan, interval)),
  };
}
