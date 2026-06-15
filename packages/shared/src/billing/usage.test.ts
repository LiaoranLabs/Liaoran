import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { BillingCheckoutRequestSchema } from "./usage.ts";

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
