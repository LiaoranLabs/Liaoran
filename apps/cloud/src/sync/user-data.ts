import {
  modelIdFromKey,
  toSyncModelRow,
  type SyncEntityRef,
} from "@liaoran/shared";
import { fetchDeltas, type DeltaPacket } from "@liaoran/sync/server";
import type { PostgresStore } from "../db/postgres";
import { TenantSyncStorage } from "./engine-adapter";
import {
  first,
  readEntityChange,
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
export async function publishEntityStates(
  storage: PostgresStore,
  refs: readonly SyncEntityRef[],
): Promise<number> {
  if (!storage.inTransaction)
    throw new Error("Entity publication requires a transaction");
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
