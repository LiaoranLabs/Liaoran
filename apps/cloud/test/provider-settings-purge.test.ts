import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import {
  ensureUserSqlInitialized,
  LEGACY_PROVIDER_SETTINGS_PURGE_ID,
} from "../src/lib/user-init";

function legacyRowCount(sql: SqlStorage): number {
  return [
    ...sql.exec(
      "SELECT key FROM user_preferences WHERE key = 'providers:settings'",
    ),
  ].length;
}

describe("legacy provider settings cleanup", () => {
  it("purges stored user API keys once via a durable migration marker", async () => {
    const stub = env.UserData.get(env.UserData.idFromName(crypto.randomUUID()));
    await runInDurableObject(stub, async (_instance, state) => {
      const sql = state.storage.sql;
      ensureUserSqlInitialized(sql);

      // Simulate a database initialized before the purge migration existed:
      // a stored per-user API key and no purge marker.
      sql.exec(
        "INSERT OR REPLACE INTO user_preferences (key, value, updated_at) VALUES (?, ?, ?)",
        "providers:settings",
        JSON.stringify({ openai: { apiKey: "legacy-user-secret" } }),
        new Date().toISOString(),
      );
      sql.exec(
        "DELETE FROM _migrations WHERE id = ?",
        LEGACY_PROVIDER_SETTINGS_PURGE_ID,
      );

      ensureUserSqlInitialized(sql);
      expect(legacyRowCount(sql)).toBe(0);

      // The marker is durable: post-migration writes to the key are user
      // data again and must survive the next initialization.
      sql.exec(
        "INSERT OR REPLACE INTO user_preferences (key, value, updated_at) VALUES (?, ?, ?)",
        "providers:settings",
        "{}",
        new Date().toISOString(),
      );
      ensureUserSqlInitialized(sql);
      expect(legacyRowCount(sql)).toBe(1);
    });
  });
});
