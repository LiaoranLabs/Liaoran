import {
  CanonicalEntityChangeSchema,
  EntityPullResponseSchema,
  EntityPushResponseSchema,
  SYNC_ENTITY_NAMES,
  SYNC_PRIMARY_KEYS,
  SyncGenerationSchema,
  SyncEntityRefSchema,
  buildEntityDeleteStatement,
  buildEntityPutStatement,
  buildEntityExistsByKeyStatement,
  buildEntitySelectByKeyStatement,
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

type DurableSql = SqlStorage;
type SqlValue = string | number | boolean | null;

const NORMAL_PAGE_ROWS = 500;
const NORMAL_PAGE_BYTES = 1_000_000;
const HARD_PAGE_ROWS = 2_000;
const HARD_PAGE_BYTES = 4_000_000;
const BASELINE_BACKFILL_ROWS = 500;
const BASELINE_BACKFILL_BYTES = 1_000_000;
// Cloudflare caps a SQLite string and complete table row at 2 MB. Keep room
// for the sync key, timestamp, SQLite record header, and future metadata.
const MAX_SERVER_CANONICAL_PAYLOAD_BYTES = 1_500_000;
const SERVER_BASELINE_STATE_KEY = "entity_baseline_state";
const SERVER_GENERATION_KEY = "sync_generation";
// Tombstone GC bookkeeping. Delete ops only matter to INCREMENTAL
// clients (a from-zero replay reconstructs state from live put rows
// alone), so tombstones older than the horizon are pruned and any
// cursor that could have missed one is forced to re-bootstrap.
const TOMBSTONES_PRUNED_THROUGH_KEY = "sync_tombstones_pruned_through";
const TOMBSTONES_PRUNED_AT_KEY = "sync_tombstones_pruned_at";
/** Must stay comfortably above every soft-delete retention window a
 * purge sweep may use — a pruned tombstone is unrecoverable. */
const TOMBSTONE_HORIZON_MS = 45 * 24 * 60 * 60 * 1000;
const TOMBSTONE_PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000;
const TOMBSTONE_PRUNE_BATCH = 500;

interface SyncOpRow {
  [key: string]: SqlStorageValue;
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
  | { status: "backfill"; entity: SyncEntityName; after: string[] | null }
  | { status: "complete" };

export interface EntityPushExecution {
  response: EntityPushResponse;
  head: number;
  published: number;
  changed: SyncEntityRef[];
  /** Task ids whose put had no prior canonical row — the server-side
   * "task.created" signal. Only the client push path reports these;
   * server-internal writes (entityBatch) never do, which is also what
   * keeps agent-created tasks from firing automations. */
  createdTaskIds: string[];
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
  /** Entity refs the transaction touched — the DO reconciles derived
   * state (task reminder alarms) off this after commit. */
  changed: SyncEntityRef[];
}

export interface EntitySqlOperation {
  entity: SyncEntityName;
  statement: string;
  values?: readonly SqlValue[];
  previousKeys?: readonly (readonly string[])[];
  previousKeyFromReturned?: readonly (
    | { column: string }
    | { value: string }
  )[];
}

export interface EntitySqlBatchExecution {
  results: Array<{ rows: unknown[][] }>;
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

function rows<Row extends Record<string, SqlStorageValue>>(
  sql: DurableSql,
  statement: string,
  ...params: SqlValue[]
): Row[] {
  return [...sql.exec<Row>(statement, ...params)];
}

function first<Row extends Record<string, SqlStorageValue>>(
  sql: DurableSql,
  statement: string,
  ...params: SqlValue[]
): Row | null {
  return rows<Row>(sql, statement, ...params)[0] ?? null;
}

export function getEntitySyncHead(sql: DurableSql): number {
  return (
    first<{ head: number }>(
      sql,
      "SELECT COALESCE(MAX(seq), 0) AS head FROM sync_ops",
    )?.head ?? 0
  );
}

function createSyncGeneration(): string {
  return crypto.randomUUID().replaceAll("-", "").toLowerCase();
}

export function readOrCreateSyncGeneration(sql: DurableSql): string {
  const stored = first<{ value: string }>(
    sql,
    "SELECT value FROM sync_meta WHERE key = ? LIMIT 1",
    SERVER_GENERATION_KEY,
  );
  if (stored) return SyncGenerationSchema.parse(stored.value);

  // A deliberate sync-state reset may remove the generation before the next
  // Pull. Recreate it lazily without changing schemaVersion.
  const generation = SyncGenerationSchema.parse(createSyncGeneration());
  sql.exec(
    "INSERT INTO sync_meta (key, value) VALUES (?, ?)",
    SERVER_GENERATION_KEY,
    generation,
  );
  return generation;
}

export function writeSyncMetaValue(
  sql: DurableSql,
  key: string,
  value: string,
): void {
  sql.exec(
    `INSERT INTO sync_meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    key,
    value,
  );
}

export function readSyncMetaValue(
  sql: DurableSql,
  key: string,
): string | null {
  return (
    first<{ value: string }>(
      sql,
      "SELECT value FROM sync_meta WHERE key = ? LIMIT 1",
      key,
    )?.value ?? null
  );
}

export function deleteSyncMetaValue(sql: DurableSql, key: string): void {
  sql.exec("DELETE FROM sync_meta WHERE key = ?", key);
}

export function readTombstonesPrunedThrough(sql: DurableSql): number {
  const stored = first<{ value: string }>(
    sql,
    "SELECT value FROM sync_meta WHERE key = ? LIMIT 1",
    TOMBSTONES_PRUNED_THROUGH_KEY,
  );
  const parsed = Number.parseInt(stored?.value ?? "0", 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * Prune delete tombstones older than the horizon from sync_ops.
 *
 * Safety invariants:
 * - Only `op: "delete"` rows are removed. Put rows ARE the from-zero
 *   replay state (one latest-state row per key) and are never pruned.
 * - `sync_tombstones_pruned_through` advances to the highest pruned
 *   seq; pullEntityChanges forces any cursor below it to re-bootstrap
 *   (wipe + replay from zero), so no client can keep a zombie row a
 *   pruned tombstone would have deleted.
 * - The head row (MAX seq) is never pruned, so getEntitySyncHead never
 *   regresses on an idle account whose last op was a delete.
 */
export function pruneEntityTombstones(
  sql: DurableSql,
  options: { now?: Date; horizonMs?: number; limit?: number } = {},
): { pruned: number; prunedThrough: number } {
  const now = options.now ?? new Date();
  const horizonMs = options.horizonMs ?? TOMBSTONE_HORIZON_MS;
  const limit = options.limit ?? TOMBSTONE_PRUNE_BATCH;
  const cutoff = new Date(now.getTime() - horizonMs).toISOString();
  const head = getEntitySyncHead(sql);
  const prunedThroughBefore = readTombstonesPrunedThrough(sql);

  const seqs = rows<{ seq: number }>(
    sql,
    `SELECT seq FROM sync_ops
     WHERE recorded_at < ?
       AND seq < ?
       AND json_extract(payload_json, '$.op') = 'delete'
     ORDER BY seq ASC
     LIMIT ?`,
    cutoff,
    head,
    limit,
  ).map((row) => row.seq);
  if (seqs.length === 0) {
    return { pruned: 0, prunedThrough: prunedThroughBefore };
  }

  const CHUNK = 100;
  for (let index = 0; index < seqs.length; index += CHUNK) {
    const chunk = seqs.slice(index, index + CHUNK);
    sql.exec(
      `DELETE FROM sync_ops WHERE seq IN (${chunk.map(() => "?").join(", ")})`,
      ...chunk,
    );
  }

  const prunedThrough = Math.max(prunedThroughBefore, seqs[seqs.length - 1]);
  writeSyncMetaValue(
    sql,
    TOMBSTONES_PRUNED_THROUGH_KEY,
    String(prunedThrough),
  );
  return { pruned: seqs.length, prunedThrough };
}

/** Daily opportunistic GC on the Pull path — every live account pulls
 * regularly, and the off-cycle cost is one indexed sync_meta read. */
function maybePruneEntityTombstones(sql: DurableSql): void {
  const now = new Date();
  const stored = first<{ value: string }>(
    sql,
    "SELECT value FROM sync_meta WHERE key = ? LIMIT 1",
    TOMBSTONES_PRUNED_AT_KEY,
  );
  const lastMs = stored ? Date.parse(stored.value) : Number.NaN;
  if (
    Number.isFinite(lastMs) &&
    now.getTime() - lastMs < TOMBSTONE_PRUNE_INTERVAL_MS
  ) {
    return;
  }
  writeSyncMetaValue(sql, TOMBSTONES_PRUNED_AT_KEY, now.toISOString());
  pruneEntityTombstones(sql, { now });
}

function initialServerBaselineState(): ServerBaselineState {
  return {
    status: "backfill",
    entity: SYNC_ENTITY_NAMES[0],
    after: null,
  };
}

function readServerBaselineState(sql: DurableSql): ServerBaselineState {
  const stored = first<{ value: string }>(
    sql,
    "SELECT value FROM sync_meta WHERE key = ? LIMIT 1",
    SERVER_BASELINE_STATE_KEY,
  );
  // init.sql and deliberate sync-state resets leave this marker absent.
  // Missing therefore means "start", not "complete"; a fresh empty store
  // reaches complete on its first Pull.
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
  // A backfill cursor parked on an entity that has since LEFT the sync
  // catalog (e.g. notifications) is stale bookkeeping, not corruption —
  // restart the baseline walk from the top instead of wedging Pull.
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

function writeServerBaselineState(
  sql: DurableSql,
  state: ServerBaselineState,
): void {
  sql.exec(
    `INSERT INTO sync_meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    SERVER_BASELINE_STATE_KEY,
    JSON.stringify(state),
  );
}

function listBaselineEntityRefs(
  sql: DurableSql,
  entity: SyncEntityName,
  after: readonly string[] | null,
  limit: number,
): SyncEntityRef[] {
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
        terms.push(`${quotedColumns[prefix]} = ?`);
        params.push(after[prefix]!);
      }
      terms.push(`${column} > ?`);
      params.push(after[index]!);
      return `(${terms.join(" AND ")})`;
    });
    where = `WHERE ${clauses.join(" OR ")}`;
  }
  const selected = rows<Record<string, SqlStorageValue>>(
    sql,
    `SELECT ${quotedColumns.join(", ")}
     FROM ${quoteSqlIdentifier(entity)}
     ${where}
     ORDER BY ${quotedColumns.join(", ")} ASC
     LIMIT ?`,
    ...params,
    limit,
  );
  return selected.map((row) => {
    const key = keyColumns.map((column) => {
      const value = row[column];
      if (typeof value !== "string") {
        throw new Error(`Entity baseline requires a text key for ${entity}.${column}`);
      }
      return value;
    });
    return SyncEntityRefSchema.parse({ entity, key });
  });
}

function backfillServerEntityBaseline(sql: DurableSql): number {
  const state = readServerBaselineState(sql);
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
    const page = listBaselineEntityRefs(sql, entity, after, remaining);
    refs.push(...page);
    if (page.length === remaining) {
      // Do not issue an extra look-ahead query merely to prove exhaustion.
      // The next Pull either publishes the following batch or scans to the end
      // and persists the empty confirmation state.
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
    const entry = encodeEntityChange(readEntityChange(sql, ref));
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
  const published = writeEntityStates(sql, entries);
  writeServerBaselineState(sql, nextState);
  return published;
}

// Read and validate the canonical state once at publication time. Pull streams
// this immutable latest-state payload without querying relational tables.
function readEntityChange(
  sql: DurableSql,
  entityRef: SyncEntityRef,
): CanonicalEntityChange {
  const row = readCanonicalRow(sql, entityRef.entity, entityRef.key);
  return CanonicalEntityChangeSchema.parse(
    row
      ? { op: "put", entity: entityRef.entity, row }
      : { op: "delete", entity: entityRef.entity, key: entityRef.key },
  );
}

function readCanonicalRow(
  sql: DurableSql,
  entity: SyncEntityName,
  key: readonly string[],
): Record<string, SqlStorageValue> | null {
  const statement = buildEntitySelectByKeyStatement(entity, key);
  return first(sql, statement.sql, ...statement.params);
}

function applyEntityChange(
  sql: DurableSql,
  change: CanonicalEntityChange,
): SyncEntityRef {
  const entityRef = entityRefFromCanonicalChange(change);
  const statement =
    change.op === "delete"
      ? buildEntityDeleteStatement(change.entity, change.key)
      : buildEntityPutStatement(
          change.entity,
          change.row as Record<string, unknown>,
        );
  sql.exec(statement.sql, ...statement.params);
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

function encodeEntityChange(
  change: CanonicalEntityChange,
): EncodedEntityState {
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
  storage: DurableObjectStorage;
  changes: readonly CanonicalEntityChange[];
}): Promise<EntityPushExecution> {
  const createdTaskIds = new Set<string>();
  const probedTaskIds = new Set<string>();
  const execution = await withEntitySyncTransaction({
    storage: params.storage,
    run({ sql, record }) {
      for (const change of params.changes) {
        // The put statement is a blind UPSERT, so creation is detected
        // with a pre-existence probe (SELECT 1 by pk — never the full
        // row on this hot path) — done only for tasks, the sole entity
        // with a created event today, and at most once per task id per
        // push.
        if (change.op === "put" && change.entity === "tasks") {
          const { key } = entityRefFromCanonicalChange(change);
          const taskId = key[0];
          if (taskId !== undefined && !probedTaskIds.has(taskId)) {
            probedTaskIds.add(taskId);
            const probe = buildEntityExistsByKeyStatement("tasks", key);
            const exists =
              [...sql.exec(probe.sql, ...probe.params)].length > 0;
            if (!exists) createdTaskIds.add(taskId);
          }
        }
        record(applyEntityChange(sql, change));
      }
    },
  });
  return {
    response: EntityPushResponseSchema.parse({ head: execution.head }),
    head: execution.head,
    published: execution.published,
    changed: execution.changed,
    createdTaskIds: [...createdTaskIds],
  };
}

export async function pullEntityChanges(params: {
  storage: DurableObjectStorage;
  since: number;
}): Promise<EntityPullResponse> {
  return params.storage.transaction(async () => {
    const sql = params.storage.sql;
    const generation = readOrCreateSyncGeneration(sql);
    maybePruneEntityTombstones(sql);
    // Compare a future client cursor to the head that existed before baseline
    // publication. Otherwise the backfill itself could hide a destructive
    // server sequence reset by advancing the head past that stale cursor.
    const headBeforeBackfill = getEntitySyncHead(sql);
    if (params.since > headBeforeBackfill) {
      return EntityPullResponseSchema.parse({
        mode: "bootstrap_required",
        generation,
        head: headBeforeBackfill,
      });
    }
    // A cursor below the tombstone-GC line may have missed pruned delete
    // ops — its local state could keep rows the server already forgot.
    // Force a wipe + from-zero replay. since=0 stays allowed: a fresh
    // replay has no local rows a missing tombstone could orphan.
    if (params.since > 0 && params.since < readTombstonesPrunedThrough(sql)) {
      return EntityPullResponseSchema.parse({
        mode: "bootstrap_required",
        generation,
        head: headBeforeBackfill,
      });
    }
    // Baseline facts are synthetic publication of already-existing business
    // state, not a new business mutation. The requesting client observes the
    // new head in this response and keeps Pulling until an empty confirmation;
    // broadcasting each 500-row batch would only wake unrelated replicas.
    backfillServerEntityBaseline(sql);
    const head = getEntitySyncHead(sql);

    const changes: Array<{ seq: number; change: CanonicalEntityChange }> = [];
    const seenKeys = new Set<string>();
    let bytes = 0;
    let boundaryRecordedAt: string | null = null;
    let lastRecordedAt: string | null = null;
    let hasMore = false;
    const cursor = sql.exec<SyncOpRow>(
      `SELECT seq, entity, sync_key, payload_json, recorded_at
       FROM sync_ops
       WHERE seq > ? AND seq <= ?
       ORDER BY seq ASC`,
      params.since,
      head,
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

function publishEntityStates(
  sql: DurableSql,
  entityRefs: readonly SyncEntityRef[],
): number {
  // Stream complete states into sync_ops so a large server-side bulk mutation
  // does not retain every encoded business row in memory at once. A later
  // validation/write failure still rolls the whole storage transaction back.
  const recordedAt = nowIso();
  let published = 0;
  for (const entityRef of entityRefs) {
    const entry = encodeEntityChange(readEntityChange(sql, entityRef));
    // A write that left the canonical state byte-identical mints no new
    // sequence. At-least-once replays and no-op client writes would
    // otherwise inflate the head forever and poke every replica awake —
    // a single misbehaving client could drive an endless push→poke→pull
    // feedback loop across the whole account.
    const existing = first<{ payload_json: string }>(
      sql,
      "SELECT payload_json FROM sync_ops WHERE sync_key = ?",
      entry.syncKey,
    );
    if (existing?.payload_json === entry.payloadJson) continue;
    writeEntityState(sql, entry, recordedAt);
    published += 1;
  }
  return published;
}

function writeEntityStates(
  sql: DurableSql,
  entries: readonly EncodedEntityState[],
): number {
  const recordedAt = nowIso();
  for (const entry of entries) {
    writeEntityState(sql, entry, recordedAt);
  }
  return entries.length;
}

function writeEntityState(
  sql: DurableSql,
  entry: EncodedEntityState,
  recordedAt: string,
): void {
  sql.exec(
    `INSERT INTO sync_ops (entity, sync_key, payload_json, recorded_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(sync_key) DO UPDATE SET
       seq = excluded.seq,
       payload_json = excluded.payload_json,
       recorded_at = excluded.recorded_at`,
    entry.entity,
    entry.syncKey,
    entry.payloadJson,
    recordedAt,
  );
}

export async function withEntitySyncTransaction<T>(params: {
  storage: DurableObjectStorage;
  run: (context: EntitySyncTransactionContext) => T | Promise<T>;
}): Promise<EntitySyncExecution<T>> {
  return params.storage.transaction(async () => {
    // Cloudflare may retry a storage transaction callback. Keep its mutable
    // footprint inside the callback so a failed attempt cannot leak refs.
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
    // A protected writer may use raw repository SQL whose SQLite shape is
    // broader than the canonical sync schema (for example, an integer flag
    // outside 0/1). Publication validates every complete final state before
    // either the relational mutation or its canonical payload can commit.
    const published = publishEntityStates(params.storage.sql, entityRefs);
    return {
      value,
      published,
      head: getEntitySyncHead(params.storage.sql),
      changed: entityRefs,
    };
  });
}

// Derived from the catalog so a newly synchronized entity is protected the
// moment it exists; a hand-maintained list here would fail open.
const PROTECTED_ENTITY_TABLES = new Set<string>(SYNC_ENTITY_NAMES);
const PROTECTED_SYNC_TABLES = new Set<string>([
  "sync_ops",
  "sync_meta",
]);

// Tokenize only SQL syntax and identifiers. Comments and string literals are
// discarded so callers cannot hide a protected write with legal whitespace or
// comment placement (for example `UPDATE /* ... */ projects`).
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
      if (statement[index] !== closing) throw new Error("Unterminated SQL identifier");
      tokens.push(`${QUOTED_IDENTIFIER_PREFIX}${value.toLowerCase()}`);
      index += 1;
      continue;
    }
    if (/[A-Za-z0-9_$]/.test(char)) {
      const start = index;
      while (index < statement.length && /[A-Za-z0-9_$]/.test(statement[index]!)) {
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
    for (let index = start; index < Math.min(tokens.length, start + 2); index += 1) {
      const token = sqlIdentifier(tokens[index]!);
      if (PROTECTED_ENTITY_TABLES.has(token) || PROTECTED_SYNC_TABLES.has(token)) {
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
  const writes = writtenTables(tokens);
  if ([...writes].some((table) => PROTECTED_SYNC_TABLES.has(table))) {
    throw new Error("Direct sync metadata writes are forbidden");
  }
  const mentionsProtected = tokens.some(
    (token) => {
      const identifier = sqlIdentifier(token);
      return (
        PROTECTED_ENTITY_TABLES.has(identifier) ||
        PROTECTED_SYNC_TABLES.has(identifier)
      );
    },
  );
  const schemaMutation = tokens.some((token) =>
    ["alter", "attach", "create", "detach", "drop", "reindex", "vacuum"].includes(token),
  );
  if (mentionsProtected && schemaMutation) {
    throw new Error("Protected table schema writes are forbidden");
  }
  if (
    tokens.includes("pragma") &&
    tokens.some((token) => sqlIdentifier(token) === "writable_schema")
  ) {
    throw new Error("Writable SQLite schema access is forbidden");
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

// Generic UserData SQL is intentionally unable to mutate synchronized tables.
// Repositories use executeEntitySqlBatch so actual RETURNING rows explicitly
// define the transaction footprint.
export async function executeUserSql(params: {
  storage: DurableObjectStorage;
  statement: string;
  values?: readonly SqlValue[];
}): Promise<UserSqlResult> {
  const inspection = inspectSqlWrite(params.statement);
  if (inspection.entityWrites.length > 0) {
    throw new Error(
      "Synchronized entity writes require an explicit entity transaction",
    );
  }
  return params.storage.transaction(async () => {
    const sql = params.storage.sql;
    const cursor = sql.exec<Record<string, SqlStorageValue>>(
      params.statement,
      ...(params.values ?? []),
    );
    const resultRows: unknown[][] = [];
    for (const row of cursor) resultRows.push(Object.values(row));
    return { rows: resultRows, head: getEntitySyncHead(sql) };
  });
}

// NOTE: this path deliberately performs NO creation detection — the
// absence of createdTaskIds here is what keeps server-born tasks
// (agent tools, seeding) from firing task.created automations. If this
// is ever unified with executeEntityPush, that recursion brake must be
// preserved explicitly.
export async function executeEntitySqlBatch(params: {
  storage: DurableObjectStorage;
  operations: readonly EntitySqlOperation[];
}): Promise<EntitySqlBatchExecution> {
  const execution = await withEntitySyncTransaction({
    storage: params.storage,
    run({ sql, record, recordRows }) {
      const results: Array<{ rows: unknown[][] }> = [];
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
          ...sql.exec<Record<string, SqlStorageValue>>(
            operation.statement,
            ...(operation.values ?? []),
          ),
        ];
        recordRows(operation.entity, returnedRows);
        // Key-changing UPDATEs explicitly provide the old identities. Only
        // record them when RETURNING proves that the statement affected rows.
        if (returnedRows.length > 0) {
          for (const key of operation.previousKeys ?? []) {
            record(SyncEntityRefSchema.parse({ entity: operation.entity, key }));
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
