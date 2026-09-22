import type { SyncEntityName } from "@liaoran/shared";
import type { PostgresSql } from "../db/postgres";

export interface EntityChangeRow extends Record<string, unknown> {
  position: number;
  entity: string;
  record_id: string;
  change_kind: "insert" | "update" | "delete";
  document: Record<string, unknown>;
  source_client_id: string | null;
  mutation_id: string | null;
  recorded_at: string;
}

/** Bounded storage adapter: fetch lengths before buffering JSON payloads. */
export async function readEntityChangePage(
  sql: PostgresSql,
  options: {
    since: number;
    head?: number;
    entity?: SyncEntityName;
    excludeRecordId?: string;
    maxRows?: number;
    maxBytes?: number;
  },
): Promise<{ rows: EntityChangeRow[]; hasMore: boolean }> {
  if (
    !Number.isSafeInteger(options.since) ||
    options.since < 0 ||
    (options.head !== undefined &&
      (!Number.isSafeInteger(options.head) || options.head < 0))
  )
    throw new Error("Invalid entity change cursor");
  const maxRows = Math.max(1, Math.min(options.maxRows ?? 500, 2000));
  const maxBytes = Math.max(
    1,
    Math.min(options.maxBytes ?? 1_000_000, 4_000_000),
  );
  const params: unknown[] = [options.since];
  const predicates = ["position > $1"];
  if (options.head !== undefined) {
    params.push(options.head);
    predicates.push(`position <= $${params.length}`);
  }
  if (options.entity !== undefined) {
    params.push(options.entity);
    predicates.push(`entity = $${params.length}`);
  }
  if (options.excludeRecordId !== undefined) {
    params.push(options.excludeRecordId);
    predicates.push(`record_id <> $${params.length}`);
  }
  params.push(maxRows + 1);
  const candidates = await sql.exec<{ position: number; bytes: number }>(
    `SELECT position, octet_length(document::text) + octet_length(record_id) + 512 AS bytes FROM sync_entity_changes
     WHERE ${predicates.join(" AND ")} ORDER BY position ASC LIMIT $${params.length}`,
    ...params,
  );
  const ids: number[] = [];
  let bytes = 0;
  for (const row of candidates) {
    if (!Number.isSafeInteger(row.position) || row.position < 0)
      throw new Error("Unsafe entity change position");
    if (row.bytes > 1_600_000)
      throw new Error("Stored change exceeds the entity size limit");
    if (
      ids.length >= maxRows ||
      (ids.length > 0 && bytes + row.bytes > maxBytes)
    )
      break;
    ids.push(row.position);
    bytes += row.bytes;
  }
  if (!ids.length) return { rows: [], hasMore: false };
  const rows = await sql.exec<EntityChangeRow>(
    `SELECT position, entity, record_id, change_kind, document, source_client_id, mutation_id, recorded_at
     FROM sync_entity_changes WHERE position = ANY($1::bigint[]) ORDER BY position ASC`,
    ids,
  );
  return { rows, hasMore: candidates.length > ids.length };
}
