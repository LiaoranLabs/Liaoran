import type { PushPlatform } from "@liaoran/shared";
import { PostgresStore, type PostgresBinding } from "../lib/postgres";

const MAX_ACTIVE_TOKENS_PER_USER = 20;
const TOKEN_COLUMNS = `id, token, platform, device_id AS "deviceId",
  claim_id AS "claimId", app_version AS "appVersion",
  last_seen_at AS "lastSeenAt", revoked_at AS "revokedAt",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

export type DevicePushTokenRow = {
  id: string;
  token: string;
  platform: PushPlatform;
  deviceId: string;
  claimId: string;
  appVersion: string | null;
  lastSeenAt: string;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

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

function serializeToken(row: DevicePushTokenRow): DevicePushTokenRow {
  return {
    ...row,
    lastSeenAt: new Date(row.lastSeenAt).toISOString(),
    revokedAt: row.revokedAt ? new Date(row.revokedAt).toISOString() : null,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

export function redactPushToken(token: string): string {
  return `${token.slice(0, 12)}…`;
}

export async function registerDevicePushToken(
  binding: PostgresBinding,
  userId: string,
  params: RegisterDevicePushTokenParams,
): Promise<DevicePushTokenRow> {
  const store = new PostgresStore(binding);
  return store.transaction(async () => {
    // Serialize only conflicting installations, tokens, and per-user caps.
    // Acquire these advisory locks in a stable order across registrations.
    const keys = [
      `push:device:${params.deviceId}`,
      `push:token:${params.token}`,
      `push:user:${userId}`,
    ].sort();
    for (const key of keys) {
      await store.sql.exec(
        "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
        key,
      );
    }
    await store.sql.exec(
      `UPDATE push_installations
       SET revoked_at = clock_timestamp(), updated_at = clock_timestamp()
       WHERE token = $1 AND device_id <> $2 AND revoked_at IS NULL`,
      params.token,
      params.deviceId,
    );
    const [row] = await store.sql.exec<DevicePushTokenRow>(
      `INSERT INTO push_installations
         (id, device_id, owner_user_id, token, platform, app_version,
          claim_id, last_seen_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7,
               clock_timestamp(), clock_timestamp(), clock_timestamp())
       ON CONFLICT (device_id) DO UPDATE SET
         owner_user_id = excluded.owner_user_id,
         token = excluded.token,
         platform = excluded.platform,
         app_version = excluded.app_version,
         claim_id = excluded.claim_id,
         last_seen_at = excluded.last_seen_at,
         revoked_at = NULL,
         updated_at = excluded.updated_at
       RETURNING ${TOKEN_COLUMNS}`,
      crypto.randomUUID(),
      params.deviceId,
      userId,
      params.token,
      params.platform,
      params.appVersion ?? null,
      crypto.randomUUID(),
    );
    if (!row) throw new Error("push installation was not persisted");
    await store.sql.exec(
      `UPDATE push_installations
       SET revoked_at = clock_timestamp(), updated_at = clock_timestamp()
       WHERE device_id IN (
         SELECT device_id FROM push_installations
         WHERE owner_user_id = $1 AND revoked_at IS NULL
         ORDER BY last_seen_at DESC, device_id
         OFFSET $2
       ) AND owner_user_id = $1 AND revoked_at IS NULL`,
      userId,
      MAX_ACTIVE_TOKENS_PER_USER,
    );
    return serializeToken(row);
  });
}

export async function listActiveDevicePushTokens(
  binding: PostgresBinding,
  userId: string,
): Promise<DevicePushTokenRow[]> {
  const rows = await new PostgresStore(binding).sql.exec<DevicePushTokenRow>(
    `SELECT ${TOKEN_COLUMNS} FROM push_installations
     WHERE owner_user_id = $1 AND revoked_at IS NULL
     ORDER BY last_seen_at DESC, device_id`,
    userId,
  );
  return rows.map(serializeToken);
}

export async function revokeDevicePushToken(
  binding: PostgresBinding,
  userId: string,
  claim: DevicePushTokenClaim,
): Promise<boolean> {
  const rows = await new PostgresStore(binding).sql.exec(
    `UPDATE push_installations
     SET revoked_at = clock_timestamp(), updated_at = clock_timestamp()
     WHERE owner_user_id = $1 AND device_id = $2
       AND token = $3 AND claim_id = $4 AND revoked_at IS NULL
     RETURNING device_id`,
    userId,
    claim.deviceId,
    claim.token,
    claim.claimId,
  );
  return rows.length > 0;
}
