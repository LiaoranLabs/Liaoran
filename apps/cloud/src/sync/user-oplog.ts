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
import { getD1Manager, type D1Manager } from "../lib/d1-manager";
import { getUserDbBinding } from "../lib/user-db";
import { assertSyncSqlAllowed, SyncSqlValidationError } from "../lib/sync-sql";

type DurableSql = SqlStorage;
const DEFAULT_HOT_RETENTION_TAIL = 1000;
const FLUSHED_SEQ_META_KEY = "flushed_seq";
const HEAD_HASH_META_KEY = "head_hash";
const ARCHIVE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS user_oplog_archive (
    seq INTEGER PRIMARY KEY,
    op_id TEXT NOT NULL UNIQUE,
    client_id TEXT NOT NULL,
    entity TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    payload TEXT,
    payload_hash TEXT NOT NULL,
    parent_hash TEXT NOT NULL,
    hash TEXT NOT NULL,
    hlc TEXT NOT NULL,
    applied INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    archived_at TEXT NOT NULL
  )
`;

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
  return Math.max(getHotOplogHead(sql), getUserOplogFlushedSeq(sql));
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

export function getUserOplogFlushedSeq(sql: DurableSql): number {
  return getSyncMetaNumber(sql, FLUSHED_SEQ_META_KEY);
}

export async function flushUserOpsToArchive(params: {
  sql: DurableSql;
  env: Env;
  userId: string;
  retentionTail?: number;
}): Promise<{ archivedThroughSeq: number; deletedThroughSeq: number }> {
  const retentionTail = params.retentionTail ?? DEFAULT_HOT_RETENTION_TAIL;
  const { d1, databaseId } = await getArchiveBinding(params);
  await ensureArchiveTable(d1, databaseId);

  const flushedSeq = getUserOplogFlushedSeq(params.sql);
  const hotHead = getHotOplogHead(params.sql);
  const ops = listHotOpsInRange(params.sql, flushedSeq, hotHead);
  await insertArchivedOps({ d1, databaseId, ops });

  const archivedThroughSeq =
    ops.length === 0
      ? flushedSeq
      : await getArchivedMaxSeq({ d1, databaseId, throughSeq: hotHead });

  if (archivedThroughSeq >= hotHead) {
    setSyncMetaNumber(params.sql, FLUSHED_SEQ_META_KEY, hotHead);
  }

  const deletedThroughSeq = Math.max(0, archivedThroughSeq - retentionTail);
  deleteHotOpsThrough(params.sql, deletedThroughSeq);

  return { archivedThroughSeq, deletedThroughSeq };
}

export async function listUserOpsSinceWithArchive(params: {
  sql: DurableSql;
  env: Env;
  userId: string;
  since: number;
}): Promise<SequencedSyncOp[]> {
  ensureUserOplogTables(params.sql);

  const hotFloor = getHotOplogFloor(params.sql);
  if (hotFloor === 0) {
    const { d1, databaseId } = await getArchiveBinding(params);
    await ensureArchiveTable(d1, databaseId);
    return listArchivedOpsAfter({
      d1,
      databaseId,
      since: params.since,
      beforeSeq: Number.MAX_SAFE_INTEGER,
    });
  }

  let archiveOps: SequencedSyncOp[] = [];
  if (params.since < hotFloor - 1) {
    const { d1, databaseId } = await getArchiveBinding(params);
    await ensureArchiveTable(d1, databaseId);
    archiveOps = await listArchivedOpsAfter({
      d1,
      databaseId,
      since: params.since,
      beforeSeq: hotFloor,
    });
  }

  const hotOps = listUserOpsSince(params.sql, Math.max(params.since, hotFloor - 1));
  return [...archiveOps, ...hotOps].sort((a, b) => a.seq - b.seq);
}

export async function ingestUserOp(params: {
  sql: DurableSql;
  env: Env;
  userId: string;
  op: ClientSyncOp;
}): Promise<AppliedUserOp> {
  const { sql, env, userId } = params;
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

  const result = await applyUserOp({ env, userId, op });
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

function getSyncMetaNumber(sql: DurableSql, key: string): number {
  const parsed = Number.parseInt(getSyncMeta(sql, key) || "0", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function setSyncMetaNumber(sql: DurableSql, key: string, value: number): void {
  setSyncMeta(sql, key, String(value));
}

function listHotOpsInRange(
  sql: DurableSql,
  afterSeq: number,
  throughSeq: number,
): SequencedSyncOp[] {
  ensureUserOplogTables(sql);
  const rows = [
    ...sql.exec<OplogRow>(
      `SELECT seq, op_id, client_id, entity, entity_id, kind, payload, payload_hash, parent_hash, hash, hlc, applied, created_at
       FROM user_oplog
       WHERE seq > ? AND seq <= ?
       ORDER BY seq ASC`,
      afterSeq,
      throughSeq,
    ),
  ];
  return rows.map(rowToSequencedOp);
}

function getHotOplogHead(sql: DurableSql): number {
  ensureUserOplogTables(sql);
  const rows = [
    ...sql.exec<{ head: number }>(
      "SELECT COALESCE(MAX(seq), 0) AS head FROM user_oplog",
    ),
  ];
  return rows[0]?.head ?? 0;
}

function getHotOplogFloor(sql: DurableSql): number {
  ensureUserOplogTables(sql);
  const rows = [
    ...sql.exec<{ floor: number }>(
      "SELECT COALESCE(MIN(seq), 0) AS floor FROM user_oplog",
    ),
  ];
  return rows[0]?.floor ?? 0;
}

function deleteHotOpsThrough(sql: DurableSql, throughSeq: number): void {
  if (throughSeq <= 0) return;
  ensureUserOplogTables(sql);
  sql.exec("DELETE FROM user_oplog WHERE seq <= ?", throughSeq);
}

async function getArchiveBinding(params: {
  env: Env;
  userId: string;
}): Promise<{ d1: D1Manager; databaseId: string }> {
  const d1 = getD1Manager(params.env, { bypassUserOpLog: true });
  const { databaseId } = await getUserDbBinding(
    params.userId,
    params.env.liaoran_control,
    d1,
  );
  return { d1, databaseId };
}

async function ensureArchiveTable(
  d1: D1Manager,
  databaseId: string,
): Promise<void> {
  await d1.query(databaseId, ARCHIVE_TABLE_SQL);
  await ensureD1Column(d1, databaseId, "payload_hash", "payload_hash TEXT");
  await ensureD1Column(d1, databaseId, "parent_hash", "parent_hash TEXT");
  await ensureD1Column(d1, databaseId, "hash", "hash TEXT");
}

async function ensureD1Column(
  d1: D1Manager,
  databaseId: string,
  column: string,
  definition: string,
): Promise<void> {
  const { rows } = await d1.query(databaseId, "PRAGMA table_info(user_oplog_archive)");
  if (rows.some((row) => String(row[1]) === column)) return;
  await d1.query(databaseId, `ALTER TABLE user_oplog_archive ADD COLUMN ${definition}`);
}

async function insertArchivedOps(params: {
  d1: D1Manager;
  databaseId: string;
  ops: SequencedSyncOp[];
}): Promise<void> {
  const archivedAt = new Date().toISOString();
  for (const op of params.ops) {
    await params.d1.query(
      params.databaseId,
      `INSERT OR IGNORE INTO user_oplog_archive
        (seq, op_id, client_id, entity, entity_id, kind, payload, payload_hash, parent_hash, hash, hlc, applied, created_at, archived_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        op.seq,
        op.opId,
        op.clientId,
        op.entity,
        op.entityId,
        op.kind,
        JSON.stringify(op.payload ?? {}),
        op.payloadHash,
        op.parentHash,
        op.hash,
        op.hlc ?? "",
        op.applied ? 1 : 0,
        Date.parse(op.createdAt),
        archivedAt,
      ],
    );
  }
}

async function getArchivedMaxSeq(params: {
  d1: D1Manager;
  databaseId: string;
  throughSeq: number;
}): Promise<number> {
  const { rows } = await params.d1.query(
    params.databaseId,
    "SELECT COALESCE(MAX(seq), 0) AS max_seq FROM user_oplog_archive WHERE seq <= ?",
    [params.throughSeq],
  );
  const raw = rows[0]?.[0];
  const parsed =
    typeof raw === "number" ? raw : Number.parseInt(String(raw ?? "0"), 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function listArchivedOpsAfter(params: {
  d1: D1Manager;
  databaseId: string;
  since: number;
  beforeSeq: number;
}): Promise<SequencedSyncOp[]> {
  if (params.beforeSeq <= params.since + 1) return [];
  const { rows } = await params.d1.query(
    params.databaseId,
    `SELECT seq, op_id, client_id, entity, entity_id, kind, payload, payload_hash, parent_hash, hash, hlc, applied, created_at
     FROM user_oplog_archive
     WHERE seq > ? AND seq < ?
     ORDER BY seq ASC`,
    [params.since, params.beforeSeq],
  );
  return rows.map((row) =>
    rowToSequencedOp({
      seq: Number(row[0]),
      op_id: String(row[1]),
      client_id: String(row[2]),
      entity: String(row[3]),
      entity_id: String(row[4]),
      kind: String(row[5]),
      payload: row[6] == null ? null : String(row[6]),
      payload_hash: String(row[7]),
      parent_hash: String(row[8]),
      hash: String(row[9]),
      hlc: String(row[10]),
      applied: Number(row[11]),
      created_at: Number(row[12]),
    } satisfies OplogRow),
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

async function applyUserOp(params: {
  env: Env;
  userId: string;
  op: ClientSyncOp;
}): Promise<unknown> {
  return applySqlOp(params.env, params.userId, params.op.payload.statements);
}

async function applySqlOp(
  env: Env,
  userId: string,
  statements: Array<{
    sql: string;
    params: Array<string | number | boolean | null>;
  }>,
): Promise<{ statements: number; rows: unknown[][] }> {
  const d1 = getD1Manager(env, { bypassUserOpLog: true });
  const { databaseId } = await getUserDbBinding(
    userId,
    env.liaoran_control,
    d1,
  );
  const rows: unknown[][] = [];
  for (const statement of statements) {
    assertSyncSqlAllowed(statement.sql);
    const result = await d1.query(databaseId, statement.sql, statement.params);
    rows.push(...result.rows);
  }
  return { statements: statements.length, rows };
}
