import type { SchemaDefinition, TransactionBatch } from "@liaoran/sync/core";
import {
  SYNC_ENTITY_NAMES,
  SYNC_ENTITY_COLUMNS,
  SYNC_ENTITY_ROW_SCHEMAS,
  SYNC_PRIMARY_KEYS,
  type SyncEntityName,
  type SyncEntityRow,
} from "../entity-schema.ts";
import {
  entityRefFromCanonicalChange,
  type CanonicalEntityChange,
} from "../oplog.ts";

export const SYNC_PROTOCOL_VERSION = "10";

/** Use the same wire representation before persisting and before sending a batch. */
export function toSyncMutationRequest(
  batch: Pick<TransactionBatch, "batchId" | "transactions">,
) {
  if (batch.transactions.length < 1 || batch.transactions.length > 10_000)
    throw Object.assign(
      new Error(
        "Local mutation batch must contain between 1 and 10000 transactions",
      ),
      { code: "INVALID_MUTATION_BATCH" },
    );
  const wire = {
    batchId: batch.batchId,
    transactions: batch.transactions.map(
      ({ clientTxId, clientId, modelName, modelId, action, payload }) => ({
        clientTxId,
        clientId,
        modelName,
        modelId,
        action:
          action === "I"
            ? "INSERT"
            : action === "U"
              ? "UPDATE"
              : action === "D"
                ? "DELETE"
                : action,
        payload,
      }),
    ),
  };
  if (new TextEncoder().encode(JSON.stringify(wire)).byteLength > 1_000_000)
    throw Object.assign(
      new Error("Local mutation batch exceeds the 1000000-byte request limit"),
      { code: "INVALID_MUTATION_BATCH" },
    );
  return wire;
}

export const SYNC_SCHEMA: SchemaDefinition = {
  models: Object.fromEntries(
    SYNC_ENTITY_NAMES.map((entity) => [
      entity,
      {
        loadStrategy: "instant",
        primaryKey: "id",
        schemaVersion: 10,
        fields: Object.fromEntries(
          [
            "id",
            ...SYNC_ENTITY_COLUMNS[entity].map(({ property }) => property),
          ].map((field) => [field, {}]),
        ),
      },
    ]),
  ),
};

export function syncModelName(value: string): SyncEntityName {
  if (!(SYNC_ENTITY_NAMES as readonly string[]).includes(value))
    throw new Error("Unknown sync model: " + value);
  return value as SyncEntityName;
}

export function modelIdFromKey(
  entity: SyncEntityName,
  key: readonly string[],
): string {
  if (
    key.length !== SYNC_PRIMARY_KEYS[entity].length ||
    key.some((part) => !part)
  )
    throw new Error("Invalid sync model key");
  return entity === "task_labels" ? JSON.stringify(key) : key[0]!;
}

export function keyFromModelId(
  entity: SyncEntityName,
  modelId: string,
): string[] {
  const key: unknown =
    entity === "task_labels" ? JSON.parse(modelId) : [modelId];
  if (
    !Array.isArray(key) ||
    key.length !== SYNC_PRIMARY_KEYS[entity].length ||
    key.some((part) => typeof part !== "string" || !part)
  ) {
    throw new Error("Invalid sync model ID");
  }
  return key;
}

export function toSyncModelRow<E extends SyncEntityName>(
  entity: E,
  value: SyncEntityRow<E>,
): Record<string, unknown> & { id: string } {
  const row = SYNC_ENTITY_ROW_SCHEMAS[entity].parse(value) as Record<
    string,
    unknown
  >;
  const key = SYNC_PRIMARY_KEYS[entity].map((field) => row[field] as string);
  return { ...row, id: modelIdFromKey(entity, key) };
}

export function fromSyncModelRow<E extends SyncEntityName>(
  entity: E,
  value: Record<string, unknown>,
): SyncEntityRow<E> {
  const row = { ...value };
  if (entity === "labels" || entity === "task_labels") delete row.id;
  const parsed = SYNC_ENTITY_ROW_SCHEMAS[entity].parse(row) as SyncEntityRow<E>;
  if (value.id !== toSyncModelRow(entity, parsed).id)
    throw new Error("Sync row ID does not match its key");
  return parsed;
}

export interface AtomicModelMutation {
  modelName: string;
  modelId: string;
  action: "I" | "U" | "D";
  payload: Record<string, unknown>;
}

/** Translate the existing business action API; the SDK owns transactions/replay. */
export function toAtomicModelMutations(
  changes: readonly CanonicalEntityChange[],
  read: (modelName: string, modelId: string) => Record<string, unknown> | null,
  onOperation?: (change: CanonicalEntityChange) => void,
): AtomicModelMutation[] {
  const operations: AtomicModelMutation[] = [];
  const stagedRows = new Map<string, Record<string, unknown> | null>();
  for (const change of changes) {
    const operationCount = operations.length;
    const ref = entityRefFromCanonicalChange(change);
    const modelId = modelIdFromKey(ref.entity, ref.key);
    const modelKey = JSON.stringify([ref.entity, modelId]);
    if (change.op === "delete") {
      operations.push({
        modelName: change.entity,
        modelId,
        action: "D",
        payload: {},
      });
      stagedRows.set(modelKey, null);
      onOperation?.(change);
      continue;
    }
    const row = toSyncModelRow(change.entity, change.row);
    const current = stagedRows.has(modelKey)
      ? stagedRows.get(modelKey)
      : read(change.entity, modelId);
    // A later change in this same business action sees preceding puts/deletes.
    stagedRows.set(modelKey, row);
    if (!current)
      operations.push({
        modelName: change.entity,
        modelId,
        action: "I",
        payload: row,
      });
    else {
      const keyFields = new Set<string>([
        "id",
        ...SYNC_PRIMARY_KEYS[change.entity],
      ]);
      const payload = Object.fromEntries(
        Object.entries(row).filter(
          ([field, value]) => !keyFields.has(field) && current[field] !== value,
        ),
      );
      if (Object.keys(payload).length)
        operations.push({
          modelName: change.entity,
          modelId,
          action: "U",
          payload,
        });
    }
    if (operations.length !== operationCount) onOperation?.(change);
  }
  return operations;
}
