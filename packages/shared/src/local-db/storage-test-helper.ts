import type { SqliteSyncStorage } from "./sync-storage.ts";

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
