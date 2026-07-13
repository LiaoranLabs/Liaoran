import {
  CANONICAL_SELECT_LISTS,
  CanonicalEntityChangeSchema,
  EntityBootstrapResponseSchema,
  EntityPullResponseSchema,
  EntityPushResponseSchema,
  LOCAL_DB_SCHEMA_VERSION,
  StoredEntityStateSchema,
  SYNC_ENTITY_NAMES,
  SYNC_ENTITY_ROW_SCHEMAS,
  SYNC_PRIMARY_KEYS,
  SyncEntityRefSchema,
  buildEntityDeleteStatement,
  buildEntityPutStatement,
  buildEntitySelectByKeyStatement,
  encodeCanonicalEntityChangeSyncKey,
  encodeEntityRefSyncKey,
  entityColumnForProperty,
  entityRefFromCanonicalChange,
  quoteSqlIdentifier,
  type CanonicalEntityChange,
  type EntityBootstrapResponse,
  type EntityPullResponse,
  type EntityPushResponse,
  type SyncEntityName,
  type SyncEntityRef,
} from "@liaoran/shared";

type DurableSql = SqlStorage;
type SqlValue = string | number | boolean | null;

const NORMAL_PAGE_ROWS = 500;
const NORMAL_PAGE_BYTES = 1_000_000;
const HARD_PAGE_BYTES = 4_000_000;
const ENTITY_STATE_BYTES = 1_000_000;
const ROW_OVERHEAD_BYTES = 128;

interface SyncOpRow {
  [key: string]: SqlStorageValue;
  seq: number;
  sync_key: string;
  payload_json: string;
  recorded_at: string;
}

export interface EntityPushExecution {
  response: EntityPushResponse;
  head: number;
  published: number;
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
}

export class EntityStateTooLargeError extends Error {}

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

// Validates once through CanonicalEntityChangeSchema; the parsed result is
// both the published change and the Zod-normalized payload source.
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

// `change` comes from readEntityChange, so it is already schema-validated and
// key-order normalized; re-parsing it here would only repeat that work.
function encodeState(
  change: CanonicalEntityChange,
  recordedAt: string,
): {
  syncKey: string;
  payloadJson: string;
} {
  const syncKey = encodeCanonicalEntityChangeSyncKey(change);
  const payloadJson = JSON.stringify({ kind: "entity_state", change });
  const bytes =
    utf8Bytes(syncKey) +
    utf8Bytes(payloadJson) +
    utf8Bytes(recordedAt) +
    ROW_OVERHEAD_BYTES;
  if (bytes > ENTITY_STATE_BYTES) {
    throw new EntityStateTooLargeError(
      "canonical entity state exceeds the storage limit",
    );
  }
  return { syncKey, payloadJson };
}

export async function executeEntityPush(params: {
  storage: DurableObjectStorage;
  changes: readonly CanonicalEntityChange[];
}): Promise<EntityPushExecution> {
  const execution = await withEntitySyncTransaction({
    storage: params.storage,
    run({ sql, record }) {
      for (const change of params.changes) {
        record(applyEntityChange(sql, change));
      }
    },
  });
  return {
    response: EntityPushResponseSchema.parse({ head: execution.head }),
    head: execution.head,
    published: execution.published,
  };
}

export async function pullEntityChanges(params: {
  storage: DurableObjectStorage;
  since: number;
}): Promise<EntityPullResponse> {
  return params.storage.transaction(async () => {
    const sql = params.storage.sql;
    const head = getEntitySyncHead(sql);
    if (params.since > head) {
      return EntityPullResponseSchema.parse({
        mode: "bootstrap_required",
        head,
      });
    }

    const changes: Array<{ seq: number; change: CanonicalEntityChange }> = [];
    const seenKeys = new Set<string>();
    let bytes = 0;
    let boundaryRecordedAt: string | null = null;
    let lastRecordedAt: string | null = null;
    let hasMore = false;
    const cursor = sql.exec<SyncOpRow>(
      `SELECT seq, sync_key, payload_json, recorded_at
       FROM sync_ops
       WHERE seq > ? AND seq <= ?
       ORDER BY seq ASC`,
      params.since,
      head,
    );
    for (const row of cursor) {
      const stored = StoredEntityStateSchema.parse(
        JSON.parse(row.payload_json),
      );
      const derivedKey = encodeCanonicalEntityChangeSyncKey(stored.change);
      if (derivedKey !== row.sync_key) {
        throw new Error("sync_ops row has a mismatched sync_key");
      }
      if (seenKeys.has(derivedKey)) {
        throw new Error("sync pull page contains a duplicate entity key");
      }
      // The stored payload wraps the same change the page item carries, so its
      // length is an accurate page-sizing proxy without a second stringify.
      const encodedBytes = utf8Bytes(row.payload_json);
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
      seenKeys.add(derivedKey);
      changes.push({ seq: row.seq, change: stored.change });
      bytes += encodedBytes;
      lastRecordedAt = row.recorded_at;
    }
    const nextSince = hasMore ? changes.at(-1)!.seq : head;
    return EntityPullResponseSchema.parse({
      mode: "diff",
      head,
      nextSince,
      changes,
    });
  });
}

function listCanonicalRows(
  sql: DurableSql,
  entity: SyncEntityName,
): unknown[] {
  const orderBy = SYNC_PRIMARY_KEYS[entity]
    .map((property) =>
      quoteSqlIdentifier(entityColumnForProperty(entity, property)),
    )
    .join(", ");
  return rows<Record<string, SqlStorageValue>>(
    sql,
    `SELECT ${CANONICAL_SELECT_LISTS[entity]} FROM ${quoteSqlIdentifier(entity)} ORDER BY ${orderBy}`,
  ).map((row) => SYNC_ENTITY_ROW_SCHEMAS[entity].parse(row));
}

export async function bootstrapEntitySnapshot(params: {
  storage: DurableObjectStorage;
}): Promise<EntityBootstrapResponse> {
  return params.storage.transaction(async () => {
    const sql = params.storage.sql;
    return EntityBootstrapResponseSchema.parse({
      mode: "snapshot",
      schemaVersion: LOCAL_DB_SCHEMA_VERSION,
      head: getEntitySyncHead(sql),
      rows: Object.fromEntries(
        SYNC_ENTITY_NAMES.map((entity) => [
          entity,
          listCanonicalRows(sql, entity),
        ]),
      ),
    });
  });
}

function publishEntityRefs(
  sql: DurableSql,
  entityRefs: readonly SyncEntityRef[],
): number {
  // Encode and validate every final fact before writing any sync metadata so
  // an oversized/invalid row rolls the whole relational transaction back.
  const recordedAt = nowIso();
  const states = entityRefs.map((entityRef) =>
    encodeState(readEntityChange(sql, entityRef), recordedAt),
  );
  for (const state of states) {
    sql.exec(
      `INSERT INTO sync_ops (sync_key, payload_json, recorded_at)
       VALUES (?, ?, ?)
       ON CONFLICT(sync_key) DO UPDATE SET
         seq = excluded.seq,
         payload_json = excluded.payload_json,
         recorded_at = excluded.recorded_at`,
      state.syncKey,
      state.payloadJson,
      recordedAt,
    );
  }
  return states.length;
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
      affected.set(encodeEntityRefSyncKey(ref), ref);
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
    const published = publishEntityRefs(params.storage.sql, entityRefs);
    return {
      value,
      published,
      head: getEntitySyncHead(params.storage.sql),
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
  };
}
