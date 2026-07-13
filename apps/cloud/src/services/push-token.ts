import type { PushPlatform } from "@liaoran/shared";
import { and, desc, eq, isNull } from "drizzle-orm";
import * as schema from "../db/user/schema";
import type { UserDb as Db } from "../lib/user-db";
import {
  claimPushInstallation,
  listPushInstallationOwners,
  revokeOwnedPushInstallation,
} from "./push-installation-owner";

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
  claimId: string | null;
  appVersion: string | null;
  lastSeenAt: string;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RegisterDevicePushTokenParams {
  token: string;
  platform: PushPlatform;
  deviceId: string;
  appVersion?: string | null;
}

export interface DevicePushTokenClaim {
  token: string;
  deviceId: string;
  claimId: string;
}

export async function registerDevicePushToken(
  controlDb: D1Database,
  userId: string,
  db: Db,
  params: RegisterDevicePushTokenParams,
): Promise<DevicePushTokenRow> {
  const owner = await claimPushInstallation(controlDb, {
    deviceId: params.deviceId,
    ownerUserId: userId,
    currentToken: params.token,
  });

  const now = sqliteNow();
  const [row] = await db
    .insert(schema.devicePushTokens)
    .values({
      token: params.token,
      platform: params.platform,
      deviceId: params.deviceId,
      claimId: owner.claimId,
      appVersion: params.appVersion ?? null,
      lastSeenAt: now,
      revokedAt: null,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: schema.devicePushTokens.token,
      set: {
        platform: params.platform,
        deviceId: params.deviceId,
        claimId: owner.claimId,
        appVersion: params.appVersion ?? null,
        lastSeenAt: now,
        revokedAt: null,
        updatedAt: now,
      },
    })
    .returning();
  if (!row) throw new Error("device push token registration was not persisted");
  await pruneInactiveDevicePushTokens(controlDb, userId, db);
  return row as DevicePushTokenRow;
}

export async function listActiveDevicePushTokens(
  controlDb: D1Database,
  userId: string,
  db: Db,
): Promise<DevicePushTokenRow[]> {
  const rows = await listCachedActiveDevicePushTokens(db);
  return filterOwnedDevicePushTokens(controlDb, userId, rows);
}

async function listCachedActiveDevicePushTokens(
  db: Db,
): Promise<DevicePushTokenRow[]> {
  const rows = await db
    .select()
    .from(schema.devicePushTokens)
    .where(isNull(schema.devicePushTokens.revokedAt))
    .orderBy(desc(schema.devicePushTokens.lastSeenAt));
  return rows as DevicePushTokenRow[];
}

export async function revokeDevicePushToken(
  controlDb: D1Database,
  userId: string,
  db: Db,
  claim: DevicePushTokenClaim,
): Promise<boolean> {
  // The authority is revoked first. If the per-user cache write fails, the
  // delivery filter still denies the token.
  const revoked = await revokeOwnedPushInstallation(controlDb, userId, {
    deviceId: claim.deviceId,
    currentToken: claim.token,
    claimId: claim.claimId,
  });
  if (!revoked) return false;
  await revokeCachedDevicePushToken(db, claim);
  return true;
}

async function revokeCachedDevicePushToken(
  db: Db,
  claim: Pick<DevicePushTokenRow, "token" | "deviceId" | "claimId">,
): Promise<void> {
  const now = sqliteNow();
  await db
    .update(schema.devicePushTokens)
    .set({ revokedAt: now, updatedAt: now })
    .where(
      and(
        eq(schema.devicePushTokens.token, claim.token),
        claim.deviceId === null
          ? isNull(schema.devicePushTokens.deviceId)
          : eq(schema.devicePushTokens.deviceId, claim.deviceId),
        claim.claimId === null
          ? isNull(schema.devicePushTokens.claimId)
          : eq(schema.devicePushTokens.claimId, claim.claimId),
      ),
    );
}

async function filterOwnedDevicePushTokens(
  controlDb: D1Database,
  userId: string,
  rows: readonly DevicePushTokenRow[],
): Promise<DevicePushTokenRow[]> {
  const deviceIds = rows.flatMap((row) =>
    row.deviceId === null ? [] : [row.deviceId],
  );
  const owners = await listPushInstallationOwners(controlDb, deviceIds);
  const ownerByDeviceId = new Map(owners.map((row) => [row.deviceId, row]));
  return rows.filter((row) => {
    if (row.deviceId === null || row.claimId === null) return false;
    const owner = ownerByDeviceId.get(row.deviceId);
    return (
      owner?.revokedAt === null &&
      owner.ownerUserId === userId &&
      owner.currentToken === row.token &&
      owner.claimId === row.claimId
    );
  });
}

async function pruneInactiveDevicePushTokens(
  controlDb: D1Database,
  userId: string,
  db: Db,
): Promise<void> {
  const cached = await listCachedActiveDevicePushTokens(db);
  const owned = await filterOwnedDevicePushTokens(controlDb, userId, cached);
  const keep = new Set(
    owned.slice(0, MAX_ACTIVE_TOKENS_PER_USER).map((row) => row.token),
  );
  const stale = cached.filter((row) => !keep.has(row.token));
  await Promise.all(
    stale.map(async (row) => {
      // Conditional control-plane revocation is a no-op for installations
      // already transferred to another user.
      if (row.deviceId !== null && row.claimId !== null) {
        await revokeOwnedPushInstallation(controlDb, userId, {
          deviceId: row.deviceId,
          currentToken: row.token,
          claimId: row.claimId,
        });
      }
      // Internal pruning is allowed to clear the exact stale cache row even
      // when ownership has moved. The claim predicate prevents ABA damage to
      // a newer registration of the same token.
      await revokeCachedDevicePushToken(db, row);
    }),
  );
}
