import type { PushPlatform } from "@liaoran/shared";
import { desc, eq, isNull } from "drizzle-orm";
import * as schema from "../db/user/schema";
import type { UserDb as Db } from "../lib/user-db";

const MAX_ACTIVE_TOKENS_PER_USER = 20;
let lastTimestampMs = 0;

function sqliteNow(): string {
  const now = Math.max(Date.now(), lastTimestampMs + 1);
  lastTimestampMs = now;
  return new Date(now).toISOString();
}

export interface DevicePushTokenRow {
  id: string;
  token: string;
  platform: PushPlatform;
  deviceId: string | null;
  appVersion: string | null;
  lastSeenAt: string;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RegisterDevicePushTokenParams {
  token: string;
  platform: PushPlatform;
  deviceId?: string | null;
  appVersion?: string | null;
}

function serializeRow(
  row: typeof schema.devicePushTokens.$inferSelect,
): DevicePushTokenRow {
  return row as DevicePushTokenRow;
}

export async function registerDevicePushToken(
  db: Db,
  params: RegisterDevicePushTokenParams,
): Promise<DevicePushTokenRow> {
  const now = sqliteNow();
  const [row] = await db
    .insert(schema.devicePushTokens)
    .values({
      token: params.token,
      platform: params.platform,
      deviceId: params.deviceId ?? null,
      appVersion: params.appVersion ?? null,
      lastSeenAt: now,
      revokedAt: null,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: schema.devicePushTokens.token,
      set: {
        platform: params.platform,
        deviceId: params.deviceId ?? null,
        appVersion: params.appVersion ?? null,
        lastSeenAt: now,
        revokedAt: null,
        updatedAt: now,
      },
    })
    .returning();
  await enforceActiveTokenCap(db);
  return serializeRow(row);
}

export async function listActiveDevicePushTokens(
  db: Db,
): Promise<DevicePushTokenRow[]> {
  const rows = await db
    .select()
    .from(schema.devicePushTokens)
    .where(isNull(schema.devicePushTokens.revokedAt))
    .orderBy(desc(schema.devicePushTokens.lastSeenAt));
  return rows.map(serializeRow);
}

export async function revokeDevicePushToken(
  db: Db,
  token: string,
): Promise<void> {
  const now = sqliteNow();
  await db
    .update(schema.devicePushTokens)
    .set({ revokedAt: now, updatedAt: now })
    .where(eq(schema.devicePushTokens.token, token));
}

async function enforceActiveTokenCap(db: Db): Promise<void> {
  const active = await listActiveDevicePushTokens(db);
  const stale = active.slice(MAX_ACTIVE_TOKENS_PER_USER);
  await Promise.all(stale.map((row) => revokeDevicePushToken(db, row.token)));
}
