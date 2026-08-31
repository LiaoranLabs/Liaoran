import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  BackofficeEntitlementSourceSchema,
  BackofficeSetPlanRequestSchema,
  BackofficeUserSummarySchema,
  BackofficeUserListQuerySchema,
  BackofficeUserSortBySchema,
} from "./backoffice.ts";

describe("backoffice read-only contract", () => {
  it("does not expose edit-only filters or override sources", () => {
    assert.equal(
      BackofficeEntitlementSourceSchema.safeParse(
        ["backoffice", "override"].join("_"),
      ).success,
      false,
    );
    assert.equal(
      BackofficeUserListQuerySchema.safeParse({ status: "disabled" }).success,
      false,
    );
    assert.equal(
      BackofficeUserListQuerySchema.safeParse({ override: "has_override" })
        .success,
      false,
    );
  });

  it("validates manual plan override requests", () => {
    assert.deepEqual(BackofficeSetPlanRequestSchema.parse({ plan: "max" }), {
      plan: "max",
    });
    assert.equal(
      BackofficeSetPlanRequestSchema.safeParse({ plan: "team" }).success,
      false,
    );
    assert.equal(
      BackofficeSetPlanRequestSchema.safeParse({
        plan: "pro",
        quotaOverride: {},
      }).success,
      false,
    );
  });

  it("supports created and updated time list ordering", () => {
    assert.equal(
      BackofficeUserSortBySchema.safeParse("createdAt").success,
      true,
    );
    assert.equal(
      BackofficeUserSortBySchema.safeParse("updatedAt").success,
      true,
    );
    assert.equal(
      BackofficeUserSortBySchema.safeParse("lastLoginAt").success,
      false,
    );
    assert.equal(BackofficeUserSortBySchema.safeParse("email").success, false);
  });

  it("treats the legacy all sort value as the default order", () => {
    const result = BackofficeUserListQuerySchema.safeParse({
      limit: 50,
      sortBy: "all",
    });

    assert.equal(result.success, true);
    if (result.success) {
      assert.equal(result.data.sortBy, undefined);
    }
  });

  it("does not expose a derived last login field", () => {
    assert.equal(
      BackofficeUserSummarySchema.safeParse({
        id: "user-1",
        email: "user@test.local",
        name: "User",
        image: null,
        createdAt: "2026-06-01T00:00:00.000Z",
        updatedAt: "2026-06-02T00:00:00.000Z",
      }).success,
      true,
    );
    assert.equal(
      BackofficeUserSummarySchema.safeParse({
        id: "user-2",
        email: "legacy@test.local",
        name: "Legacy",
        image: null,
        createdAt: "2026-06-01T00:00:00.000Z",
        updatedAt: "2026-06-02T00:00:00.000Z",
        lastLoginAt: "2026-06-03T00:00:00.000Z",
      }).success,
      false,
    );
  });
});
