import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createGlobalDb } from "../src/db";

import * as globalSchema from "../src/db/schema/global";
import * as schema from "../src/db/schema/tenant";
import { BillingLimitError } from "../src/lib/billing/errors";
import {
  assertCanCreateProject,
  assertCanCreateTask,
  assertPlanFeature,
  getPlanFeatures,
  resolvePlanFeaturesOrNull,
} from "../src/lib/billing/plan-features";

import { getTenantDb, runEntityWrite } from "../src/db";
import { provisionUser } from "../src/lib/provision";
import { setSubscriptionPlan } from "./billing-helpers";

const PERIOD_START = new Date("2026-06-01T00:00:00.000Z");
const PERIOD_END = new Date("2026-07-01T00:00:00.000Z");
const NOW = new Date("2026-06-15T00:00:00.000Z");

async function provisionBillingUser(plan: "free" | "pro" | "max") {
  const userId = crypto.randomUUID();
  const userData = env;
  await provisionUser(userData, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });

  const postgres = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
  await postgres
    .update(globalSchema.userEntitlements)
    .set({
      currentPeriodStart: PERIOD_START,
      currentPeriodEnd: PERIOD_END,
      overrideJson: null,
      updatedAt: NOW,
    })
    .where(eq(globalSchema.userEntitlements.userId, userId));
  await setSubscriptionPlan(userId, plan);

  return {
    userId,
    db: await getTenantDb(userId, userData),
  };
}

async function seedTasks(
  db: Awaited<ReturnType<typeof getTenantDb>>,
  count: number,
) {
  const rows = Array.from({ length: count }, (_, i) => ({
    id: crypto.randomUUID(),
    title: `Task ${i}`,
    status: "inbox",
    kind: "user",
  }));
  for (let i = 0; i < rows.length; i += 20) {
    await runEntityWrite(db, {
      entity: "tasks",
      statement: (tx) =>
        tx
          .insert(schema.tasks)
          .values(rows.slice(i, i + 20))
          .returning({ id: schema.tasks.id }),
    });
  }
}

async function seedProjects(
  db: Awaited<ReturnType<typeof getTenantDb>>,
  count: number,
) {
  for (let i = 0; i < count; i += 1) {
    await runEntityWrite(db, {
      entity: "projects",
      statement: (tx) =>
        tx
          .insert(schema.projects)
          .values({
            id: crypto.randomUUID(),
            name: `Project ${i}`,
            status: "active",
          })
          .returning({ id: schema.projects.id }),
    });
  }
}

describe("billing plan features", () => {
  it("matches the published plan feature matrix", () => {
    expect(getPlanFeatures(env, "free")).toMatchObject({
      maxTasks: 300,
      maxProjects: 5,
      skills: false,
      mcpAccess: false,
      customAgents: false,
      sandbox: false,
    });
    expect(getPlanFeatures(env, "pro")).toMatchObject({
      maxTasks: null,
      maxProjects: null,
      skills: true,
      mcpAccess: true,
      customAgents: true,
      sandbox: false,
    });
    expect(getPlanFeatures(env, "max")).toMatchObject({
      maxTasks: null,
      maxProjects: null,
      skills: true,
      mcpAccess: true,
      customAgents: true,
      sandbox: true,
    });
  });

  it("blocks Free users at the published task count", async () => {
    const { userId, db } = await provisionBillingUser("free");
    await seedTasks(db, 300);

    await expect(
      assertCanCreateTask({
        env,
        postgres: env.HYPERDRIVE,
        userId,
        db,
      }),
    ).rejects.toMatchObject({
      code: "task_count_exceeded",
    });
  });

  it("allows idempotent task-create replays at the Free task limit", async () => {
    const { userId, db } = await provisionBillingUser("free");
    const existingTaskId = crypto.randomUUID();
    await runEntityWrite(db, {
      entity: "tasks",
      statement: (tx) =>
        tx
          .insert(schema.tasks)
          .values({
            id: existingTaskId,
            title: "Existing task",
            status: "inbox",
            kind: "user",
          })
          .returning({ id: schema.tasks.id }),
    });
    await seedTasks(db, 299);

    await expect(
      assertCanCreateTask({
        env,
        postgres: env.HYPERDRIVE,
        userId,
        db,
        candidateTaskId: existingTaskId,
      }),
    ).resolves.toEqual(expect.objectContaining({ plan: "free" }));
  });

  it("allows Pro users to create tasks above the Free limit", async () => {
    const { userId, db } = await provisionBillingUser("pro");
    await seedTasks(db, 300);

    await expect(
      assertCanCreateTask({
        env,
        postgres: env.HYPERDRIVE,
        userId,
        db,
      }),
    ).resolves.toEqual(expect.objectContaining({ plan: "pro" }));
  });

  it("blocks Free users at the published project count", async () => {
    const { userId, db } = await provisionBillingUser("free");
    await seedProjects(db, 5);

    await expect(
      assertCanCreateProject({
        env,
        postgres: env.HYPERDRIVE,
        userId,
        db,
      }),
    ).rejects.toMatchObject({
      code: "project_count_exceeded",
    });
  });

  it("blocks Free-only disabled features", () => {
    for (const feature of [
      "skills",
      "mcpAccess",
      "customAgents",
      "sandbox",
    ] as const) {
      expect(() =>
        assertPlanFeature("free", getPlanFeatures(env, "free"), feature),
      ).toThrow(BillingLimitError);
    }
  });
});

describe("resolvePlanFeaturesOrNull", () => {
  it("returns the plan's features for a provisioned user", async () => {
    const { userId } = await provisionBillingUser("pro");
    const features = await resolvePlanFeaturesOrNull(
      env.HYPERDRIVE,
      env,
      userId,
    );
    expect(features).toEqual(getPlanFeatures(env, "pro"));
  });

  it("fails closed (null, no throw) when entitlement resolution breaks", async () => {
    // Both agent DOs treat null as "every gate shut" — the negative
    // path IS the contract.
    const brokenDb = {
      get connectionString(): string {
        throw new Error("PostgreSQL unavailable");
      },
    };
    await expect(
      resolvePlanFeaturesOrNull(brokenDb, env, "user-x"),
    ).resolves.toBeNull();
  });
});
