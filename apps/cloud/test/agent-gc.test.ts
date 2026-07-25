import { env } from "cloudflare:test";
import { getAgentByName } from "agents";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "../src/db/user/schema";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDb, type UserDb } from "../src/lib/user-db";

// Inline shape — re-importing the real `TaskMeta` from
// liaoran-task-agent.ts would pull `@cloudflare/think` → `ai` into the
// test isolate, and workerd's module resolver can't satisfy that
// bare specifier inside the vendored .js. The DO's RPC contract is
// what we care about, and that contract is the shape below.
interface TaskMetaInput {
  userId: string;
  agentId: string;
  agentTaskId: string;
  taskId: string | null;
  kind: string;
  provider: string;
  model: string;
  systemPrompt?: string;
  currentWorkspaceProjectId?: string | null;
}

const TWO_YEARS_MS = 731 * 24 * 60 * 60 * 1000;

/**
 * Integration tests for the SDK-scheduled GC safety net on
 * LiaoranTaskAgent. Verifies the wipe-or-skip behavior of `gcHeartbeat`
 * and `gcOrphanWipe` under each branch (healthy, 2y-stale, orphan,
 * orphan-grace, restore).
 *
 * Runs inside a workerd isolate via @cloudflare/vitest-pool-workers,
 * with `IS_DEV=1` so UserData runs in local Durable Object storage
 * matches `wrangler dev`. `getAgentByName` returns the same kind of
 * stub the production code uses — no mocks below this layer.
 */

interface FixtureBase {
  userId: string;
  agentId: string;
  agentTaskId: string;
}

async function setupUser(): Promise<FixtureBase & { db: UserDb }> {
  const userId = crypto.randomUUID();
  const agentId = crypto.randomUUID();
  const agentTaskId = crypto.randomUUID();
  const userData = getUserDataManager(env);
  await provisionUser(env.liaoran_control, userData, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });
  const db = await getUserDb(userId, userData);
  return { userId, agentId, agentTaskId, db };
}

async function insertAgentTaskRow(
  db: UserDb,
  row: {
    id: string;
    agentId: string;
    status: "pending" | "running" | "completed" | "failed" | "discussion";
    createdAt?: Date;
    startedAt?: Date | null;
    completedAt?: Date | null;
  },
) {
  await db.insert(schema.agentTasks).values({
    id: row.id,
    agentId: row.agentId,
    taskId: null,
    kind: "agent-chat",
    status: row.status,
    createdAt: (row.createdAt ?? new Date()).toISOString(),
    startedAt: row.startedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
  });
}

async function bootDoMeta(
  agentTaskId: string,
  meta: TaskMetaInput,
) {
  const stub = await getAgentByName(env.LiaoranTaskAgent, agentTaskId);
  // startChat sets META_KEY without firing a turn — keeps the test off
  // the LLM path so no AI_PROVIDER binding is required.
  await stub.startChat(meta);
  return stub;
}

// BLOCKED on a workerd module-resolution issue: re-exporting
// `LiaoranTaskAgent` from the test worker pulls `@cloudflare/think`,
// whose compiled .js does a bare `import "ai"`, and workerd inside
// vitest-pool-workers can't satisfy that import. The harness boots
// and `getAgentByName` works for bindings that don't transitively
// import `ai` (see harness.test.ts), but exercising the actual GC
// callbacks needs that import chain to resolve. Track:
// https://github.com/cloudflare/workers-sdk/issues — search for
// "Cannot find package 'ai'" inside vitest-pool-workers + think.
//
// Unblock options (deferred):
//   - Wait for @cloudflare/think to fix the bare import.
//   - Or run these as Node-pool unit tests with hand-rolled DO mocks.
describe.skip("LiaoranTaskAgent GC safety net", () => {
  let fixture: FixtureBase & { db: UserDb };

  beforeEach(async () => {
    fixture = await setupUser();
  });

  it("no-ops on a healthy active run", async () => {
    const now = new Date();
    await insertAgentTaskRow(fixture.db, {
      id: fixture.agentTaskId,
      agentId: fixture.agentId,
      status: "completed",
      createdAt: now,
      startedAt: now,
      completedAt: now,
    });
    const stub = await bootDoMeta(fixture.agentTaskId, {
      userId: fixture.userId,
      agentId: fixture.agentId,
      agentTaskId: fixture.agentTaskId,
      taskId: null,
      kind: "agent-chat",
      provider: "workers-ai",
      model: "test-model",
    });

    await stub.gcHeartbeat();

    expect(await stub._testHasMeta()).toBe(true);
    const orphan = await stub.listSchedules({ callback: "gcOrphanWipe" });
    expect(orphan).toHaveLength(0);
  });

  it("wipes when agent_task is older than the 2-year ceiling", async () => {
    const stale = new Date(Date.now() - TWO_YEARS_MS - 60_000);
    await insertAgentTaskRow(fixture.db, {
      id: fixture.agentTaskId,
      agentId: fixture.agentId,
      status: "completed",
      createdAt: stale,
      startedAt: stale,
      completedAt: stale,
    });
    const stub = await bootDoMeta(fixture.agentTaskId, {
      userId: fixture.userId,
      agentId: fixture.agentId,
      agentTaskId: fixture.agentTaskId,
      taskId: null,
      kind: "agent-chat",
      provider: "workers-ai",
      model: "test-model",
    });

    await stub.gcHeartbeat();

    // wipe() now defers the storage drop to a one-shot gcDestroy alarm,
    // so the synchronous signal that wipe ran is the armed gcDestroy
    // schedule, not META absence.
    const destroy = await stub.listSchedules({ callback: "gcDestroy" });
    expect(destroy).toHaveLength(1);
  });

  it("queues a single one-shot gcOrphanWipe when the D1 row is missing", async () => {
    // No insertAgentTaskRow — the row never existed (or was deleted by
    // a cascade purge between startChat and the heartbeat).
    const stub = await bootDoMeta(fixture.agentTaskId, {
      userId: fixture.userId,
      agentId: fixture.agentId,
      agentTaskId: fixture.agentTaskId,
      taskId: null,
      kind: "agent-chat",
      provider: "workers-ai",
      model: "test-model",
    });

    await stub.gcHeartbeat();
    await stub.gcHeartbeat();

    expect(await stub._testHasMeta()).toBe(true);
    const orphan = await stub.listSchedules({ callback: "gcOrphanWipe" });
    expect(orphan).toHaveLength(1);
  });

  it("gcOrphanWipe wipes when the D1 row is still missing", async () => {
    const stub = await bootDoMeta(fixture.agentTaskId, {
      userId: fixture.userId,
      agentId: fixture.agentId,
      agentTaskId: fixture.agentTaskId,
      taskId: null,
      kind: "agent-chat",
      provider: "workers-ai",
      model: "test-model",
    });

    await stub.gcOrphanWipe();

    const destroy = await stub.listSchedules({ callback: "gcDestroy" });
    expect(destroy).toHaveLength(1);
  });

  it("gcOrphanWipe skips wipe when the D1 row reappears", async () => {
    const stub = await bootDoMeta(fixture.agentTaskId, {
      userId: fixture.userId,
      agentId: fixture.agentId,
      agentTaskId: fixture.agentTaskId,
      taskId: null,
      kind: "agent-chat",
      provider: "workers-ai",
      model: "test-model",
    });

    const now = new Date();
    await insertAgentTaskRow(fixture.db, {
      id: fixture.agentTaskId,
      agentId: fixture.agentId,
      status: "completed",
      createdAt: now,
      startedAt: now,
      completedAt: now,
    });

    await stub.gcOrphanWipe();

    expect(await stub._testHasMeta()).toBe(true);
  });
});
