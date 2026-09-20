import { env } from "cloudflare:test";
import { expect, test } from "vitest";

import { getTenantDb } from "../src/db";
import * as schema from "../src/db/schema/tenant";
import { provisionUser } from "../src/lib/provision";
import { globalStore } from "./postgres-helpers";

/**
 * Smoke test proving the vitest-pool-workers runtime boots with the
 * project's bindings. The DO-touching GC tests in agent-gc.test.ts
 * are currently blocked on a workerd resolution issue (see that
 * file's leading comment); this file keeps the harness exercise alive
 * so we'd notice if the rest of the test wiring breaks.
 */

test("workerd has Hyperdrive + R2 + IS_DEV bindings wired", () => {
  expect(env.HYPERDRIVE).toBeDefined();
  expect(env.liaoran_artifacts).toBeDefined();
  // The vitest config sets IS_DEV=1 to match `wrangler dev`.
  expect(env.IS_DEV).toBe("1");
});

test.each([1, 2])(
  "isolates PostgreSQL fixtures between cases (%s)",
  async () => {
    expect(await globalStore().sql.raw('SELECT COUNT(*) FROM "user"')).toEqual([
      [0],
    ]);
    // Reuse the same user and primary key: either case would fail if the previous
    // case's control rows, tenant rows, or cached DO initialization survived.
    const userId = "postgres-isolation-owner";
    const userData = env;
    await provisionUser(userData, {
      userId,
      email: "postgres-isolation@test.local",
      name: "PostgreSQL isolation",
    });
    const db = await getTenantDb(userId, userData);
    expect(await db.select().from(schema.agentTasks)).toHaveLength(0);
    await db.insert(schema.agentTasks).values({
      id: "postgres-isolation-task",
      agentId: "postgres-isolation-agent",
      taskId: null,
      kind: "chat",
      status: "completed",
    });
  },
);

test("user provisioning + drizzle insert round-trips through UserData", async () => {
  const userId = crypto.randomUUID();
  const userData = env;
  await provisionUser(userData, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });
  const db = await getTenantDb(userId, userData);
  const agentTaskId = crypto.randomUUID();
  await db.insert(schema.agentTasks).values({
    id: agentTaskId,
    agentId: crypto.randomUUID(),
    taskId: null,
    kind: "chat",
    status: "completed",
  });
  const rows = await db.select().from(schema.agentTasks);
  expect(rows).toHaveLength(1);
  expect(rows[0]?.id).toBe(agentTaskId);
});

test("user provisioning applies billing usage schema", async () => {
  const userId = crypto.randomUUID();
  const userData = env;
  await provisionUser(userData, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });

  const db = await getTenantDb(userId, userData);
  const usagePeriodId = crypto.randomUUID();
  const periodStart = new Date("2026-06-01T00:00:00.000Z").toISOString();
  const periodEnd = new Date("2026-07-01T00:00:00.000Z").toISOString();
  await db.insert(schema.usagePeriods).values({
    id: usagePeriodId,
    periodStart,
    periodEnd,
  });

  const agentTaskId = crypto.randomUUID();
  await db.insert(schema.agentTasks).values({
    id: agentTaskId,
    agentId: crypto.randomUUID(),
    taskId: null,
    kind: "chat",
    status: "completed",
  });

  const usageRows = await db.select().from(schema.usagePeriods);
  const taskRows = await db.select().from(schema.agentTasks);
  expect(usageRows).toHaveLength(1);
  expect(usageRows[0]?.aiCreditsUsed).toBe(0);
  expect(taskRows[0]?.creditsCharged).toBe(0);
  expect(taskRows[0]?.settledInputTokens).toBe(0);
  expect(taskRows[0]?.settledOutputTokens).toBe(0);
  expect(taskRows[0]?.settledCacheReadTokens).toBe(0);
  expect(taskRows[0]?.settledCost).toBe(0);
  expect(taskRows[0]?.usageSettledAt).toBeNull();
  expect(taskRows[0]?.creditMultiplier).toBeNull();
});

test("tenant queries use the authenticated user id", async () => {
  const userId = crypto.randomUUID();
  const userData = env;
  await provisionUser(userData, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });

  const db = await getTenantDb(userId, userData);
  const agentTaskId = crypto.randomUUID();
  await db.insert(schema.agentTasks).values({
    id: agentTaskId,
    agentId: crypto.randomUUID(),
    taskId: null,
    kind: "chat",
    status: "completed",
  });

  const rows = await db.select().from(schema.agentTasks);
  expect(rows.map((row) => row.id)).toContain(agentTaskId);
});
