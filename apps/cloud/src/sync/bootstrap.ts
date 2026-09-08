import { SYNC_PROTOCOL_VERSION } from "@liaoran/shared";
import { streamBootstrap } from "@liaoran/sync/server";
import type { PostgresStore } from "../db/postgres";
import { createSyncModels, TenantSyncStorage } from "./engine-adapter";
import {
  readOrCreateSyncGeneration,
  readSyncHistoryPrunedThrough,
} from "./state";

/** Stream the sync bootstrap protocol with app generation fencing.
 * No open DB transaction spans the HTTP stream. Keyset/touched filtering
 * and full canonical deltas reconstruct rows that change during the snapshot.
 */
export async function* syncBootstrap(
  storage: PostgresStore,
): AsyncGenerator<string> {
  const generation = await storage.transaction(() =>
    readOrCreateSyncGeneration(storage.sql),
  );
  let first = true;
  let head = 0;
  let rowCount = 0;
  for await (const line of streamBootstrap(
    new TenantSyncStorage(storage),
    createSyncModels(storage),
    SYNC_PROTOCOL_VERSION,
  )) {
    if (first) {
      const metadata = JSON.parse(line) as { lastSyncId: string };
      head = Number(metadata.lastSyncId);
      yield JSON.stringify({ _metadata_: { ...metadata, generation } }) +
        "\n";
      first = false;
    } else {
      rowCount++;
      yield line + "\n";
    }
  }
  // GC may run between stream pages. An incomplete snapshot must not be installed.
  await storage.transaction(async () => {
    if (
      (await readOrCreateSyncGeneration(storage.sql)) !== generation ||
      (await readSyncHistoryPrunedThrough(storage.sql)) > head
    )
      throw new Error("Bootstrap history changed; retry snapshot");
  });
  yield JSON.stringify({ type: "end", rowCount }) + "\n";
}
