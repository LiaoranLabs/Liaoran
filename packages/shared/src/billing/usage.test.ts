import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  BILLING_UNLIMITED_QUOTA,
  BillingCheckoutRequestSchema,
  isUnlimitedBillingQuota,
} from "./usage.ts";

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
