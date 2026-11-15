import {
  BackofficeScheduleActionResponseSchema,
  SchedulerStateSchema,
  type BackofficeAgentSchedule,
  type BackofficeScheduleActionRequest,
  type SchedulerState,
  type BackofficeSchedulesQuery,
  type BackofficeSchedulesResponse,
} from "@liaoran/shared";
import { getAgentByName } from "agents";
import { and, desc, eq, inArray, isNull, lt, or } from "drizzle-orm";
import { Buffer } from "node:buffer";
import { z } from "zod";
import { createGlobalDb, getTenantDb } from "../../db";
import * as globalSchema from "../../db/schema/global";
import { agentTasks } from "../../db/schema/tenant";
import { agentScheduleCategory } from "../../scheduling/definitions";
import { errorMessage, log } from "../log";
import { BackofficeHttpError } from "./admin";

const ACTIVE_STATUSES = [
  "pending",
  "running",
  "discussion",
  "awaiting_approval",
];
const CursorSchema = z.strictObject({
  userId: z.string(),
  scope: z.enum(["active", "all"]),
  createdAt: z.iso.datetime(),
  id: z.string().min(1),
});
type Cursor = z.infer<typeof CursorSchema>;
type AgentRunRow = Pick<
  typeof agentTasks.$inferSelect,
  "id" | "kind" | "status" | "createdAt"
>;

function decodeCursor(
  query: BackofficeSchedulesQuery,
  userId: string,
): Cursor | null {
  if (query.cursor === undefined) return null;
  try {
    const cursor = CursorSchema.parse(
      JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8")),
    );
    if (cursor.userId !== userId || cursor.scope !== query.scope) {
      throw new Error("cursor scope mismatch");
    }
    return cursor;
  } catch {
    throw new BackofficeHttpError(422, "Invalid schedules cursor");
  }
}

async function assertExistingUser(env: Env, userId: string): Promise<void> {
  const db = createGlobalDb(env.HYPERDRIVE);
  const [user] = await db
    .select({ id: globalSchema.user.id })
    .from(globalSchema.user)
    .where(eq(globalSchema.user.id, userId))
    .limit(1);
  if (!user) throw new BackofficeHttpError(404, "user not found");
}

async function readUserScheduler(
  env: Env,
  userId: string,
): Promise<SchedulerState> {
  try {
    const stub = env.UserData.get(env.UserData.idFromName(userId));
    const state = SchedulerStateSchema.parse(
      await stub.getSchedulerState(userId),
    );
    if (state.error != null) {
      log.warn("backoffice", "user scheduler read failed", {
        userId,
        error: state.error,
      });
    }
    return {
      ...state,
      error: state.error == null ? null : "User scheduler unavailable",
    };
  } catch (error) {
    log.warn("backoffice", "user scheduler read failed", {
      userId,
      error: errorMessage(error),
    });
    return { alarmAt: null, events: [], error: "User scheduler unavailable" };
  }
}

async function readAgentSchedule(
  env: Env,
  row: AgentRunRow,
): Promise<BackofficeAgentSchedule> {
  const identity = { id: row.id, kind: row.kind, status: row.status };
  try {
    const stub = await getAgentByName(env.LiaoranTaskAgent, row.id);
    const state = await stub.debugAlarmState();
    return {
      ...identity,
      ...SchedulerStateSchema.parse({
        alarmAt: state.alarm,
        events: state.schedules.map((schedule) => ({
          id: schedule.id,
          category: agentScheduleCategory(schedule.callback),
          kind: "agent_schedule",
          scheduledAt: schedule.nextAt,
          targetId: row.id,
          title: null,
          callback: schedule.callback,
          intervalSeconds: schedule.intervalSeconds,
        })),
        error: null,
      }),
    };
  } catch (error) {
    log.warn("backoffice", "agent scheduler read failed", {
      agentRunId: row.id,
      error: errorMessage(error),
    });
    return {
      ...identity,
      alarmAt: null,
      events: [],
      error: "Agent scheduler unavailable",
    };
  }
}

async function readAgentPage(
  env: Env,
  userId: string,
  query: BackofficeSchedulesQuery,
  cursor: Cursor | null,
): Promise<BackofficeSchedulesResponse["agentRuns"]> {
  try {
    const db = await getTenantDb(userId, env, { allowDeletedTenant: true });
    const rows = await db
      .select({
        id: agentTasks.id,
        kind: agentTasks.kind,
        status: agentTasks.status,
        createdAt: agentTasks.createdAt,
      })
      .from(agentTasks)
      .where(
        and(
          eq(agentTasks.tenantKey, userId),
          isNull(agentTasks.deletedAt),
          query.scope === "active"
            ? inArray(agentTasks.status, ACTIVE_STATUSES)
            : undefined,
          cursor
            ? or(
                lt(agentTasks.createdAt, cursor.createdAt),
                and(
                  eq(agentTasks.createdAt, cursor.createdAt),
                  lt(agentTasks.id, cursor.id),
                ),
              )
            : undefined,
        ),
      )
      .orderBy(desc(agentTasks.createdAt), desc(agentTasks.id))
      .limit(query.limit + 1);
    const page = rows.slice(0, query.limit);
    const items = new Array<BackofficeAgentSchedule>(page.length);
    let nextIndex = 0;
    await Promise.all(
      Array.from({ length: Math.min(4, page.length) }, async () => {
        while (nextIndex < page.length) {
          const index = nextIndex++;
          items[index] = await readAgentSchedule(env, page[index]!);
        }
      }),
    );
    const last = page.at(-1);
    return {
      items,
      nextCursor:
        rows.length > query.limit && last
          ? Buffer.from(
              JSON.stringify({
                userId,
                scope: query.scope,
                createdAt: last.createdAt,
                id: last.id,
              } satisfies Cursor),
            ).toString("base64url")
          : null,
      error: null,
    };
  } catch (error) {
    log.warn("backoffice", "agent run list failed", {
      userId,
      error: errorMessage(error),
    });
    return { items: [], nextCursor: null, error: "Agent run list unavailable" };
  }
}

export async function getBackofficeSchedules(input: {
  env: Env;
  userId: string;
  query: BackofficeSchedulesQuery;
}): Promise<BackofficeSchedulesResponse> {
  const { env, userId, query } = input;
  const cursor = decodeCursor(query, userId);
  await assertExistingUser(env, userId);
  const [user, agentRuns] = await Promise.all([
    readUserScheduler(env, userId),
    readAgentPage(env, userId, query, cursor),
  ]);
  return { observedAt: new Date().toISOString(), user, agentRuns };
}

export async function requestBackofficeScheduleAction(input: {
  env: Env;
  userId: string;
  action: BackofficeScheduleActionRequest["action"];
}): Promise<{ accepted: true }> {
  const { env, userId, action } = input;
  await assertExistingUser(env, userId);
  const stub = env.UserData.get(env.UserData.idFromName(userId));
  return BackofficeScheduleActionResponseSchema.parse(
    await stub.requestScheduleAction(userId, action),
  );
}
