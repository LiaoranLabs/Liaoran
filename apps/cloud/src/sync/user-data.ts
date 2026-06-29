import {
  buildSequencedSyncOp,
  ClientSyncOpSchema,
  GENESIS_SYNC_HASH,
  SyncHashSchema,
  type ClientSyncOp,
  SequencedSyncOpSchema,
  type SequencedSyncOp,
  verifyClientSyncOpPayloadHash,
} from "@liaoran/shared";
import { assertSyncSqlAllowed, SyncSqlValidationError } from "../lib/sync-sql";

type DurableSql = SqlStorage;
const HEAD_HASH_META_KEY = "head_hash";

export interface AppliedUserOp {
  op: SequencedSyncOp;
  result: unknown;
}

interface OplogRow {
  [key: string]: SqlStorageValue;
  seq: number;
  op_id: string;
  client_id: string;
  entity: string;
  entity_id: string;
  kind: string;
  payload: string | null;
  payload_hash: string;
  parent_hash: string;
  hash: string;
  hlc: string;
  applied: number;
  created_at: number;
}

function ensureDurableSqlColumn(
  sql: DurableSql,
  table: string,
  column: string,
  definition: string,
): void {
  const columns = [...sql.exec<{ name: string }>(`PRAGMA table_info(${table})`)];
  if (columns.some((row) => row.name === column)) return;
  sql.exec(`ALTER TABLE ${table} ADD COLUMN ${definition}`);
}

// The oplog schema is fixed for the DO's lifetime, but nearly every
// helper calls ensureUserOplogTables defensively so it can run in
// isolation (and in tests). Guard the DDL behind a per-SqlStorage flag
// so only the first call per DO instance does the CREATE/PRAGMA/ALTER
// work; later calls are a WeakSet lookup.
const ensuredTables = new WeakSet<DurableSql>();

export function ensureUserOplogTables(sql: DurableSql): void {
  if (ensuredTables.has(sql)) return;
  sql.exec(`
    CREATE TABLE IF NOT EXISTS user_oplog (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      op_id TEXT NOT NULL UNIQUE,
      client_id TEXT NOT NULL,
      entity TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      payload TEXT,
      payload_hash TEXT NOT NULL DEFAULT '',
      parent_hash TEXT NOT NULL DEFAULT '',
      hash TEXT NOT NULL DEFAULT '',
      hlc TEXT NOT NULL,
      applied INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    )
  `);
  ensureDurableSqlColumn(
    sql,
    "user_oplog",
    "payload_hash",
    "payload_hash TEXT NOT NULL DEFAULT ''",
  );
  ensureDurableSqlColumn(
    sql,
    "user_oplog",
    "parent_hash",
    "parent_hash TEXT NOT NULL DEFAULT ''",
  );
  ensureDurableSqlColumn(
    sql,
    "user_oplog",
    "hash",
    "hash TEXT NOT NULL DEFAULT ''",
  );
  sql.exec(`
    CREATE TABLE IF NOT EXISTS sync_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `);
  ensuredTables.add(sql);
}

export function getUserOplogHead(sql: DurableSql): number {
  ensureUserOplogTables(sql);
  const rows = [
    ...sql.exec<{ head: number }>(
      "SELECT COALESCE(MAX(seq), 0) AS head FROM user_oplog",
    ),
  ];
  return rows[0]?.head ?? 0;
}

export function getUserOplogHeadHash(sql: DurableSql): string {
  ensureUserOplogTables(sql);
  const rows = [
    ...sql.exec<{ hash: string }>(
      "SELECT hash FROM user_oplog ORDER BY seq DESC LIMIT 1",
    ),
  ];
  const hotHash = rows[0]?.hash;
  if (SyncHashSchema.safeParse(hotHash).success) return hotHash;
  const storedHash = getSyncMeta(sql, HEAD_HASH_META_KEY);
  if (SyncHashSchema.safeParse(storedHash).success) return storedHash;
  return GENESIS_SYNC_HASH;
}

export function listUserOpsSince(
  sql: DurableSql,
  since: number,
): SequencedSyncOp[] {
  ensureUserOplogTables(sql);
  const rows = [
    ...sql.exec<OplogRow>(
      `SELECT seq, op_id, client_id, entity, entity_id, kind, payload, payload_hash, parent_hash, hash, hlc, applied, created_at
       FROM user_oplog
       WHERE seq > ?
       ORDER BY seq ASC`,
      since,
    ),
  ];
  return rows.map(rowToSequencedOp);
}

export async function checkpointUserOps(params: {
  sql: DurableSql;
  env: Env;
  userId: string;
  retentionTail?: number;
}): Promise<{ checkpointSeq: number; deletedThroughSeq: number }> {
  const head = getUserOplogHead(params.sql);
  return { checkpointSeq: head, deletedThroughSeq: 0 };
}

export async function listUserOpsSinceFromUserData(params: {
  sql: DurableSql;
  env: Env;
  userId: string;
  since: number;
}): Promise<SequencedSyncOp[]> {
  ensureUserOplogTables(params.sql);
  return listUserOpsSince(params.sql, params.since);
}

export async function ingestUserOp(params: {
  sql: DurableSql;
  env: Env;
  userId: string;
  op: ClientSyncOp;
}): Promise<AppliedUserOp> {
  const { sql } = params;
  const op = ClientSyncOpSchema.parse(params.op);
  ensureUserOplogTables(sql);
  try {
    await verifyClientSyncOpPayloadHash(op);
  } catch (err) {
    throw new SyncSqlValidationError(
      err instanceof Error ? err.message : String(err),
    );
  }

  const existing = findOpById(sql, op.opId);
  if (existing) {
    return { op: existing, result: { deduped: true } };
  }

  const result = await applySqlOp(sql, op.payload.statements);
  const createdAtMs = Date.parse(op.createdAt);
  const createdAt = Number.isFinite(createdAtMs) ? createdAtMs : Date.now();
  const seq = getUserOplogHead(sql) + 1;
  const sequenced = await buildSequencedSyncOp({
    op,
    seq,
    parentHash: getUserOplogHeadHash(sql),
    applied: true,
  });
  sql.exec(
    `INSERT INTO user_oplog
      (seq, op_id, client_id, entity, entity_id, kind, payload, payload_hash, parent_hash, hash, hlc, applied, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    sequenced.seq,
    sequenced.opId,
    sequenced.clientId,
    sequenced.entity,
    sequenced.entityId,
    sequenced.kind,
    JSON.stringify(sequenced.payload ?? {}),
    sequenced.payloadHash,
    sequenced.parentHash,
    sequenced.hash,
    sequenced.hlc ?? "",
    createdAt,
  );
  setSyncMeta(sql, HEAD_HASH_META_KEY, sequenced.hash);

  return { op: sequenced, result };
}

function findOpById(sql: DurableSql, opId: string): SequencedSyncOp | null {
  const rows = [
    ...sql.exec<OplogRow>(
      `SELECT seq, op_id, client_id, entity, entity_id, kind, payload, payload_hash, parent_hash, hash, hlc, applied, created_at
       FROM user_oplog
       WHERE op_id = ?
       LIMIT 1`,
      opId,
    ),
  ];
  return rows[0] ? rowToSequencedOp(rows[0]) : null;
}

function getSyncMeta(sql: DurableSql, key: string): string {
  ensureUserOplogTables(sql);
  const rows = [
    ...sql.exec<{ value: string }>(
      "SELECT value FROM sync_meta WHERE key = ? LIMIT 1",
      key,
    ),
  ];
  return rows[0]?.value ?? "";
}

function setSyncMeta(sql: DurableSql, key: string, value: string): void {
  ensureUserOplogTables(sql);
  sql.exec(
    `INSERT INTO sync_meta (key, value)
     VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    key,
    value,
  );
}

function rowToSequencedOp(row: OplogRow): SequencedSyncOp {
  return SequencedSyncOpSchema.parse({
    seq: row.seq,
    opId: row.op_id,
    clientId: row.client_id,
    entity: row.entity,
    entityId: row.entity_id,
    kind: row.kind,
    payload: row.payload ? JSON.parse(row.payload) : {},
    payloadHash: row.payload_hash,
    parentHash: row.parent_hash,
    hash: row.hash,
    ...(row.hlc ? { hlc: row.hlc } : {}),
    createdAt: new Date(row.created_at).toISOString(),
    applied: row.applied === 1,
  });
}

async function applySqlOp(
  durableSql: DurableSql,
  statements: Array<{
    sql: string;
    params: Array<string | number | boolean | null>;
  }>,
): Promise<{ statements: number; rows: unknown[][] }> {
  const rows: unknown[][] = [];
  for (const statement of statements) {
    assertSyncSqlAllowed(statement.sql);
    const cursor = durableSql.exec(statement.sql, ...statement.params);
    for (const row of cursor) {
      rows.push(Object.values(row as Record<string, unknown>));
    }
  }
  return { statements: statements.length, rows };
}
