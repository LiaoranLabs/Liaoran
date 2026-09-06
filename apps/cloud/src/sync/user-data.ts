import type { PostgresSql, PostgresStore, SqlValue } from "../lib/postgres";
import {
  CanonicalEntityChangeSchema,
  EntityPullResponseSchema,
  EntityPushResponseSchema,
  SYNC_ENTITY_NAMES,
  SYNC_PRIMARY_KEYS,
  SyncGenerationSchema,
  SyncEntityRefSchema,
  encodeEntitySyncKey,
  entitySyncKeyOfChange,
  entityColumnForProperty,
  entityRefFromCanonicalChange,
  quoteSqlIdentifier,
  type CanonicalEntityChange,
  type EntityPullResponse,
  type EntityPushResponse,
  type SyncEntityName,
  type SyncEntityRef,
} from "@liaoran/shared";
import {
  buildEntityDeleteStatement,
  buildEntityPutStatement,
  buildEntitySelectByKeyStatement,
} from "./entity-sql";
type DurableSql = PostgresSql;

const NORMAL_PAGE_ROWS = 500;
const NORMAL_PAGE_BYTES = 1000000;
const HARD_PAGE_ROWS = 2000;
const HARD_PAGE_BYTES = 4000000;
const BASELINE_BACKFILL_ROWS = 500;
const BASELINE_BACKFILL_BYTES = 1000000;
const MAX_SERVER_CANONICAL_PAYLOAD_BYTES = 1500000;
const SERVER_BASELINE_STATE_KEY = "entity_baseline_state";
const SERVER_GENERATION_KEY = "sync_generation";
const TOMBSTONES_PRUNED_THROUGH_KEY = "sync_tombstones_pruned_through";
const TOMBSTONES_PRUNED_AT_KEY = "sync_tombstones_pruned_at";
const TOMBSTONE_HORIZON_MS = 45 * 24 * 60 * 60 * 1000;
const TOMBSTONE_PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000;
const TOMBSTONE_PRUNE_BATCH = 500;
interface SyncOpRow {
  [key: string]: unknown;
  seq: number;
  entity: string;
  sync_key: string;
  payload_json: string;
  recorded_at: string;
}
interface EncodedEntityState {
  entity: SyncEntityName;
  syncKey: string;
  payloadJson: string;
  payloadBytes: number;
}
type ServerBaselineState =
  | {
      status: "backfill";
      entity: SyncEntityName;
      after: string[] | null;
    }
  | {
      status: "complete";
    };
export interface EntityPushExecution {
  response: EntityPushResponse;
  head: number;
  published: number;
  changed: SyncEntityRef[];
}
export interface EntitySyncRecorder {
  record(ref: SyncEntityRef): void;
  recordMany(refs: Iterable<SyncEntityRef>): void;
  recordRows(
    entity: SyncEntityName,
    rows: Iterable<Record<string, unknown>>,
  ): void;
}
interface EntitySyncTransactionContext extends EntitySyncRecorder {
  sql: DurableSql;
}
export interface EntitySyncExecution<T> {
  value: T;
  published: number;
  head: number;
  changed: SyncEntityRef[];
}
export interface EntitySqlOperation {
  entity: SyncEntityName;
  statement: string;
  values?: readonly SqlValue[];
  previousKeys?: readonly (readonly string[])[];
  previousKeyFromReturned?: readonly (
    | {
        column: string;
      }
    | {
        value: string;
      }
  )[];
}
export interface EntitySqlBatchExecution {
  results: Array<{
    rows: unknown[][];
  }>;
  published: number;
  head: number;
  changed: SyncEntityRef[];
}
export class EntityStateTooLargeError extends Error {
  override readonly name = "EntityStateTooLargeError";
}
const textEncoder = new TextEncoder();
function utf8Bytes(value: string): number {
  return textEncoder.encode(value).byteLength;
}
function nowIso(): string {
  return new Date().toISOString();
}
async function rows<Row extends Record<string, unknown>>(
  sql: DurableSql,
  statement: string,
  ...params: SqlValue[]
): Promise<Row[]> {
  return [...(await sql.exec<Row>(statement, ...params))];
}
async function first<Row extends Record<string, unknown>>(
  sql: DurableSql,
  statement: string,
  ...params: SqlValue[]
): Promise<Row | null> {
  return (await rows<Row>(sql, statement, ...params))[0] ?? null;
}
export async function getEntitySyncHead(sql: DurableSql): Promise<number> {
  return (
    (
      await first<{
        head: number;
      }>(sql, "SELECT COALESCE(MAX(seq), 0) AS head FROM sync_ops")
    )?.head ?? 0
  );
}
function createSyncGeneration(): string {
  return crypto.randomUUID().replaceAll("-", "").toLowerCase();
}
export async function readOrCreateSyncGeneration(
  sql: DurableSql,
): Promise<string> {
  const stored = await first<{
    value: string;
  }>(
    sql,
    "SELECT value FROM sync_meta WHERE key = $1 LIMIT 1",
    SERVER_GENERATION_KEY,
  );
  if (stored) return SyncGenerationSchema.parse(stored.value);
  const generation = SyncGenerationSchema.parse(createSyncGeneration());
  await sql.exec(
    "INSERT INTO sync_meta (key, value) VALUES ($1, $2)",
    SERVER_GENERATION_KEY,
    generation,
  );
  return generation;
}
export async function writeSyncMetaValue(
  sql: DurableSql,
  key: string,
  value: string,
): Promise<void> {
  await sql.exec(
    `INSERT INTO sync_meta (key, value) VALUES ($1, $2)
     ON CONFLICT(tenant_key, key) DO UPDATE SET value = excluded.value`,
    key,
    value,
  );
}
export async function readSyncMetaValue(
  sql: DurableSql,
  key: string,
): Promise<string | null> {
  return (
    (
      await first<{
        value: string;
      }>(sql, "SELECT value FROM sync_meta WHERE key = $1 LIMIT 1", key)
    )?.value ?? null
  );
}
export async function deleteSyncMetaValue(
  sql: DurableSql,
  key: string,
): Promise<void> {
  await sql.exec("DELETE FROM sync_meta WHERE key = $1", key);
}
export async function readTombstonesPrunedThrough(
  sql: DurableSql,
): Promise<number> {
  const stored = await first<{
    value: string;
  }>(
    sql,
    "SELECT value FROM sync_meta WHERE key = $1 LIMIT 1",
    TOMBSTONES_PRUNED_THROUGH_KEY,
  );
  const parsed = Number.parseInt(stored?.value ?? "0", 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0;
}
export async function pruneEntityTombstones(
  sql: DurableSql,
  options: {
    now?: Date;
    horizonMs?: number;
    limit?: number;
  } = {},
): Promise<{
  pruned: number;
  prunedThrough: number;
}> {
  const now = options.now ?? new Date();
  const horizonMs = options.horizonMs ?? TOMBSTONE_HORIZON_MS;
  const limit = options.limit ?? TOMBSTONE_PRUNE_BATCH;
  const cutoff = new Date(now.getTime() - horizonMs).toISOString();
  const head = await getEntitySyncHead(sql);
  const prunedThroughBefore = await readTombstonesPrunedThrough(sql);
  const seqs = (
    await rows<{
      seq: number;
    }>(
      sql,
      `SELECT seq FROM sync_ops
     WHERE recorded_at < $1
       AND seq < $2
       AND payload_json::jsonb ->> 'op' = 'delete'
     ORDER BY seq ASC
     LIMIT $3`,
      cutoff,
      head,
      limit,
    )
  ).map((row) => row.seq);
  if (seqs.length === 0) {
    return { pruned: 0, prunedThrough: prunedThroughBefore };
  }
  const CHUNK = 100;
  for (let index = 0; index < seqs.length; index += CHUNK) {
    const chunk = seqs.slice(index, index + CHUNK);
    await sql.exec(
      `DELETE FROM sync_ops WHERE seq IN (${chunk.map((_, i) => `$${i + 1}`).join(", ")})`,
      ...chunk,
    );
  }
  const prunedThrough = Math.max(prunedThroughBefore, seqs[seqs.length - 1]);
  await writeSyncMetaValue(
    sql,
    TOMBSTONES_PRUNED_THROUGH_KEY,
    String(prunedThrough),
  );
  return { pruned: seqs.length, prunedThrough };
}
async function maybePruneEntityTombstones(sql: DurableSql): Promise<void> {
  const now = new Date();
  const stored = await first<{
    value: string;
  }>(
    sql,
    "SELECT value FROM sync_meta WHERE key = $1 LIMIT 1",
    TOMBSTONES_PRUNED_AT_KEY,
  );
  const lastMs = stored ? Date.parse(stored.value) : Number.NaN;
  if (
    Number.isFinite(lastMs) &&
    now.getTime() - lastMs < TOMBSTONE_PRUNE_INTERVAL_MS
  ) {
    return;
  }
  await writeSyncMetaValue(sql, TOMBSTONES_PRUNED_AT_KEY, now.toISOString());
  await pruneEntityTombstones(sql, { now });
}
function initialServerBaselineState(): ServerBaselineState {
  return {
    status: "backfill",
    entity: SYNC_ENTITY_NAMES[0],
    after: null,
  };
}
async function readServerBaselineState(
  sql: DurableSql,
): Promise<ServerBaselineState> {
  const stored = await first<{
    value: string;
  }>(
    sql,
    "SELECT value FROM sync_meta WHERE key = $1 LIMIT 1",
    SERVER_BASELINE_STATE_KEY,
  );
  if (!stored) return initialServerBaselineState();
  let value: unknown;
  try {
    value = JSON.parse(stored.value);
  } catch {
    throw new Error("server entity baseline state is invalid");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("server entity baseline state is invalid");
  }
  const candidate = value as Record<string, unknown>;
  if (candidate.status === "complete") return { status: "complete" };
  if (
    typeof candidate.entity === "string" &&
    !SYNC_ENTITY_NAMES.includes(candidate.entity as SyncEntityName)
  ) {
    return initialServerBaselineState();
  }
  if (
    candidate.status !== "backfill" ||
    typeof candidate.entity !== "string" ||
    (candidate.after !== null && !Array.isArray(candidate.after))
  ) {
    throw new Error("server entity baseline state is invalid");
  }
  const entity = candidate.entity as SyncEntityName;
  const after = candidate.after as unknown[] | null;
  if (after !== null) {
    const parsed = SyncEntityRefSchema.safeParse({ entity, key: after });
    if (!parsed.success) {
      throw new Error("server entity baseline state is invalid");
    }
    return { status: "backfill", entity, after: [...parsed.data.key] };
  }
  return { status: "backfill", entity, after: null };
}
async function writeServerBaselineState(
  sql: DurableSql,
  state: ServerBaselineState,
): Promise<void> {
  await sql.exec(
    `INSERT INTO sync_meta (key, value) VALUES ($1, $2)
     ON CONFLICT(tenant_key, key) DO UPDATE SET value = excluded.value`,
    SERVER_BASELINE_STATE_KEY,
    JSON.stringify(state),
  );
}
async function listBaselineEntityRefs(
  sql: DurableSql,
  entity: SyncEntityName,
  after: readonly string[] | null,
  limit: number,
): Promise<SyncEntityRef[]> {
  const keyColumns = (SYNC_PRIMARY_KEYS[entity] as readonly string[]).map(
    (property) => entityColumnForProperty(entity, property),
  );
  const quotedColumns = keyColumns.map(quoteSqlIdentifier);
  const params: SqlValue[] = [];
  let where = "";
  if (after !== null) {
    if (after.length !== keyColumns.length) {
      throw new Error("server entity baseline cursor has an invalid key");
    }
    const clauses = quotedColumns.map((column, index) => {
      const terms: string[] = [];
      for (let prefix = 0; prefix < index; prefix += 1) {
        terms.push(`${quotedColumns[prefix]} = $${params.length + 1}`);
        params.push(after[prefix]!);
      }
      terms.push(`${column} > $${params.length + 1}`);
      params.push(after[index]!);
      return `(${terms.join(" AND ")})`;
    });
    where = `WHERE ${clauses.join(" OR ")}`;
  }
  const selected = await rows<Record<string, unknown>>(
    sql,
    `SELECT ${quotedColumns.join(", ")}
     FROM ${quoteSqlIdentifier(entity)}
     ${where}
     ORDER BY ${quotedColumns.join(", ")} ASC
     LIMIT $${params.length + 1}`,
    ...params,
    limit,
  );
  return selected.map((row) => {
    const key = keyColumns.map((column) => {
      const value = row[column];
      if (typeof value !== "string") {
        throw new Error(
          `Entity baseline requires a text key for ${entity}.${column}`,
        );
      }
      return value;
    });
    return SyncEntityRefSchema.parse({ entity, key });
  });
}
async function backfillServerEntityBaseline(sql: DurableSql): Promise<number> {
  const state = await readServerBaselineState(sql);
  if (state.status === "complete") return 0;
  const refs: SyncEntityRef[] = [];
  let entityIndex = SYNC_ENTITY_NAMES.indexOf(state.entity);
  let after = state.after;
  let nextState: ServerBaselineState = state;
  while (
    refs.length < BASELINE_BACKFILL_ROWS &&
    entityIndex < SYNC_ENTITY_NAMES.length
  ) {
    const entity = SYNC_ENTITY_NAMES[entityIndex]!;
    const remaining = BASELINE_BACKFILL_ROWS - refs.length;
    const page = await listBaselineEntityRefs(sql, entity, after, remaining);
    refs.push(...page);
    if (page.length === remaining) {
      nextState = {
        status: "backfill",
        entity,
        after: [...page.at(-1)!.key],
      };
      break;
    }
    entityIndex += 1;
    after = null;
    nextState =
      entityIndex < SYNC_ENTITY_NAMES.length
        ? {
            status: "backfill",
            entity: SYNC_ENTITY_NAMES[entityIndex]!,
            after: null,
          }
        : { status: "complete" };
  }
  const entries: EncodedEntityState[] = [];
  let payloadBytes = 0;
  for (const ref of refs) {
    const entry = encodeEntityChange(await readEntityChange(sql, ref));
    if (
      entries.length > 0 &&
      payloadBytes + entry.payloadBytes > BASELINE_BACKFILL_BYTES
    ) {
      break;
    }
    entries.push(entry);
    payloadBytes += entry.payloadBytes;
  }
  if (entries.length > 0 && entries.length < refs.length) {
    const lastPublishedRef = refs[entries.length - 1]!;
    nextState = {
      status: "backfill",
      entity: lastPublishedRef.entity,
      after: [...lastPublishedRef.key],
    };
  }
  const published = await writeEntityStates(sql, entries);
  await writeServerBaselineState(sql, nextState);
  return published;
}
async function readEntityChange(
  sql: DurableSql,
  entityRef: SyncEntityRef,
): Promise<CanonicalEntityChange> {
  const row = await readCanonicalRow(sql, entityRef.entity, entityRef.key);
  return CanonicalEntityChangeSchema.parse(
    row
      ? { op: "put", entity: entityRef.entity, row }
      : { op: "delete", entity: entityRef.entity, key: entityRef.key },
  );
}
async function readCanonicalRow(
  sql: DurableSql,
  entity: SyncEntityName,
  key: readonly string[],
): Promise<Record<string, unknown> | null> {
  const statement = buildEntitySelectByKeyStatement(entity, key);
  return await first(sql, statement.sql, ...statement.params);
}
async function applyEntityChange(
  sql: DurableSql,
  change: CanonicalEntityChange,
): Promise<SyncEntityRef> {
  const entityRef = entityRefFromCanonicalChange(change);
  const statement =
    change.op === "delete"
      ? buildEntityDeleteStatement(change.entity, change.key)
      : buildEntityPutStatement(
          change.entity,
          change.row as Record<string, unknown>,
        );
  await sql.exec(statement.sql, ...statement.params);
  return entityRef;
}
function entityRefFromRow(
  entity: SyncEntityName,
  row: Record<string, unknown>,
): SyncEntityRef {
  const key = SYNC_PRIMARY_KEYS[entity].map((property) => {
    const column = entityColumnForProperty(entity, property);
    const value = row[property] ?? row[column];
    if (typeof value !== "string") {
      throw new Error(`Entity writer must RETURNING ${column} for ${entity}`);
    }
    return value;
  });
  return SyncEntityRefSchema.parse({ entity, key });
}
function encodeEntityChange(change: CanonicalEntityChange): EncodedEntityState {
  const canonical = CanonicalEntityChangeSchema.parse(change);
  const syncKey = entitySyncKeyOfChange(canonical);
  const payloadJson = JSON.stringify(canonical);
  const payloadBytes = utf8Bytes(payloadJson);
  if (payloadBytes > MAX_SERVER_CANONICAL_PAYLOAD_BYTES) {
    throw new EntityStateTooLargeError(
      `Canonical payload for ${canonical.entity} is ${payloadBytes} bytes; ` +
        `maximum is ` +
        `${MAX_SERVER_CANONICAL_PAYLOAD_BYTES} bytes`,
    );
  }
  return { entity: canonical.entity, syncKey, payloadJson, payloadBytes };
}
export async function executeEntityPush(params: {
  storage: PostgresStore;
  changes: readonly CanonicalEntityChange[];
}): Promise<EntityPushExecution> {
  const execution = await withEntitySyncTransaction({
    storage: params.storage,
    async run({ sql, record }) {
      for (const change of params.changes) {
        record(await applyEntityChange(sql, change));
      }
    },
  });
  return {
    response: EntityPushResponseSchema.parse({ head: execution.head }),
    head: execution.head,
    published: execution.published,
    changed: execution.changed,
  };
}
export async function pullEntityChanges(params: {
  storage: PostgresStore;
  since: number;
}): Promise<EntityPullResponse> {
  return params.storage.transaction(async () => {
    const sql = params.storage.sql;
    const generation = await readOrCreateSyncGeneration(sql);
    await maybePruneEntityTombstones(sql);
    const headBeforeBackfill = await getEntitySyncHead(sql);
    if (params.since > headBeforeBackfill) {
      return EntityPullResponseSchema.parse({
        mode: "bootstrap_required",
        generation,
        head: headBeforeBackfill,
      });
    }
    if (
      params.since > 0 &&
      params.since < (await readTombstonesPrunedThrough(sql))
    ) {
      return EntityPullResponseSchema.parse({
        mode: "bootstrap_required",
        generation,
        head: headBeforeBackfill,
      });
    }
    await backfillServerEntityBaseline(sql);
    const head = await getEntitySyncHead(sql);
    const changes: Array<{
      seq: number;
      change: CanonicalEntityChange;
    }> = [];
    const seenKeys = new Set<string>();
    let bytes = 0;
    let boundaryRecordedAt: string | null = null;
    let lastRecordedAt: string | null = null;
    let hasMore = false;
    const cursor = await sql.exec<SyncOpRow>(
      `SELECT seq, entity, sync_key, payload_json, recorded_at
       FROM sync_ops
       WHERE seq > $1 AND seq <= $2
       ORDER BY seq ASC LIMIT $3`,
      params.since,
      head,
      HARD_PAGE_ROWS + 1,
    );
    for (const row of cursor) {
      if (changes.length >= HARD_PAGE_ROWS) {
        hasMore = true;
        break;
      }
      const change = CanonicalEntityChangeSchema.parse(
        JSON.parse(row.payload_json),
      );
      if (
        change.entity !== row.entity ||
        entitySyncKeyOfChange(change) !== row.sync_key
      ) {
        throw new Error("sync_ops row has a mismatched sync_key");
      }
      if (seenKeys.has(row.sync_key)) {
        throw new Error("sync pull page contains a duplicate entity key");
      }
      const encodedBytes = utf8Bytes(JSON.stringify({ seq: row.seq, change }));
      const normalFull =
        changes.length >= NORMAL_PAGE_ROWS ||
        bytes + encodedBytes > NORMAL_PAGE_BYTES;
      if (normalFull && changes.length > 0 && boundaryRecordedAt === null) {
        boundaryRecordedAt = lastRecordedAt;
      }
      const extendingBoundary =
        boundaryRecordedAt !== null && row.recorded_at === boundaryRecordedAt;
      if (
        changes.length > 0 &&
        ((normalFull && !extendingBoundary) ||
          bytes + encodedBytes > HARD_PAGE_BYTES)
      ) {
        hasMore = true;
        break;
      }
      seenKeys.add(row.sync_key);
      changes.push({ seq: row.seq, change });
      bytes += encodedBytes;
      lastRecordedAt = row.recorded_at;
    }
    const nextSince = hasMore ? changes.at(-1)!.seq : head;
    return EntityPullResponseSchema.parse({
      mode: "diff",
      generation,
      head,
      nextSince,
      changes,
    });
  });
}
async function publishEntityStates(
  sql: DurableSql,
  entityRefs: readonly SyncEntityRef[],
): Promise<number> {
  const recordedAt = nowIso();
  let published = 0;
  for (const entityRef of entityRefs) {
    const entry = encodeEntityChange(await readEntityChange(sql, entityRef));
    const existing = await first<{
      payload_json: string;
    }>(
      sql,
      "SELECT payload_json FROM sync_ops WHERE sync_key = $1",
      entry.syncKey,
    );
    if (existing?.payload_json === entry.payloadJson) continue;
    await writeEntityState(sql, entry, recordedAt);
    published += 1;
  }
  return published;
}
async function writeEntityStates(
  sql: DurableSql,
  entries: readonly EncodedEntityState[],
): Promise<number> {
  const recordedAt = nowIso();
  for (const entry of entries) {
    await writeEntityState(sql, entry, recordedAt);
  }
  return entries.length;
}
async function writeEntityState(
  sql: DurableSql,
  entry: EncodedEntityState,
  recordedAt: string,
): Promise<void> {
  await sql.exec(
    `INSERT INTO sync_ops (entity, sync_key, payload_json, recorded_at)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT(tenant_key, sync_key) DO UPDATE SET
       seq = DEFAULT,
       payload_json = excluded.payload_json,
       recorded_at = excluded.recorded_at`,
    entry.entity,
    entry.syncKey,
    entry.payloadJson,
    recordedAt,
  );
}
export async function withEntitySyncTransaction<T>(params: {
  storage: PostgresStore;
  run: (context: EntitySyncTransactionContext) => T | Promise<T>;
}): Promise<EntitySyncExecution<T>> {
  return params.storage.transaction(async () => {
    const affected = new Map<string, SyncEntityRef>();
    const record = (rawRef: SyncEntityRef) => {
      const ref = SyncEntityRefSchema.parse(rawRef);
      affected.set(encodeEntitySyncKey(ref), ref);
    };
    const recorder: EntitySyncRecorder = {
      record,
      recordMany(refs) {
        for (const ref of refs) record(ref);
      },
      recordRows(entity, returnedRows) {
        for (const row of returnedRows) record(entityRefFromRow(entity, row));
      },
    };
    const value = await params.run({ sql: params.storage.sql, ...recorder });
    const entityRefs = [...affected.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([, ref]) => ref);
    const published = await publishEntityStates(params.storage.sql, entityRefs);
    return {
      value,
      published,
      head: await getEntitySyncHead(params.storage.sql),
      changed: entityRefs,
    };
  });
}
const PROTECTED_ENTITY_TABLES = new Set<string>(SYNC_ENTITY_NAMES);
const PROTECTED_SYNC_TABLES = new Set<string>(["sync_ops", "sync_meta"]);
const QUOTED_IDENTIFIER_PREFIX = "quoted:";
function sqlIdentifier(token: string): string {
  return token.startsWith(QUOTED_IDENTIFIER_PREFIX)
    ? token.slice(QUOTED_IDENTIFIER_PREFIX.length)
    : token;
}
function sqlGuardTokens(statement: string): string[] {
  const tokens: string[] = [];
  let index = 0;
  while (index < statement.length) {
    const char = statement[index]!;
    const next = statement[index + 1];
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (char === "-" && next === "-") {
      index += 2;
      while (index < statement.length && statement[index] !== "\n") index += 1;
      continue;
    }
    if (char === "/" && next === "*") {
      const end = statement.indexOf("*/", index + 2);
      if (end < 0) throw new Error("Unterminated SQL comment");
      index = end + 2;
      continue;
    }
    if (char === "'") {
      index += 1;
      while (index < statement.length) {
        if (statement[index] !== "'") {
          index += 1;
          continue;
        }
        if (statement[index + 1] === "'") {
          index += 2;
          continue;
        }
        index += 1;
        break;
      }
      continue;
    }
    if (char === '"' || char === "`" || char === "[") {
      const closing = char === "[" ? "]" : char;
      let value = "";
      index += 1;
      while (index < statement.length && statement[index] !== closing) {
        value += statement[index];
        index += 1;
      }
      if (statement[index] !== closing)
        throw new Error("Unterminated SQL identifier");
      tokens.push(`${QUOTED_IDENTIFIER_PREFIX}${value.toLowerCase()}`);
      index += 1;
      continue;
    }
    if (/[A-Za-z0-9_$]/.test(char)) {
      const start = index;
      while (
        index < statement.length &&
        /[A-Za-z0-9_$]/.test(statement[index]!)
      ) {
        index += 1;
      }
      tokens.push(statement.slice(start, index).toLowerCase());
      continue;
    }
    if (char === ";") tokens.push(char);
    index += 1;
  }
  return tokens;
}
function writtenTables(tokens: readonly string[]): Set<string> {
  const tables = new Set<string>();
  const addCandidate = (start: number) => {
    for (
      let index = start;
      index < Math.min(tokens.length, start + 2);
      index += 1
    ) {
      const token = sqlIdentifier(tokens[index]!);
      if (
        PROTECTED_ENTITY_TABLES.has(token) ||
        PROTECTED_SYNC_TABLES.has(token)
      ) {
        tables.add(token);
        return;
      }
    }
  };
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === "insert" || token === "replace") {
      let cursor = index + 1;
      if (tokens[cursor] === "or") cursor += 2;
      if (tokens[cursor] === "into") addCandidate(cursor + 1);
    } else if (token === "update") {
      let cursor = index + 1;
      if (tokens[cursor] === "or") cursor += 2;
      addCandidate(cursor);
    } else if (token === "delete" && tokens[index + 1] === "from") {
      addCandidate(index + 2);
    }
  }
  return tables;
}
interface SqlWriteInspection {
  tokens: string[];
  writes: Set<string>;
  entityWrites: SyncEntityName[];
}
function inspectSqlWrite(statement: string): SqlWriteInspection {
  const tokens = sqlGuardTokens(statement);
  if (
    !["select", "insert", "update", "delete", "with"].includes(
      tokens[0] ?? "",
    ) ||
    tokens.includes(";") ||
    tokens.some((token) => sqlIdentifier(token) === "set_config")
  ) {
    throw new Error(
      "User SQL must be a single data statement without session changes",
    );
  }
  const writes = writtenTables(tokens);
  if ([...writes].some((table) => PROTECTED_SYNC_TABLES.has(table))) {
    throw new Error("Direct sync metadata writes are forbidden");
  }
  const mentionsProtected = tokens.some((token) => {
    const identifier = sqlIdentifier(token);
    return (
      PROTECTED_ENTITY_TABLES.has(identifier) ||
      PROTECTED_SYNC_TABLES.has(identifier)
    );
  });
  const schemaMutation = tokens.some((token) =>
    ["alter", "create", "drop", "reindex", "truncate", "vacuum"].includes(
      token,
    ),
  );
  if (mentionsProtected && schemaMutation) {
    throw new Error("Protected table schema writes are forbidden");
  }
  return {
    tokens,
    writes,
    entityWrites: [...writes].filter((table): table is SyncEntityName =>
      PROTECTED_ENTITY_TABLES.has(table),
    ),
  };
}
export interface UserSqlResult {
  rows: unknown[][];
  head: number;
}
export async function executeUserSql(params: {
  storage: PostgresStore;
  statement: string;
  values?: readonly unknown[];
}): Promise<UserSqlResult> {
  const inspection = inspectSqlWrite(params.statement);
  if (inspection.entityWrites.length > 0) {
    throw new Error(
      "Synchronized entity writes require an explicit entity transaction",
    );
  }
  return params.storage.transaction(async () => {
    const sql = params.storage.sql;
    const resultRows = await sql.raw(params.statement, params.values);
    return { rows: resultRows, head: await getEntitySyncHead(sql) };
  });
}
export async function executeEntitySqlBatch(params: {
  storage: PostgresStore;
  operations: readonly EntitySqlOperation[];
}): Promise<EntitySqlBatchExecution> {
  const execution = await withEntitySyncTransaction({
    storage: params.storage,
    async run({ sql, record, recordRows }) {
      const results: Array<{
        rows: unknown[][];
      }> = [];
      for (const operation of params.operations) {
        const inspection = inspectSqlWrite(operation.statement);
        if (inspection.tokens.includes(";")) {
          throw new Error(
            "Entity transactions require one SQL statement per operation",
          );
        }
        if (
          inspection.entityWrites.length !== 1 ||
          inspection.entityWrites[0] !== operation.entity
        ) {
          throw new Error(
            `Entity transaction for ${operation.entity} must write only that synchronized table`,
          );
        }
        const writeIndex = inspection.tokens.findIndex((token) =>
          ["delete", "insert", "replace", "update"].includes(token),
        );
        const returningIndex = inspection.tokens.lastIndexOf("returning");
        if (
          writeIndex < 0 ||
          returningIndex <= writeIndex ||
          returningIndex === inspection.tokens.length - 1
        ) {
          throw new Error(
            `Entity writer for ${operation.entity} must use RETURNING primary keys`,
          );
        }
        const returnedRows = [
          ...(await sql.exec<Record<string, unknown>>(
            operation.statement,
            ...(operation.values ?? []),
          )),
        ];
        recordRows(operation.entity, returnedRows);
        if (returnedRows.length > 0) {
          for (const key of operation.previousKeys ?? []) {
            record(
              SyncEntityRefSchema.parse({ entity: operation.entity, key }),
            );
          }
          for (const row of returnedRows) {
            if (!operation.previousKeyFromReturned) continue;
            const key = operation.previousKeyFromReturned.map((part) => {
              if ("value" in part) return part.value;
              const value = row[part.column];
              if (typeof value !== "string") {
                throw new Error(
                  `Entity writer did not return previous-key source ${part.column}`,
                );
              }
              return value;
            });
            record(
              SyncEntityRefSchema.parse({ entity: operation.entity, key }),
            );
          }
        }
        results.push({ rows: returnedRows.map((row) => Object.values(row)) });
      }
      return results;
    },
  });
  return {
    results: execution.value,
    published: execution.published,
    head: execution.head,
    changed: execution.changed,
  };
}
