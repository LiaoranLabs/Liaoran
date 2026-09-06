import type { ControlDatabase } from "../lib/control-db";
import type { PushPlatform } from "@liaoran/shared";
import { and, desc, eq, isNull } from "drizzle-orm";
import * as schema from "../db/user/schema";
import { log } from "../lib/log";
import type { UserDb as Db } from "../lib/user-db";
import {
  claimPushInstallation,
  listPushInstallationOwners,
  revokeOwnedPushInstallation,
  type PushInstallationOwnerRow,
} from "./push-installation-owner";

const MAX_ACTIVE_TOKENS_PER_USER = 20;
let lastTimestampMs = 0;

function isoNow(): string {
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
  controlDb: ControlDatabase,
  userId: string,
  db: Db,
  params: RegisterDevicePushTokenParams,
): Promise<DevicePushTokenRow> {
  const owner = await claimPushInstallation(controlDb, {
    deviceId: params.deviceId,
    ownerUserId: userId,
    currentToken: params.token,
  });

  const now = isoNow();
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
      target: [
        schema.devicePushTokens.tenantKey,
        schema.devicePushTokens.token,
      ],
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

export interface RejectedDevicePushToken {
  deviceId: string | null;
  platform: PushPlatform;
  reason: string;

  token: string;
}

export interface DevicePushTokenAudit {
  accepted: DevicePushTokenRow[];
  rejected: RejectedDevicePushToken[];
}

export function redactPushToken(token: string): string {
  return `${token.slice(0, 12)}…`;
}

export async function auditDevicePushTokens(
  controlDb: ControlDatabase,
  userId: string,
  db: Db,
): Promise<DevicePushTokenAudit> {
  const rows = await listCachedActiveDevicePushTokens(db);
  return filterOwnedDevicePushTokens(controlDb, userId, rows);
}

export async function listActiveDevicePushTokens(
  controlDb: ControlDatabase,
  userId: string,
  db: Db,
): Promise<DevicePushTokenRow[]> {
  const audit = await auditDevicePushTokens(controlDb, userId, db);

  for (const drop of audit.rejected) {
    log.warn("mobile-push", "push token dropped by ownership filter", {
      ...drop,
    });
  }
  return audit.accepted;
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
  controlDb: ControlDatabase,
  userId: string,
  db: Db,
  claim: DevicePushTokenClaim,
): Promise<boolean> {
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
  const now = isoNow();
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

function pushTokenRejectReason(
  userId: string,
  row: DevicePushTokenRow,
  owner: PushInstallationOwnerRow | undefined,
): string | null {
  if (row.deviceId === null || row.claimId === null) return "unclaimed_row";
  if (!owner) return "owner_missing";
  if (owner.revokedAt !== null) return "owner_revoked";
  if (owner.ownerUserId !== userId) return "owner_user_mismatch";
  if (owner.currentToken !== row.token) return "token_superseded";
  if (owner.claimId !== row.claimId) return "claim_superseded";
  return null;
}

async function filterOwnedDevicePushTokens(
  controlDb: ControlDatabase,
  userId: string,
  rows: readonly DevicePushTokenRow[],
): Promise<DevicePushTokenAudit> {
  const deviceIds = rows.flatMap((row) =>
    row.deviceId === null ? [] : [row.deviceId],
  );
  const owners = await listPushInstallationOwners(controlDb, deviceIds);
  const ownerByDeviceId = new Map(owners.map((row) => [row.deviceId, row]));
  const accepted: DevicePushTokenRow[] = [];
  const rejected: RejectedDevicePushToken[] = [];
  for (const row of rows) {
    const owner =
      row.deviceId === null ? undefined : ownerByDeviceId.get(row.deviceId);
    const reason = pushTokenRejectReason(userId, row, owner);
    if (reason === null) {
      accepted.push(row);
    } else {
      rejected.push({
        deviceId: row.deviceId,
        platform: row.platform,
        reason,
        token: redactPushToken(row.token),
      });
    }
  }
  return { accepted, rejected };
}

async function pruneInactiveDevicePushTokens(
  controlDb: ControlDatabase,
  userId: string,
  db: Db,
): Promise<void> {
  const cached = await listCachedActiveDevicePushTokens(db);

  const { accepted: owned } = await filterOwnedDevicePushTokens(
    controlDb,
    userId,
    cached,
  );
  const keep = new Set(
    owned.slice(0, MAX_ACTIVE_TOKENS_PER_USER).map((row) => row.token),
  );
  const stale = cached.filter((row) => !keep.has(row.token));
  await Promise.all(
    stale.map(async (row) => {
      if (row.deviceId !== null && row.claimId !== null) {
        await revokeOwnedPushInstallation(controlDb, userId, {
          deviceId: row.deviceId,
          currentToken: row.token,
          claimId: row.claimId,
        });
      }

      await revokeCachedDevicePushToken(db, row);
    }),
  );
}
