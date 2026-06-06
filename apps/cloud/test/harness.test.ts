import { env } from "cloudflare:test";
import { expect, test } from "vitest";
import { getD1Manager } from "../src/lib/d1-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDb, getUserDbByDatabaseId } from "../src/lib/user-db";
import * as schema from "../src/db/user/schema";

/**
 * Smoke test proving the vitest-pool-workers runtime boots with the
 * project's bindings. The DO-touching GC tests in agent-gc.test.ts
 * are currently blocked on a workerd resolution issue (see that
 * file's leading comment); this file keeps the harness exercise alive
 * so we'd notice if the rest of the test wiring breaks.
 */

test("workerd has D1 + R2 + IS_DEV bindings wired", () => {
  expect(env.liaoran_control).toBeDefined();
  expect(env.liaoran_artifacts).toBeDefined();
  // The vitest config sets IS_DEV=1 so D1Manager picks LocalD1Vault —
  // matching `wrangler dev`. If this changes, every integration test
  // would silently start hitting the production Cloudflare API.
  expect(env.IS_DEV).toBe("1");
});

test("user provisioning + drizzle insert round-trips through LocalD1Vault", async () => {
  const userId = crypto.randomUUID();
  const d1 = getD1Manager(env);
  await provisionUser(env.liaoran_control, d1, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });
  const db = await getUserDb(userId, env.liaoran_control, d1);
  const agentTaskId = crypto.randomUUID();
  await db.insert(schema.agentTasks).values({
    id: agentTaskId,
    agentId: crypto.randomUUID(),
    taskId: null,
    kind: "agent-chat",
    status: "completed",
  });
  const rows = await db.select().from(schema.agentTasks);
  expect(rows).toHaveLength(1);
  expect(rows[0]?.id).toBe(agentTaskId);
});

test("user provisioning applies billing usage schema", async () => {
  const userId = crypto.randomUUID();
  const d1 = getD1Manager(env);
  await provisionUser(env.liaoran_control, d1, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });

  const db = await getUserDb(userId, env.liaoran_control, d1);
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
    kind: "agent-chat",
    status: "completed",
  });

  const usageRows = await db.select().from(schema.usagePeriods);
  const taskRows = await db.select().from(schema.agentTasks);
  expect(usageRows).toHaveLength(1);
  expect(usageRows[0]?.aiCreditsUsed).toBe(0);
  expect(taskRows[0]?.creditsCharged).toBe(0);
  expect(taskRows[0]?.settledInputTokens).toBe(0);
  expect(taskRows[0]?.usageSettledAt).toBeNull();
});

test("user DB can be opened directly from a trusted database id", async () => {
  const userId = crypto.randomUUID();
  const d1 = getD1Manager(env);
  const provisioned = await provisionUser(env.liaoran_control, d1, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });

  const db = await getUserDbByDatabaseId(d1, provisioned.databaseId);
  const agentTaskId = crypto.randomUUID();
  await db.insert(schema.agentTasks).values({
    id: agentTaskId,
    agentId: crypto.randomUUID(),
    taskId: null,
    kind: "agent-chat",
    status: "completed",
  });

  const rows = await db.select().from(schema.agentTasks);
  expect(rows.map((row) => row.id)).toContain(agentTaskId);
});
