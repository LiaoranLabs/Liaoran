import {
  SYNC_ENTITY_NAMES,
  SyncEntityRefSchema,
  encodeEntitySyncKey,
  modelIdFromKey,
  toSyncModelRow,
  type SyncEntityName,
  type SyncEntityRef,
} from "@liaoran/shared";
import { fetchDeltas, type DeltaPacket } from "@liaoran/sync/server";
import type { PostgresSql, PostgresStore, SqlValue } from "../db/postgres";
import { TenantSyncStorage } from "./engine-adapter";
import {
  first,
  readEntityChange,
  entityRefFromRow,
  getEntitySyncHead,
  maybePruneHistory,
  readOrCreateSyncGeneration,
  readSyncHistoryPrunedThrough,
} from "./state";
import { EntityMutationRejectedError } from "./errors";
export * from "./state";
export { executeEntityMutation, SyncMutationRequestSchema } from "./mutate";
export { syncBootstrap } from "./bootstrap";
export { EntityMutationRejectedError } from "./errors";

export interface EntitySyncRecorder {
  record(ref: SyncEntityRef): void;
  recordMany(refs: Iterable<SyncEntityRef>): void;
  recordRows(
    entity: SyncEntityName,
    rows: Iterable<Record<string, unknown>>,
  ): void;
}
interface EntitySyncTransactionContext extends EntitySyncRecorder {
  sql: PostgresSql;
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

/** The engine emits wire deltas from tenant-scoped, byte-bounded pages. */
export async function pullEntityChanges(params: {
  storage: PostgresStore;
  since: number;
  generation?: string;
}): Promise<DeltaPacket & { generation: string }> {
  return params.storage.transaction(async () => {
    if (!Number.isSafeInteger(params.since) || params.since < 0)
      throw new EntityMutationRejectedError(
        "Invalid sync cursor",
        400,
        "invalid_cursor",
      );
    const sql = params.storage.sql;
    const generation = await readOrCreateSyncGeneration(sql);
    await maybePruneHistory(sql);
    const head = await getEntitySyncHead(sql);
    if (
      params.generation !== generation ||
      params.since > head ||
      params.since < (await readSyncHistoryPrunedThrough(sql))
    )
      throw new EntityMutationRejectedError(
        "Sync history requires bootstrap",
        409,
        "BOOTSTRAP_REQUIRED",
      );
    return {
      ...(await fetchDeltas(
        new TenantSyncStorage(params.storage),
        BigInt(params.since),
        500,
      )),
      generation,
    };
  });
}

/** Server/Agent SQL writers publish to the same canonical action log. */
async function publishEntityStates(
  storage: PostgresStore,
  refs: readonly SyncEntityRef[],
): Promise<number> {
  const syncStorage = new TenantSyncStorage(storage);
  let published = 0;
  for (const ref of refs) {
    const change = await readEntityChange(storage.sql, ref);
    const modelId = modelIdFromKey(ref.entity, ref.key);
    const data =
      change.op === "put"
        ? toSyncModelRow(ref.entity, change.row)
        : { id: modelId };
    const previous = await first<{
      change_kind: string;
      document: Record<string, unknown>;
    }>(
      storage.sql,
      "SELECT change_kind, document FROM sync_entity_changes WHERE entity = $1 AND record_id = $2 ORDER BY position DESC LIMIT 1",
      ref.entity,
      modelId,
    );
    const action =
      change.op === "delete"
        ? "D"
        : previous && previous.change_kind !== "delete"
          ? "U"
          : "I";
    if (
      previous &&
      (previous.change_kind === "delete") === (action === "D") &&
      Object.keys(previous.document).length === Object.keys(data).length &&
      Object.entries(data).every(
        ([key, value]) => previous.document[key] === value,
      )
    )
      continue;
    await syncStorage.appendAction({
      modelName: ref.entity,
      modelId,
      action,
      data,
      clientId: null,
      clientTxId: null,
    });
    published++;
  }
  return published;
}
export async function withEntitySyncTransaction<T>(params: {
  storage: PostgresStore;
  run: (context: EntitySyncTransactionContext) => T | Promise<T>;
}): Promise<EntitySyncExecution<T>> {
  return params.storage.transaction(async () => {
    const affected = new Map<string, SyncEntityRef>();
    const record = (raw: SyncEntityRef) => {
      const ref = SyncEntityRefSchema.parse(raw);
      affected.set(encodeEntitySyncKey(ref), ref);
    };
    const recorder: EntitySyncRecorder = {
      record,
      recordMany(refs) {
        for (const ref of refs) record(ref);
      },
      recordRows(entity, rows) {
        for (const row of rows) record(entityRefFromRow(entity, row));
      },
    };
    const value = await params.run({
      sql: params.storage.sql,
      ...recorder,
    });
    const changed = [...affected.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, ref]) => ref);
    const published = await publishEntityStates(params.storage, changed);
    return {
      value,
      published,
      head: await getEntitySyncHead(params.storage.sql),
      changed,
    };
  });
}
const PROTECTED_ENTITY_TABLES = new Set<string>(SYNC_ENTITY_NAMES);
const PROTECTED_SYNC_TABLES = new Set<string>([
  "sync_entity_changes",
  "sync_tenant_state",
  "sync_batch_receipts",
]);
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
      while (index < statement.length && statement[index] !== "\n")
        index += 1;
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
export interface TenantSqlResult {
  rows: unknown[][];
}
export async function executeTenantSql(params: {
  storage: PostgresStore;
  statement: string;
  values?: readonly unknown[];
}): Promise<TenantSqlResult> {
  const inspection = inspectSqlWrite(params.statement);
  if (inspection.entityWrites.length > 0) {
    throw new Error(
      "Synchronized entity writes require an explicit entity transaction",
    );
  }
  return {
    rows: await params.storage.sql.raw(params.statement, params.values),
  };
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
        results.push({
          rows: returnedRows.map((row) => Object.values(row)),
        });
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
