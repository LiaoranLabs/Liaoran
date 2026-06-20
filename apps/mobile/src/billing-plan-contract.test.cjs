const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");

const billingSource = readFileSync(
  join(__dirname, "../app/settings/billing/index.tsx"),
  "utf8",
);
const billingUsageSource = readFileSync(
  join(__dirname, "../app/settings/billing/usage.tsx"),
  "utf8",
);
const planSummaryCardSource = billingSource.slice(
  billingSource.indexOf("function PlanSummaryCard("),
  billingSource.indexOf("function PlanCatalog("),
);

test("mobile billing reuses landing plan feature copy", () => {
  for (const key of [
    "landing.plans.free.uploadSize",
    "landing.plans.free.tasksCount",
    "landing.plans.pro.mcpAccess",
    "landing.plans.pro.customAgent",
    "landing.plans.max.sandbox",
  ]) {
    assert.match(billingSource, new RegExp(key.replaceAll(".", "\\.")));
  }
  for (const key of [
    "landing.plans.free.skills",
    "landing.plans.free.mcpAccess",
    "landing.plans.free.customAgent",
    "landing.plans.free.sandbox",
    "landing.plans.pro.sandbox",
  ]) {
    assert.doesNotMatch(billingSource, new RegExp(key.replaceAll(".", "\\.")));
  }
});

test("mobile billing sends plan and interval through checkout paths", () => {
  assert.match(billingSource, /type BillingCheckoutRequest/);
  assert.match(billingSource, /api\.post\("\/billing\/checkout", input\)/);
  assert.match(billingSource, /onSelectPlan=\{\(plan\) =>/);
  assert.match(billingSource, /redirectToCheckout\(plan, billingInterval\)/);
  assert.match(billingSource, /revenueCatPackageForPlan\(plan, billingInterval\)/);
  assert.match(billingSource, /actionLabelFor\(currentPlan, plan\.id\)/);
  assert.match(billingSource, /candidate\.identifier\.endsWith\(`_\$\{interval\}`\)/);
});

test("paid plan changes use subscription management instead of direct downgrade checkout", () => {
  assert.match(billingSource, /api\.post\("\/billing\/portal"\)/);
  assert.doesNotMatch(billingSource, /\/billing\/subscription/);
  assert.match(billingSource, /presentRevenueCatCustomerCenter/);
  assert.match(billingSource, /onManagePlan=/);
  assert.match(billingSource, /Alert\.alert\(t\("billing\.nativeSubscription\.unavailable"\)\)/);
  assert.match(billingSource, /supportsNativeSubscription\s*\?\s*\(\) => void openNativeCustomerCenter\(\)/);
  assert.match(billingSource, /currentPlan === "free" && plan\.id !== "free"/);
  assert.match(billingSource, /canManageCurrentPaidPlan/);
  assert.doesNotMatch(billingSource, /canCancelPaidPlan/);
  assert.match(billingSource, /canSwitchPaidPlan/);
  assert.match(billingSource, /cancellationPending/);
  assert.doesNotMatch(billingSource, /canShowCancellationScheduled/);
  assert.match(billingSource, /usage\.entitlement\.plan !== "free"[\s\S]*openNativeCustomerCenter/);
  assert.match(billingSource, /manageCurrentPaidPlan/);
  assert.match(billingSource, /function PlanSummaryCard\(/);
  assert.match(billingSource, /<PlanCatalog[\s\S]*onManagePlan=\{manageCurrentPaidPlan\}/);
  assert.doesNotMatch(planSummaryCardSource, /onManagePlan/);
  assert.doesNotMatch(planSummaryCardSource, /billing\.cancelSubscription/);
  assert.match(billingSource, /billing\.cancelSubscription/);
  assert.match(billingSource, /billing\.resumeSubscription/);
  assert.match(billingSource, /billing\.cancellationScheduled/);
  assert.match(billingSource, /billing\.upgradePlan/);
  assert.match(billingSource, /billing\.downgradePlan/);
  assert.match(billingSource, /billing\.nativeSubscription\.customerCenter/);
  assert.match(billingSource, /stripeManagedOnNative/);
  assert.match(billingSource, /usage\.billing\.subscription\?\.provider === "stripe"/);
  assert.match(billingSource, /showStripeManagedOnWebNotice/);
  assert.match(billingSource, /billing\.stripeSubscriptionMobileNotice/);
  assert.match(billingSource, /billing\.manageInWeb/);
  assert.match(billingSource, /currentRevenueCatProductId/);
  assert.match(billingSource, /purchaseNativePlan\(plan\)/);
  assert.match(billingSource, /billing\.nativeSubscription\.productChangeUnavailable/);
});

test("mobile billing keeps upgrade actions inside plan cards", () => {
  assert.doesNotMatch(billingSource, /function BillingActionsCard/);
  assert.doesNotMatch(billingSource, /function StripeBillingActions/);
  assert.doesNotMatch(billingSource, /function NativeBillingActions/);
  assert.doesNotMatch(billingSource, /function NextPlanCard/);
  assert.doesNotMatch(billingSource, /NEXT_PLAN/);
  assert.doesNotMatch(billingSource, /billing\.upgradeToPlan/);
  assert.doesNotMatch(billingSource, /billing\.upgrade\.title/);
  assert.doesNotMatch(billingSource, /billing\.upgrade\.description/);
});

test("mobile billing shows yearly toggle as a checkbox and keeps billing copy in the price line", () => {
  assert.match(billingSource, /accessibilityRole="checkbox"/);
  assert.match(billingSource, /accessibilityState=\{\{ checked: showYearly \}\}/);
  assert.doesNotMatch(
    billingSource,
    /<View className="gap-3">\s*<BillingIntervalToggle/,
  );
  assert.match(
    billingSource,
    /<View className="mt-3 flex-row items-center justify-between gap-3">[\s\S]*<BillingIntervalToggle/,
  );
  assert.match(billingSource, /className="min-w-0 flex-1 text-foreground text-2xl font-semibold"/);
  assert.match(billingSource, /t\("landing\.plans\.perMonthSuffix"\)\}\{" "\}/);
  assert.match(billingSource, /t\(billingKey\)/);
});

test("mobile plan catalog cards are collapsible with the current plan collapsed by default", () => {
  assert.match(billingSource, /Partial<Record<BillingPlan, boolean>>/);
  assert.match(billingSource, /\{ \.\.\.previous, \[currentPlan\]: true \}/);
  assert.match(billingSource, /collapsed=\{collapsedPlans\[plan\.id\] === true\}/);
  assert.match(
    billingSource,
    /<View className="flex-row items-center justify-between gap-3">[\s\S]*t\(plan\.nameKey\)[\s\S]*accessibilityState=\{\{ expanded: !collapsed \}\}/,
  );
  assert.match(billingSource, /accessibilityState=\{\{ expanded: !collapsed \}\}/);
  assert.match(billingSource, /!\(previous\[plan\.id\] === true\)/);
  assert.match(billingSource, /\{!collapsed \? \(/);
});

test("mobile and RNW split plan management from AI usage", () => {
  assert.match(billingSource, /router\.push\("\/settings\/billing\/usage"\)/);
  assert.doesNotMatch(billingSource, /function UsageCard/);
  assert.doesNotMatch(billingSource, /function AiUsageDetailCard/);
  assert.match(billingUsageSource, /billing\.usagePageTitle/);
  assert.match(billingUsageSource, /function UsageCard/);
  assert.match(billingUsageSource, /function AiUsageDetailCard/);
  assert.match(billingUsageSource, /formatQuotaBytes/);
});
