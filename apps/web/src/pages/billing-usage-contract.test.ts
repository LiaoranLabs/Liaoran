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
      'redirectToCheckout({ plan: "pro", interval })',
    );
    expect(billingPageSource).toContain(
      'redirectToCheckout({ plan: "max", interval })',
    );
    expect(billingPageSource).toContain('interval: "yearly"');
    expect(usagePageSource).not.toContain("redirectToCheckout");
  });

  it("renders unlimited quota sentinels as plan copy instead of bytes", () => {
    expect(usagePageSource).toContain("isUnlimitedBillingQuota");
    expect(usagePageSource).toContain("formatQuotaBytes");
    expect(usagePageSource).toContain('t("billing.unlimited")');
  });

});
