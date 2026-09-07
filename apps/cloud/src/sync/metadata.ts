import { LOCAL_DB_SCHEMA_VERSION } from "@liaoran/shared";
import type { PostgresStore } from "../lib/postgres";

/** DDL is applied once with db:init, never from a request or a DO constructor. */
export async function ensureSyncMetadata(
  store: PostgresStore,
): Promise<void> {
  await store.transaction(async () => {
    await store.sql.exec(
      "INSERT INTO sync_meta (key, value) VALUES ('schema_version', $1) ON CONFLICT (tenant_key, key) DO UPDATE SET value = excluded.value WHERE sync_meta.value <> excluded.value",
      LOCAL_DB_SCHEMA_VERSION,
    );
    await store.sql.exec(
      "INSERT INTO sync_meta (key, value) VALUES ('sync_generation', $1) ON CONFLICT (tenant_key, key) DO NOTHING",
      crypto.randomUUID().replaceAll("-", ""),
    );
  });
}
