import {
  CanonicalEntityChangeSchema,
  SYNC_PRIMARY_KEYS,
  SyncEntityRefSchema,
  SyncGenerationSchema,
  SYNC_PROTOCOL_VERSION,
  entityColumnForProperty,
  type CanonicalEntityChange,
  type SyncEntityName,
  type SyncEntityRef,
} from "@liaoran/shared";
import type { PostgresSql } from "../db/postgres";
import { buildEntitySelectByKeyStatement } from "./entity-sql";
export const MAX_SERVER_CANONICAL_PAYLOAD_BYTES = 1_500_000;
const HISTORY_HORIZON_MS = 45 * 24 * 60 * 60 * 1000;
const HISTORY_PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000;
export class EntityStateTooLargeError extends Error {
  override readonly name = "EntityStateTooLargeError";
}
export function assertCanonicalSize(value: unknown): void {
  if (
    new TextEncoder().encode(JSON.stringify(value)).byteLength >
    MAX_SERVER_CANONICAL_PAYLOAD_BYTES
  )
    throw new EntityStateTooLargeError(
      "Canonical entity exceeds 1500000 bytes",
    );
}
export async function first<Row extends Record<string, unknown>>(
  sql: PostgresSql,
  statement: string,
  ...params: unknown[]
): Promise<Row | null> {
  return (await sql.exec<Row>(statement, ...params))[0] ?? null;
}

export async function getEntitySyncHead(sql: PostgresSql): Promise<number> {
  const head =
    (
      await first<{ head_position: number }>(
        sql,
        "SELECT head_position FROM sync_tenant_state",
      )
    )?.head_position ?? 0;
  if (!Number.isSafeInteger(head) || head < 0)
    throw new Error("Invalid sync head");
  return head;
}
export async function setEntitySyncHead(
  sql: PostgresSql,
  head: number,
): Promise<void> {
  if (!Number.isSafeInteger(head) || head < 0)
    throw new Error("Invalid sync head");
  await sql.exec(
    `INSERT INTO sync_tenant_state (protocol_version, generation, head_position) VALUES ($1, $2, $3)
     ON CONFLICT (tenant_key) DO UPDATE SET head_position = excluded.head_position`,
    Number(SYNC_PROTOCOL_VERSION),
    crypto.randomUUID().replaceAll("-", ""),
    head,
  );
}
export async function readOrCreateSyncGeneration(
  sql: PostgresSql,
): Promise<string> {
  let state = await first<{ generation: string }>(
    sql,
    "SELECT generation FROM sync_tenant_state",
  );
  if (!state) {
    await sql.exec(
      `INSERT INTO sync_tenant_state (protocol_version, generation) VALUES ($1, $2)
      ON CONFLICT (tenant_key) DO NOTHING`,
      Number(SYNC_PROTOCOL_VERSION),
      crypto.randomUUID().replaceAll("-", ""),
    );
    state = await first<{ generation: string }>(
      sql,
      "SELECT generation FROM sync_tenant_state",
    );
  }
  return SyncGenerationSchema.parse(state?.generation);
}
/** Watermark shared by native delta and Agent readers. */
export async function readSyncHistoryPrunedThrough(
  sql: PostgresSql,
): Promise<number> {
  const floor =
    (
      await first<{ retained_after: number }>(
        sql,
        "SELECT retained_after FROM sync_tenant_state",
      )
    )?.retained_after ?? 0;
  if (!Number.isSafeInteger(floor) || floor < 0)
    throw new Error("Invalid sync history floor");
  return floor;
}
/** Prune a bounded historical prefix without removing durable mutation receipts. */
export async function pruneSyncHistory(
  sql: PostgresSql,
  options: { now?: Date; horizonMs?: number; limit?: number } = {},
): Promise<{ pruned: number; prunedThrough: number }> {
  const now = options.now ?? new Date();
  const cutoff = new Date(
    now.getTime() - (options.horizonMs ?? HISTORY_HORIZON_MS),
  ).toISOString();
  const head = await getEntitySyncHead(sql);
  const before = await readSyncHistoryPrunedThrough(sql);
  const candidates = await sql.exec<{ position: number }>(
    `SELECT position FROM sync_entity_changes WHERE recorded_at < $1 AND position < $2
     ORDER BY position ASC LIMIT $3`,
    cutoff,
    head,
    Math.max(1, Math.min(options.limit ?? 500, 2000)),
  );
  if (candidates.length === 0) return { pruned: 0, prunedThrough: before };
  await sql.exec(
    "DELETE FROM sync_entity_changes WHERE position = ANY($1::bigint[])",
    candidates.map((row) => row.position),
  );
  const prunedThrough = Math.max(before, candidates.at(-1)!.position);
  await sql.exec(
    "UPDATE sync_tenant_state SET retained_after = $1, head_position = $2",
    prunedThrough,
    head,
  );
  return { pruned: candidates.length, prunedThrough };
}
export async function maybePruneHistory(sql: PostgresSql): Promise<void> {
  const now = new Date();
  const state = await first<{ last_pruned_at: string | null }>(
    sql,
    "SELECT last_pruned_at FROM sync_tenant_state",
  );
  const last = Date.parse(state?.last_pruned_at ?? "");
  if (
    Number.isFinite(last) &&
    now.getTime() - last < HISTORY_PRUNE_INTERVAL_MS
  )
    return;
  const pruned = await pruneSyncHistory(sql, { now, limit: 2000 });
  // If a full batch was removed, continue on the next pull. A once-per-day
  // fixed 500-row deletion would allow busy tenants' old history to grow forever.
  if (pruned.pruned < 2000) {
    await sql.exec(
      "UPDATE sync_tenant_state SET last_pruned_at = $1",
      now.toISOString(),
    );
  }
}

export async function readCanonicalRow(
  sql: PostgresSql,
  entity: SyncEntityName,
  key: readonly string[],
) {
  const statement = buildEntitySelectByKeyStatement(entity, key);
  return await first<Record<string, unknown>>(
    sql,
    statement.sql,
    ...statement.params,
  );
}
export async function readEntityChange(
  sql: PostgresSql,
  ref: SyncEntityRef,
): Promise<CanonicalEntityChange> {
  const row = await readCanonicalRow(sql, ref.entity, ref.key);
  return CanonicalEntityChangeSchema.parse(
    row
      ? { op: "put", entity: ref.entity, row }
      : { op: "delete", entity: ref.entity, key: ref.key },
  );
}
export function entityRefFromRow(
  entity: SyncEntityName,
  row: Record<string, unknown>,
): SyncEntityRef {
  const key = SYNC_PRIMARY_KEYS[entity].map((property) => {
    const column = entityColumnForProperty(entity, property);
    const value = row[property] ?? row[column];
    if (typeof value !== "string")
      throw new Error(
        `Entity writer must RETURNING ${column} for ${entity}`,
      );
    return value;
  });
  return SyncEntityRefSchema.parse({ entity, key });
}
