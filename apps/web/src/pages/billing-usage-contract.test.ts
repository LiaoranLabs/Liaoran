import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const hookSource = readFileSync(
  new URL("../hooks/use-billing-usage.ts", import.meta.url),
  "utf8",
);
const billingPageSource = readFileSync(
  new URL("./billing.tsx", import.meta.url),
  "utf8",
);
const usagePageSource = readFileSync(
  new URL("./billing-usage.tsx", import.meta.url),
  "utf8",
);
describe("billing checkout interval contract", () => {
  it("posts both plan and interval to Stripe checkout", () => {
    expect(hookSource).toContain("BillingCheckoutRequest");
    expect(hookSource).toContain("{ plan, interval }");
  });

  it("keeps checkout actions on the billing page and out of usage", () => {
    expect(billingPageSource).toContain(
      'if (usage.entitlement.plan === "free")',
    );
    expect(billingPageSource).toContain(
      "void redirectToCheckout({ plan, interval })",
    );
    expect(billingPageSource).toContain('interval: "yearly"');
    expect(usagePageSource).not.toContain("redirectToCheckout");
  });

  it("routes paid plan changes through hosted subscription management", () => {
    expect(hookSource).not.toContain('"/billing/subscription"');
    expect(billingPageSource).not.toContain("useChangeBillingPlan");
    expect(billingPageSource).not.toContain("changePlan({ plan, interval })");
    expect(billingPageSource).toContain("useOpenBillingPortal");
    expect(billingPageSource).toContain("redirectToPortal");
    expect(billingPageSource).toContain("canSwitchPlanOnWeb");
    expect(billingPageSource).toContain("actionLabelFor");
    expect(billingPageSource).toContain('"billing.downgradePlan"');
    expect(billingPageSource).toContain('"billing.upgradePlan"');
    expect(billingPageSource).toContain('"billing.cancelSubscription"');
    expect(billingPageSource).toContain('"billing.resumeSubscription"');
    expect(billingPageSource).toContain('"billing.cancellationScheduled"');
    expect(billingPageSource).toContain("cancellationPending");
    expect(billingPageSource).toContain("const currentPlanActions");
    expect(billingPageSource).toContain("action={currentPlanActions}");
    expect(billingPageSource).toContain("hidden: true");
    expect(billingPageSource).not.toContain(
      'usage.billing.subscription?.provider !== "stripe"',
    );
  });

  it("does not send mobile subscriptions to the Stripe switch endpoint", () => {
    expect(billingPageSource).toContain(
      'usage.billing.subscription?.provider === "stripe"',
    );
    expect(billingPageSource).toContain('"billing.manageInMobileApp"');
    expect(billingPageSource).toContain("billing.mobileSubscriptionWebNotice");
  });

  it("renders unlimited quota sentinels as plan copy instead of bytes", () => {
    expect(usagePageSource).toContain("isUnlimitedBillingQuota");
    expect(usagePageSource).toContain("formatQuotaBytes");
    expect(usagePageSource).toContain('t("billing.unlimited")');
  });

});
