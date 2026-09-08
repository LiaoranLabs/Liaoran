import type { Transaction } from "@liaoran/sync/core";
import type { SqliteSyncStorage } from "./sync-storage.ts";
import type { LocalSqliteAdapter } from "./types.ts";

export async function readReplicaOutbox(
  adapter: LocalSqliteAdapter,
): Promise<Transaction[]> {
  const batches = await adapter.select<{ transactions_json: string }>(
    "SELECT transactions_json FROM replica_batches ORDER BY position",
  );
  return batches.flatMap(
    ({ transactions_json }) => JSON.parse(transactions_json) as Transaction[],
  );
}

export async function readReplicaState(adapter: LocalSqliteAdapter): Promise<{
  client_id: string;
  format_version: number;
  bootstrap_complete: number;
}> {
  const [state] = await adapter.select<{
    client_id: string;
    format_version: number;
    bootstrap_complete: number;
  }>(
    "SELECT client_id,format_version,bootstrap_complete FROM replica_state WHERE singleton=1",
  );
  if (!state) throw new Error("Replica checkpoint is missing");
  return state;
}

export function putReplicaDocument(
  storage: SqliteSyncStorage,
  modelName: string,
  row: Record<string, unknown>,
): Promise<void> {
  return storage.commitSyncBatch([{ type: "put", modelName, data: row }], {});
}

export async function getReplicaDocument<T = Record<string, unknown>>(
  storage: SqliteSyncStorage,
  modelName: string,
  id: string,
): Promise<T | null> {
  const rows = await storage.getAll<Record<string, unknown>>(modelName);
  return (rows.find((row) => row.id === id) as T | undefined) ?? null;
}
