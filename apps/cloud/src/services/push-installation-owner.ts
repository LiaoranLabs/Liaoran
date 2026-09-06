import type { ControlDatabase } from "../lib/control-db";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { drizzle } from "../lib/control-db";
import * as control from "../db/control/schema";

export interface PushInstallationOwnerRow {
  deviceId: string;
  ownerUserId: string;
  currentToken: string;
  claimId: string;
  revokedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ClaimPushInstallationParams {
  deviceId: string;
  ownerUserId: string;
  currentToken: string;
}

export async function claimPushInstallation(
  controlDb: ControlDatabase,
  params: ClaimPushInstallationParams,
): Promise<PushInstallationOwnerRow> {
  const db = drizzle(controlDb, { schema: control });
  const now = new Date();
  const claimId = crypto.randomUUID();
  const [, claimedRows] = await db.batch([
    db
      .update(control.pushInstallationOwners)
      .set({ revokedAt: now, updatedAt: now })
      .where(
        and(
          eq(control.pushInstallationOwners.currentToken, params.currentToken),
          ne(control.pushInstallationOwners.deviceId, params.deviceId),
          isNull(control.pushInstallationOwners.revokedAt),
        ),
      ),
    db
      .insert(control.pushInstallationOwners)
      .values({
        deviceId: params.deviceId,
        ownerUserId: params.ownerUserId,
        currentToken: params.currentToken,
        claimId,
        revokedAt: null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: control.pushInstallationOwners.deviceId,
        set: {
          ownerUserId: params.ownerUserId,
          currentToken: params.currentToken,
          claimId,
          revokedAt: null,
          updatedAt: now,
        },
      })
      .returning(),
  ]);
  const [row] = claimedRows;
  if (!row) throw new Error("push installation claim was not persisted");
  return row;
}

export async function listPushInstallationOwners(
  controlDb: ControlDatabase,
  deviceIds: readonly string[],
): Promise<PushInstallationOwnerRow[]> {
  const uniqueIds = [...new Set(deviceIds)];
  if (uniqueIds.length === 0) return [];
  const db = drizzle(controlDb, { schema: control });
  return db
    .select()
    .from(control.pushInstallationOwners)
    .where(inArray(control.pushInstallationOwners.deviceId, uniqueIds));
}

export async function revokeOwnedPushInstallation(
  controlDb: ControlDatabase,
  ownerUserId: string,
  claim: Pick<
    PushInstallationOwnerRow,
    "deviceId" | "currentToken" | "claimId"
  >,
): Promise<boolean> {
  const db = drizzle(controlDb, { schema: control });
  const now = new Date();
  const revoked = await db
    .update(control.pushInstallationOwners)
    .set({ revokedAt: now, updatedAt: now })
    .where(
      and(
        eq(control.pushInstallationOwners.ownerUserId, ownerUserId),
        eq(control.pushInstallationOwners.deviceId, claim.deviceId),
        eq(control.pushInstallationOwners.currentToken, claim.currentToken),
        eq(control.pushInstallationOwners.claimId, claim.claimId),
        isNull(control.pushInstallationOwners.revokedAt),
      ),
    )
    .returning({ deviceId: control.pushInstallationOwners.deviceId });
  return revoked.length > 0;
}
