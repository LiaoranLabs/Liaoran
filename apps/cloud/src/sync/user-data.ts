import {
  buildClientSyncOp,
  buildSequencedSyncOp,
  canonicalizeInsertStatement,
  ClientSyncOpSchema,
  GENESIS_SYNC_HASH,
  hashSyncPayload,
  SyncHashSchema,
  type ClientSyncOp,
  SequencedSyncOpSchema,
  type SequencedSyncOp,
  type SqlExecSyncPayload,
  type SqlParam,
  type SqlStatementSyncPayload,
  type SyncBootstrapTable,
  SYNC_PRIMARY_KEYS,
  upsertClause,
  verifyClientSyncOpPayloadHash,
} from "@liaoran/shared";
import {
  analyzeSyncSql,
  assertDoesNotWriteSyncMetadata,
  assertSyncSqlAnalysisAllowed,
  assertSyncSqlAllowed,
  SyncSqlValidationError,
} from "../lib/sync-sql";
import {
  interpolateSqlForLog,
  traceSqlStorageExecution,
} from "../lib/sql-log";
import { errorMessage, log } from "../lib/log";

type DurableSql = SqlStorage;
const HEAD_HASH_META_KEY = "head_hash";
const HEAD_SEQ_META_KEY = "head_seq";
const DELETED_THROUGH_SEQ_META_KEY = "deleted_through_seq";
const DEFAULT_USER_OPLOG_RETENTION_TAIL = 500;
const DEFAULT_SYNC_PULL_MAX_DIFF_OPS = 500;
const LEGACY_AGENT_TASK_PARENT_SQL =
  /^update\s+"?tasks"?\s+set\s+(.+?)\s+where\s+"?tasks"?\."?id"?\s*=\s*\(\s*select\s+"?agent_tasks"?\."?task_id"?\s+from\s+"?agent_tasks"?\s+where\s+"?agent_tasks"?\."?id"?\s*=\s*\?\s*\)$/i;
export interface AppliedUserOp {
  op: SequencedSyncOp;
  result: unknown;
}

export interface AppliedCloudSqlMutation {
  op: SequencedSyncOp | null;
  result: { statements: number; rows: unknown[][] };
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
  return Math.max(rows[0]?.head ?? 0, getSyncMetaNumber(sql, HEAD_SEQ_META_KEY));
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

export function getUserOplogDeletedThrough(sql: DurableSql): number {
  ensureUserOplogTables(sql);
  const stored = getSyncMetaNumber(sql, DELETED_THROUGH_SEQ_META_KEY);
  const rows = [
    ...sql.exec<{ minSeq: number | null }>(
      "SELECT MIN(seq) AS minSeq FROM user_oplog",
    ),
  ];
  const head = getUserOplogHead(sql);
  const minSeq = rows[0]?.minSeq ?? null;
  if (minSeq == null) return Math.max(stored, head);
  // seq starts at 1, so minSeq - 1 is already >= 0.
  return Math.max(stored, minSeq - 1);
}

// Every read path needs the oplog tables present and any legacy
// non-portable rows repaired. Run this once at the request boundary
// rather than inside each accessor (repair is a full-table scan).
export async function prepareUserOplog(sql: DurableSql): Promise<void> {
  ensureUserOplogTables(sql);
  await repairLegacyNonPortableOplog(sql);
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

export function countUserOpsSince(sql: DurableSql, since: number): number {
  ensureUserOplogTables(sql);
  const rows = [
    ...sql.exec<{ count: number }>(
      "SELECT COUNT(*) AS count FROM user_oplog WHERE seq > ?",
      since,
    ),
  ];
  return rows[0]?.count ?? 0;
}

export async function repairLegacyNonPortableOplog(
  sql: DurableSql,
): Promise<void> {
  ensureUserOplogTables(sql);
  const candidates = [
    ...sql.exec<OplogRow>(
      `SELECT seq, op_id, client_id, entity, entity_id, kind, payload, payload_hash, parent_hash, hash, hlc, applied, created_at
       FROM user_oplog
       WHERE payload LIKE '%agent_tasks%'
         OR (
           lower(coalesce(payload, '')) LIKE '%insert into%'
           AND lower(coalesce(payload, '')) NOT LIKE '%on conflict%'
         )
       ORDER BY seq ASC`,
    ),
  ];
  if (candidates.length === 0) return;

  const rewritten = new Map<number, ClientSyncOp>();
  for (const row of candidates) {
    const op = rowToSequencedOp(row);
    const statements: SqlStatementSyncPayload[] = [];
    let changed = false;
    for (const statement of op.payload.statements) {
      const legacyRewrite = rewriteLegacyAgentTaskParentStatement(sql, statement);
      // Both rewriters return their input object untouched when they have
      // nothing to do, so reference inequality means "changed".
      const next = canonicalizeInsertStatement(legacyRewrite ?? statement);
      statements.push(next);
      changed ||= next !== statement;
    }
    if (!changed) continue;
    rewritten.set(op.seq, await toClientOpWithPayload(op, { statements }));
  }
  if (rewritten.size === 0) return;

  const firstSeq = Math.min(...rewritten.keys());
  const rows = [
    ...sql.exec<OplogRow>(
      `SELECT seq, op_id, client_id, entity, entity_id, kind, payload, payload_hash, parent_hash, hash, hlc, applied, created_at
       FROM user_oplog
       WHERE seq >= ?
       ORDER BY seq ASC`,
      firstSeq,
    ),
  ];
  let parentHash = rows[0] ? rowToSequencedOp(rows[0]).parentHash : GENESIS_SYNC_HASH;
  let headHash = parentHash;
  for (const row of rows) {
    const existing = rowToSequencedOp(row);
    const clientOp =
      rewritten.get(existing.seq) ??
      (await toClientOpWithPayload(existing, existing.payload));
    const repaired = await buildSequencedSyncOp({
      op: clientOp,
      seq: existing.seq,
      parentHash,
      applied: existing.applied,
    });
    sql.exec(
      `UPDATE user_oplog
       SET payload = ?, payload_hash = ?, parent_hash = ?, hash = ?
       WHERE seq = ?`,
      JSON.stringify(repaired.payload ?? {}),
      repaired.payloadHash,
      repaired.parentHash,
      repaired.hash,
      repaired.seq,
    );
    parentHash = repaired.hash;
    headHash = repaired.hash;
  }
  setSyncMeta(sql, HEAD_HASH_META_KEY, headHash);
}

export async function checkpointUserOps(params: {
  sql: DurableSql;
  env: Env;
  userId: string;
  retentionTail?: number;
}): Promise<{ checkpointSeq: number; deletedThroughSeq: number }> {
  await prepareUserOplog(params.sql);
  const head = getUserOplogHead(params.sql);
  const headHash = getUserOplogHeadHash(params.sql);
  setSyncMeta(params.sql, HEAD_SEQ_META_KEY, String(head));
  setSyncMeta(params.sql, HEAD_HASH_META_KEY, headHash);

  const retentionTail =
    params.retentionTail ?? syncOplogRetentionTail(params.env);
  const requestedDeleteThrough = Math.max(0, head - retentionTail);
  const deletedThroughSeq = Math.max(
    getUserOplogDeletedThrough(params.sql),
    requestedDeleteThrough,
  );
  if (deletedThroughSeq > 0) {
    params.sql.exec(
      "DELETE FROM user_oplog WHERE seq <= ?",
      deletedThroughSeq,
    );
    setSyncMeta(
      params.sql,
      DELETED_THROUGH_SEQ_META_KEY,
      String(deletedThroughSeq),
    );
  }
  return { checkpointSeq: head, deletedThroughSeq };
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
  await repairLegacyNonPortableOplog(sql);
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

  const canonicalOp = await canonicalizeUserSqlOp(op);
  const result = await applySqlOp(sql, canonicalOp.payload.statements, {
    env: params.env,
    userId: params.userId,
    opId: canonicalOp.opId,
    clientId: canonicalOp.clientId,
  });
  const sequenced = await appendAppliedUserOp(sql, canonicalOp);

  return { op: sequenced, result };
}

export async function ingestCloudSqlMutation(params: {
  storage: DurableObjectStorage;
  sql: DurableSql;
  env: Env;
  userId: string;
  statement: SqlStatementSyncPayload;
}): Promise<AppliedCloudSqlMutation> {
  ensureUserOplogTables(params.sql);
  await repairLegacyNonPortableOplog(params.sql);
  const analysis = analyzeSyncSql(params.sql, params.statement);
  assertDoesNotWriteSyncMetadata(analysis);
  if (!analysis.syncMutationTable) {
    return {
      op: null,
      result: {
        statements: 1,
        rows: execRows(params.sql, params.statement, {
          env: params.env,
          userId: params.userId,
        }),
      },
    };
  }
  const canonicalTable = canonicalizableCloudMutationTable(analysis);
  if (canonicalTable && isInsertSql(params.statement.sql)) {
    return ingestCanonicalizedCloudSqlMutation({
      ...params,
      table: canonicalTable,
    });
  }

  try {
    assertSyncSqlAnalysisAllowed(analysis);
    const op = await buildClientSyncOp({
      opId: crypto.randomUUID(),
      clientId: "cloud",
      entity: "sql",
      entityId: "user-db",
      kind: "exec",
      payload: { statements: [params.statement] },
      createdAt: new Date().toISOString(),
    });
    const applied = await ingestUserOp({
      sql: params.sql,
      env: params.env,
      userId: params.userId,
      op,
    });
    return {
      op: applied.op,
      result: applied.result as { statements: number; rows: unknown[][] },
    };
  } catch (err) {
    if (!(err instanceof SyncSqlValidationError)) throw err;
    if (!canonicalTable) throw err;
    return ingestCanonicalizedCloudSqlMutation({
      ...params,
      table: canonicalTable,
    });
  }
}

async function appendAppliedUserOp(
  sql: DurableSql,
  op: ClientSyncOp,
): Promise<SequencedSyncOp> {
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
  setSyncMeta(sql, HEAD_SEQ_META_KEY, String(sequenced.seq));
  return sequenced;
}

async function ingestCanonicalizedCloudSqlMutation(params: {
  storage: DurableObjectStorage;
  sql: DurableSql;
  env: Env;
  userId: string;
  statement: SqlStatementSyncPayload;
  table: SyncBootstrapTable;
}): Promise<AppliedCloudSqlMutation> {
  return params.storage.transaction(async () => {
    const before = readSyncTableSnapshot(params.sql, params.table);
    const rows = execRows(params.sql, params.statement, {
      env: params.env,
      userId: params.userId,
    });
    const after = readSyncTableSnapshot(params.sql, params.table);
    const statements = diffSyncTable(params.table, before, after);
    const op =
      statements.length > 0
        ? await appendAppliedUserOp(
            params.sql,
            await buildClientSyncOp({
              opId: crypto.randomUUID(),
              clientId: "cloud",
              entity: "sql",
              entityId: "user-db",
              kind: "exec",
              payload: { statements },
              createdAt: new Date().toISOString(),
            }),
          )
        : null;
    return { op, result: { statements: 1, rows } };
  });
}

async function toClientOpWithPayload(
  op: Pick<
    SequencedSyncOp,
    "opId" | "clientId" | "entity" | "entityId" | "kind" | "hlc" | "createdAt"
  >,
  payload: SqlExecSyncPayload,
): Promise<ClientSyncOp> {
  return ClientSyncOpSchema.parse({
    opId: op.opId,
    clientId: op.clientId,
    entity: op.entity,
    entityId: op.entityId,
    kind: op.kind,
    payload,
    payloadHash: await hashSyncPayload(payload),
    ...(op.hlc ? { hlc: op.hlc } : {}),
    createdAt: op.createdAt,
  });
}

function rewriteLegacyAgentTaskParentStatement(
  sql: DurableSql,
  statement: SqlStatementSyncPayload,
): SqlStatementSyncPayload | null {
  const match = LEGACY_AGENT_TASK_PARENT_SQL.exec(statement.sql.trim());
  if (!match) return null;
  const agentTaskId = statement.params.at(-1);
  if (typeof agentTaskId !== "string") return null;
  const rows = [
    ...sql.exec<{ task_id: string | null }>(
      "SELECT task_id FROM agent_tasks WHERE id = ? LIMIT 1",
      agentTaskId,
    ),
  ];
  const taskId = rows[0]?.task_id ?? "__liaoran_missing_agent_task_parent__";
  return {
    sql: `update "tasks" set ${match[1]} where "tasks"."id" = ?`,
    params: [...statement.params.slice(0, -1), taskId],
  };
}

function canonicalizableCloudMutationTable(analysis: {
  hasSchemaWrite: boolean;
  syncMutationTable: SyncBootstrapTable | null;
}): SyncBootstrapTable | null {
  if (analysis.hasSchemaWrite) return null;
  return analysis.syncMutationTable;
}

function isInsertSql(sql: string): boolean {
  return /^\s*insert\b/i.test(sql);
}

type SnapshotRow = Record<string, SqlParam>;
interface SyncTableSnapshot {
  columns: string[];
  rows: Map<string, SnapshotRow>;
}

interface SyncSqlOpLogContext {
  env: Env;
  userId: string;
  opId: string;
  clientId: string;
}

async function canonicalizeUserSqlOp(op: ClientSyncOp): Promise<ClientSyncOp> {
  // canonicalizeInsertStatement returns its input object untouched when it
  // has nothing to rewrite, so reference inequality means "changed".
  const statements = op.payload.statements.map(canonicalizeInsertStatement);
  const changed = statements.some(
    (statement, index) => statement !== op.payload.statements[index],
  );
  return changed ? toClientOpWithPayload(op, { statements }) : op;
}

function readSyncTableSnapshot(
  sql: DurableSql,
  table: SyncBootstrapTable,
): SyncTableSnapshot {
  const columns = readSyncTableColumns(sql, table);
  const rows = [
    ...sql.exec<Record<string, SqlStorageValue>>(
      `SELECT ${columns.map(quoteIdentifier).join(", ")} FROM ${quoteIdentifier(
        table,
      )}`,
    ),
  ];
  const normalizedRows = new Map(
    rows.map((row) => {
      const normalized = Object.fromEntries(
        columns.map((column) => [column, syncParamFromStorageValue(row[column])]),
      );
      return [rowKey(table, normalized), normalized];
    }),
  );
  return { columns, rows: normalizedRows };
}

function diffSyncTable(
  table: SyncBootstrapTable,
  before: SyncTableSnapshot,
  after: SyncTableSnapshot,
): SqlStatementSyncPayload[] {
  const statements: SqlStatementSyncPayload[] = [];
  const deletedKeys = [...before.rows.keys()]
    .filter((key) => !after.rows.has(key))
    .sort();
  for (const key of deletedKeys) {
    statements.push(buildDeleteSnapshotStatement(table, before.rows.get(key)!));
  }

  const changedKeys = [...after.rows.keys()]
    .filter((key) => {
      const previous = before.rows.get(key);
      const next = after.rows.get(key);
      return !previous || JSON.stringify(previous) !== JSON.stringify(next);
    })
    .sort();
  for (const key of changedKeys) {
    statements.push(
      buildUpsertSnapshotStatement(table, after.rows.get(key)!, after.columns),
    );
  }
  return statements;
}

function readSyncTableColumns(
  sql: DurableSql,
  table: SyncBootstrapTable,
): string[] {
  return [
    ...sql.exec<{ name: string }>(
      `PRAGMA table_info(${quoteIdentifier(table)})`,
    ),
  ].map((row) => row.name);
}

function buildDeleteSnapshotStatement(
  table: SyncBootstrapTable,
  row: SnapshotRow,
): SqlStatementSyncPayload {
  const primaryKeys = SYNC_PRIMARY_KEYS[table];
  return {
    sql: `DELETE FROM ${table} WHERE ${primaryKeys
      .map((column) => `${column} = ?`)
      .join(" AND ")}`,
    params: primaryKeys.map((column) => row[column] ?? null),
  };
}

function buildUpsertSnapshotStatement(
  table: SyncBootstrapTable,
  row: SnapshotRow,
  columns: readonly string[],
): SqlStatementSyncPayload {
  return {
    sql: `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns
      .map(() => "?")
      .join(", ")})${upsertClause(table, columns)}`,
    params: columns.map((column) => row[column] ?? null),
  };
}

function rowKey(table: SyncBootstrapTable, row: SnapshotRow): string {
  return JSON.stringify(SYNC_PRIMARY_KEYS[table].map((column) => row[column]));
}

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

function syncParamFromStorageValue(value: SqlStorageValue | undefined): SqlParam {
  if (value == null) return null;
  if (value instanceof ArrayBuffer) {
    throw new SyncSqlValidationError("SQL op cannot sync binary values");
  }
  return value;
}

function execRows(
  sql: DurableSql,
  statement: SqlStatementSyncPayload,
  trace: { env: Env; userId: string },
): unknown[][] {
  return traceSqlStorageExecution(
    trace.env,
    { db: "user-db", userId: trace.userId, source: "cloud-mutation" },
    statement.sql,
    statement.params,
    () => {
      const rows: unknown[][] = [];
      for (const row of sql.exec(statement.sql, ...statement.params)) {
        rows.push(Object.values(row as Record<string, unknown>));
      }
      return rows;
    },
  );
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

function parseNonNegativeInt(raw: string, fallback: number): number {
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function readNonNegativeIntEnv(
  env: Env,
  key: string,
  fallback: number,
): number {
  const raw = (env as unknown as Record<string, unknown>)[key];
  if (typeof raw !== "string" || raw.trim() === "") return fallback;
  return parseNonNegativeInt(raw, fallback);
}

function getSyncMetaNumber(sql: DurableSql, key: string): number {
  return parseNonNegativeInt(getSyncMeta(sql, key), 0);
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

function syncOplogRetentionTail(env: Env): number {
  return readNonNegativeIntEnv(
    env,
    "SYNC_OPLOG_RETENTION_TAIL",
    DEFAULT_USER_OPLOG_RETENTION_TAIL,
  );
}

export function syncPullMaxDiffOps(env: Env): number {
  return readNonNegativeIntEnv(
    env,
    "SYNC_PULL_MAX_DIFF_OPS",
    DEFAULT_SYNC_PULL_MAX_DIFF_OPS,
  );
}

// The pull endpoint ships an op diff up to this many ops; past it, a
// bootstrap dump is cheaper than replaying the tail. Coupled with the
// retention tail above — the diff should never need to exceed it.
export function shouldServeSyncPullDump(
  opCount: number,
  maxDiffOps = DEFAULT_SYNC_PULL_MAX_DIFF_OPS,
): boolean {
  return opCount > maxDiffOps;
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
  context: SyncSqlOpLogContext,
): Promise<{ statements: number; rows: unknown[][] }> {
  const rows: unknown[][] = [];
  for (const [statementIndex, statement] of statements.entries()) {
    try {
      assertSyncSqlAllowed(durableSql, statement);
      const statementRows = traceSqlStorageExecution(
        context.env,
        { db: "user-db", userId: context.userId, source: "sync-push" },
        statement.sql,
        statement.params,
        () => {
          const out: unknown[][] = [];
          for (const row of durableSql.exec(statement.sql, ...statement.params)) {
            out.push(Object.values(row as Record<string, unknown>));
          }
          return out;
        },
      );
      rows.push(...statementRows);
    } catch (error) {
      const failure: SyncSqlStatementFailure = {
        statementIndex,
        sql: interpolateSqlForLog(statement.sql, statement.params),
      };
      logSyncSqlStatementFailure({ context, failure, error });
      markSyncSqlStatementFailure(error, failure);
      throw error;
    }
  }
  return { statements: statements.length, rows };
}

export interface SyncSqlStatementFailure {
  statementIndex: number;
  sql: string;
}

// Stamp the failing statement onto the thrown error so op-level handlers
// (sync-push "op rejected" logging) can report which SQL broke without
// re-threading the statement list. `sql` carries the interpolated,
// replayable statement (params joined in).
function markSyncSqlStatementFailure(
  error: unknown,
  failure: SyncSqlStatementFailure,
): void {
  if (!error || typeof error !== "object") return;
  (error as Record<string, unknown>).syncSqlStatementFailure = failure;
}

export function syncSqlStatementFailureOf(
  error: unknown,
): SyncSqlStatementFailure | undefined {
  if (!error || typeof error !== "object") return undefined;
  const failure = (error as Record<string, unknown>).syncSqlStatementFailure;
  if (!failure || typeof failure !== "object") return undefined;
  const { statementIndex, sql } = failure as Partial<SyncSqlStatementFailure>;
  return typeof statementIndex === "number" && typeof sql === "string"
    ? { statementIndex, sql }
    : undefined;
}

function logSyncSqlStatementFailure(params: {
  context: SyncSqlOpLogContext;
  failure: SyncSqlStatementFailure;
  error: unknown;
}): void {
  log.warn("sync-sql", "statement failed", {
    userId: params.context.userId,
    opId: params.context.opId,
    clientId: params.context.clientId,
    statementIndex: params.failure.statementIndex,
    sql: params.failure.sql,
    error: errorMessage(params.error),
  });
}
