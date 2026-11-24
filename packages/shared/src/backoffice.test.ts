import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  BackofficeEntitlementSourceSchema,
  BackofficeSetPlanRequestSchema,
  BackofficeUserSummarySchema,
  BackofficeUserListQuerySchema,
  BackofficeUserSortBySchema,
  BackofficeScheduleActionRequestSchema,
  BackofficeScheduleActionResponseSchema,
  BackofficeSchedulesQuerySchema,
  BackofficeSchedulesResponseSchema,
  sumSubscriptionPayments,
} from "./backoffice.ts";

describe("backoffice read-only contract", () => {
  it("represents organizations without a login email", () => {
    const organization = BackofficeUserSummarySchema.parse({
      id: "organization-1",
      kind: "organization",
      ownerUserId: "person-1",
      email: null,
      name: "Team",
      image: null,
      createdAt: "2026-06-01T00:00:00.000Z",
      updatedAt: "2026-06-02T00:00:00.000Z",
    });
    assert.equal(organization.kind, "organization");
    assert.equal(organization.email, null);
    assert.equal(organization.ownerUserId, "person-1");
  });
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
  it("totals subscription payments per environment and currency, without refunds", () => {
    const payment = (values: object) => ({
      provider: "revenuecat",
      transactionId: "1",
      productId: "pro_monthly",
      periodStart: "2026-10-01T00:00:00.000Z",
      periodEnd: "2026-11-01T00:00:00.000Z",
      amount: 10,
      currency: "USD",
      environment: "production",
      store: "app_store",
      refundedAt: null,
      ...values,
    });
    assert.deepEqual(
      sumSubscriptionPayments([
        payment({}),
        payment({ amount: 20, provider: "stripe", environment: "live" }),
        payment({ amount: 5 }),
        payment({ amount: 7, refundedAt: "2026-10-02T00:00:00.000Z" }),
        payment({ amount: null, currency: null }),
        payment({ amount: 12, currency: "EUR", environment: "sandbox" }),
        payment({ amount: 0, currency: "EUR", environment: "sandbox" }),
      ]),
      [
        { environment: "production", currency: "USD", amount: 15, count: 2 },
        { environment: "live", currency: "USD", amount: 20, count: 1 },
        { environment: "sandbox", currency: "EUR", amount: 12, count: 2 },
      ],
    );
    assert.deepEqual(sumSubscriptionPayments([]), []);
  });
});

describe("backoffice scheduling contract", () => {
  it("allows only explicit scheduler operations", () => {
    for (const action of ["wake", "reconcile"]) {
      assert.deepEqual(
        BackofficeScheduleActionRequestSchema.parse({ action }),
        {
          action,
        },
      );
    }
    for (const body of [
      {},
      { action: "deleteAlarm" },
      { action: "gcDestroy" },
      { action: "wake", callback: "gcDestroy" },
      { action: "wake", now: "2099-01-01T00:00:00.000Z" },
      { action: "reconcile", userId: "another-user" },
    ]) {
      assert.equal(
        BackofficeScheduleActionRequestSchema.safeParse(body).success,
        false,
      );
    }
    assert.deepEqual(
      BackofficeScheduleActionResponseSchema.parse({ accepted: true }),
      {
        accepted: true,
      },
    );
    assert.equal(
      BackofficeScheduleActionResponseSchema.safeParse({ accepted: false })
        .success,
      false,
    );
  });

  it("bounds agent inspection and rejects unsupported filters", () => {
    assert.deepEqual(BackofficeSchedulesQuerySchema.parse({}), {
      scope: "active",
      limit: 10,
    });
    assert.deepEqual(
      BackofficeSchedulesQuerySchema.parse({
        scope: "all",
        limit: "20",
        cursor: "page",
      }),
      {
        scope: "all",
        limit: 20,
        cursor: "page",
      },
    );
    for (const query of [
      { limit: 0 },
      { limit: 21 },
      { limit: 1.5 },
      { limit: "NaN" },
      { scope: "unknown" },
      { cursor: "x".repeat(1001) },
      { userId: "another-user" },
    ]) {
      assert.equal(
        BackofficeSchedulesQuerySchema.safeParse(query).success,
        false,
      );
    }
  });

  it("represents partial diagnostics without pretending failed schedulers are empty", () => {
    const response = {
      observedAt: "2026-09-08T00:00:00.000Z",
      user: { alarmAt: null, events: [], error: "Scheduler unavailable" },
      agentRuns: {
        items: [
          {
            id: "run",
            kind: "task",
            status: "running",
            alarmAt: null,
            events: [],
            error: "Run unavailable",
          },
        ],
        nextCursor: null,
        error: null,
      },
    };
    assert.deepEqual(
      BackofficeSchedulesResponseSchema.parse(response),
      response,
    );
  });

  it("keeps planned events separate from actual alarms and preserves unknown SDK callbacks", () => {
    const observedAt = "2026-09-08T00:00:00.000Z";
    const plannedAt = "2026-09-08T01:00:00.000Z";
    const response = {
      observedAt,
      user: {
        alarmAt: observedAt,
        error: null,
        events: [
          ["task_reminder", "task"],
          ["dispatch_retry", "task"],
          ["push_receipt", "delivery"],
          ["reminder_integrity", "maintenance"],
        ].map(([kind, category]) => ({
          id: kind,
          kind,
          category,
          scheduledAt: plannedAt,
          targetId: null,
          title: null,
          callback: null,
          intervalSeconds: null,
        })),
      },
      agentRuns: {
        items: [
          {
            id: "run",
            kind: "task",
            status: "running",
            alarmAt: plannedAt,
            error: null,
            events: [
              {
                id: "schedule",
                category: "runtime",
                kind: "agent_schedule",
                scheduledAt: null,
                targetId: "run",
                title: null,
                callback: "_newSdkRecoveryCallback",
                intervalSeconds: null,
              },
            ],
          },
        ],
        nextCursor: "next",
        error: null,
      },
    };
    assert.deepEqual(
      BackofficeSchedulesResponseSchema.parse(response),
      response,
    );
    assert.equal(
      BackofficeSchedulesResponseSchema.safeParse({
        ...response,
        observedAt: "invalid",
      }).success,
      false,
    );
  });
});
