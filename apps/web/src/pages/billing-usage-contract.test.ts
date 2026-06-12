import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const hookSource = readFileSync(
  new URL("../hooks/use-billing-usage.ts", import.meta.url),
  "utf8",
);
const pageSource = readFileSync(
  new URL("./billing-usage.tsx", import.meta.url),
  "utf8",
);

describe("billing checkout interval contract", () => {
  it("posts both plan and interval to Stripe checkout", () => {
    expect(hookSource).toContain("BillingCheckoutRequest");
    expect(hookSource).toContain("{ plan, interval }");
  });

  it("renders monthly and yearly checkout actions for Pro and Max", () => {
    for (const key of [
      "billing.upgradeProMonthly",
      "billing.upgradeProYearly",
      "billing.upgradeMaxMonthly",
      "billing.upgradeMaxYearly",
    ]) {
      expect(pageSource).toContain(key);
    }
    expect(pageSource).toContain(
      'redirectToCheckout({ plan: "pro", interval: "yearly" })',
    );
    expect(pageSource).toContain(
      'redirectToCheckout({ plan: "max", interval: "yearly" })',
    );
  });
});
