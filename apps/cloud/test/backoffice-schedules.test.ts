import {
  BackofficeSchedulesQuerySchema,
  BackofficeSchedulesResponseSchema,
  type BackofficeSchedulesQuery,
} from "@liaoran/shared";
import { getAgentByName } from "agents";
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createGlobalDb, getTenantDb } from "../src/db";
import { PostgresSql } from "../src/db/postgres";
import * as globalSchema from "../src/db/schema/global";
import { agentTasks } from "../src/db/schema/tenant";
import { getBackofficeSchedules } from "../src/lib/backoffice/schedules";

vi.mock("agents", () => ({ getAgentByName: vi.fn() }));

const CREATED_AT = "2026-09-08T12:00:00.000Z";

async function createUser(): Promise<string> {
  const id = crypto.randomUUID();
  const db = createGlobalDb(env.HYPERDRIVE);
  await db.insert(globalSchema.user).values({
    id,
    email: `${id}@test.local`,
    name: "Scheduler test",
    emailVerified: false,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return id;
}

async function seedRuns(
  userId: string,
  rows: Array<{ id: string; status?: string; createdAt?: string }>,
) {
  const db = await getTenantDb(userId, env);
  await db.insert(agentTasks).values(
    rows.map((row) => ({
      id: row.id,
      agentId: "scheduler-agent",
      kind: "task",
      status: row.status ?? "running",
      createdAt: row.createdAt ?? CREATED_AT,
    })),
  );
}

async function read(
  userId: string,
  query: Partial<BackofficeSchedulesQuery> = {},
  testEnv: Env = env,
) {
  return BackofficeSchedulesResponseSchema.parse(
    await getBackofficeSchedules({
      env: testEnv,
      userId,
      query: BackofficeSchedulesQuerySchema.parse(query),
    }),
  );
}

describe("backoffice schedules aggregation", () => {
  beforeEach(() => {
    vi.mocked(getAgentByName).mockReset();
    vi.mocked(getAgentByName).mockResolvedValue({
      debugAlarmState: async () => ({ alarm: null, schedules: [] }),
    } as never);
  });

  it("paginates by creation time and id without inspecting other tenants or the lookahead", async () => {
    const userId = await createUser();
    const otherUserId = await createUser();
    await seedRuns(userId, [
      { id: "run-a" },
      { id: "run-b" },
      { id: "run-c" },
      { id: "older-run", createdAt: "2026-09-07T12:00:00.000Z" },
    ]);
    await seedRuns(otherUserId, [{ id: "other-tenant-run" }]);

    const first = await read(userId, { limit: 2 });
    expect(first.agentRuns.items.map((row) => row.id)).toEqual([
      "run-c",
      "run-b",
    ]);
    expect(first.agentRuns.nextCursor).toEqual(expect.any(String));
    expect(vi.mocked(getAgentByName).mock.calls.map((call) => call[1])).toEqual(
      ["run-c", "run-b"],
    );

    vi.mocked(getAgentByName).mockClear();
    const second = await read(userId, {
      limit: 2,
      cursor: first.agentRuns.nextCursor!,
    });
    expect(second.agentRuns.items.map((row) => row.id)).toEqual([
      "run-a",
      "older-run",
    ]);
    expect(second.agentRuns.nextCursor).toBeNull();
    expect(second.agentRuns.error).toBeNull();
    expect(vi.mocked(getAgentByName).mock.calls.map((call) => call[1])).toEqual(
      ["run-a", "older-run"],
    );

    vi.mocked(getAgentByName).mockClear();
    await expect(
      read(otherUserId, { cursor: first.agentRuns.nextCursor! }),
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      read(userId, { scope: "all", cursor: first.agentRuns.nextCursor! }),
    ).rejects.toMatchObject({ status: 422 });
    expect(getAgentByName).not.toHaveBeenCalled();
  });

  it("defaults to active states and includes terminal states only with all scope", async () => {
    const userId = await createUser();
    const statuses = [
      "pending",
      "running",
      "discussion",
      "awaiting_approval",
      "completed",
      "failed",
      "cancelled",
    ];
    await seedRuns(
      userId,
      statuses.map((status) => ({ id: status, status })),
    );

    const active = await read(userId);
    expect(active.agentRuns.items.map((row) => row.status).sort()).toEqual([
      "awaiting_approval",
      "discussion",
      "pending",
      "running",
    ]);
    const all = await read(userId, { scope: "all" });
    expect(all.agentRuns.items.map((row) => row.status).sort()).toEqual(
      [...statuses].sort(),
    );
  });

  it("defaults to ten rows and caps inspection at twenty rows with four concurrent RPCs", async () => {
    const userId = await createUser();
    await seedRuns(
      userId,
      Array.from({ length: 22 }, (_, index) => ({
        id: `run-${String(index).padStart(2, "0")}`,
      })),
    );
    const first = await read(userId);
    expect(first.agentRuns.items).toHaveLength(10);
    expect(getAgentByName).toHaveBeenCalledTimes(10);

    let active = 0;
    let peak = 0;
    vi.mocked(getAgentByName).mockClear();
    vi.mocked(getAgentByName).mockResolvedValue({
      debugAlarmState: async () => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active--;
        return { alarm: null, schedules: [] };
      },
    } as never);
    const largest = await read(userId, { limit: 20 });
    expect(largest.agentRuns.items).toHaveLength(20);
    expect(largest.agentRuns.nextCursor).toEqual(expect.any(String));
    expect(getAgentByName).toHaveBeenCalledTimes(20);
    expect(peak).toBe(4);
    expect(active).toBe(0);
  });

  it("classifies maintenance callbacks and preserves unfamiliar SDK schedule names without exposing payloads", async () => {
    const userId = await createUser();
    await seedRuns(userId, [{ id: "run" }]);
    const callbacks = [
      "gcHeartbeat",
      "gcOrphanWipe",
      "gcDestroy",
      "diagnoseStuckPending",
      "__sdk_internal_resume",
      null,
    ];
    vi.mocked(getAgentByName).mockResolvedValue({
      debugAlarmState: async () => ({
        alarm: CREATED_AT,
        schedules: callbacks.map((callback, index) => ({
          id: `schedule-${index}`,
          callback,
          type: "interval",
          nextAt: CREATED_AT,
          intervalSeconds: 60,
          payload: { token: "private-token" },
        })),
      }),
    } as never);
    const result = await read(userId);
    expect(result.agentRuns.items[0]).toEqual({
      id: "run",
      kind: "task",
      status: "running",
      alarmAt: CREATED_AT,
      events: callbacks.map((callback, index) => ({
        id: `schedule-${index}`,
        category: index < 3 ? "maintenance" : "runtime",
        kind: "agent_schedule",
        scheduledAt: CREATED_AT,
        targetId: "run",
        title: null,
        callback,
        intervalSeconds: 60,
      })),
      error: null,
    });
    expect(JSON.stringify(result)).not.toContain("private-token");
    expect(JSON.stringify(result)).not.toContain("payload");
  });

  it("keeps a failed agent visible and returns other agents and user state", async () => {
    const userId = await createUser();
    await seedRuns(userId, [{ id: "run-ok" }, { id: "run-failed" }]);
    vi.mocked(getAgentByName).mockImplementation(async (_namespace, name) => {
      if (name === "run-failed") throw new Error("private-token");
      return {
        debugAlarmState: async () => ({ alarm: CREATED_AT, schedules: [] }),
      } as never;
    });
    const result = await read(userId);
    expect(result.user.error).toBeNull();
    expect(result.agentRuns.error).toBeNull();
    expect(result.agentRuns.items).toEqual([
      {
        id: "run-ok",
        kind: "task",
        status: "running",
        alarmAt: CREATED_AT,
        events: [],
        error: null,
      },
      {
        id: "run-failed",
        kind: "task",
        status: "running",
        alarmAt: null,
        events: [],
        error: "Agent scheduler unavailable",
      },
    ]);
    expect(JSON.stringify(result)).not.toContain("private-token");
  });

  it("keeps the agent list available when the user scheduler cannot be read", async () => {
    const userId = await createUser();
    await seedRuns(userId, [{ id: "run" }]);
    const testEnv: Env = {
      ...env,
      get UserData(): Env["UserData"] {
        throw new Error("private-token");
      },
    };
    const result = await read(userId, {}, testEnv);
    expect(result.user).toEqual({
      alarmAt: null,
      events: [],
      error: "User scheduler unavailable",
    });
    expect(result.agentRuns.error).toBeNull();
    expect(result.agentRuns.items).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain("private-token");
  });

  it("surfaces list-query failure without treating it as an empty successful page", async () => {
    const userId = await createUser();
    const originalRaw = PostgresSql.prototype.raw;
    const query = vi
      .spyOn(PostgresSql.prototype, "raw")
      .mockImplementation(function (this: PostgresSql, statement, params) {
        if (statement.includes('"agent_tasks"'))
          return Promise.reject(new Error("private SQL details"));
        return originalRaw.call(this, statement, params);
      });
    try {
      const result = await read(userId);
      expect(result.user.error).toBeNull();
      expect(result.agentRuns).toEqual({
        items: [],
        nextCursor: null,
        error: "Agent run list unavailable",
      });
      expect(getAgentByName).not.toHaveBeenCalled();
      expect(JSON.stringify(result)).not.toContain("private SQL details");
    } finally {
      query.mockRestore();
    }
  });
});
