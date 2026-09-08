import { SYNC_PROTOCOL_VERSION } from "@liaoran/shared";
import type { PostgresStore } from "../db/postgres";

/** DDL is applied once with db:init, never from a request or a DO constructor. */
export async function ensureSyncMetadata(
  store: PostgresStore,
): Promise<void> {
  await store.transaction(async () => {
    await store.sql.exec(
      `INSERT INTO sync_tenant_state (protocol_version, generation) VALUES ($1, $2)
       ON CONFLICT (tenant_key) DO UPDATE SET protocol_version = excluded.protocol_version
       WHERE sync_tenant_state.protocol_version <> excluded.protocol_version`,
      Number(SYNC_PROTOCOL_VERSION),
      crypto.randomUUID().replaceAll("-", ""),
    );
  });
}
