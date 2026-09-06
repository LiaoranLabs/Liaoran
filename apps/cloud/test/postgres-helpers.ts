import { env } from "cloudflare:test";
import { PostgresStore } from "../src/lib/postgres";
import { Client } from "pg";
import { inject } from "vitest";

/** Direct tenant SQL for fixtures that intentionally bypass sync tracking. */
export function userStore(stub: { id: DurableObjectId }): PostgresStore {
  return new PostgresStore(env.HYPERDRIVE, stub.id.toString());
}

export function controlStore(): PostgresStore {
  return new PostgresStore(env.HYPERDRIVE);
}

/** Administrative fixture operations must stay inside the disposable test DB. */
export async function withTestAdmin<T>(
  run: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    connectionString: env.HYPERDRIVE.connectionString,
  });
  try {
    await client.connect();
    const {
      rows: [row],
    } = await client.query("SELECT current_database() AS name");
    if (
      !row ||
      row.name !== inject("testPostgresDatabase") ||
      !/^liaoran_test_[0-9a-f]{32}$/.test(row.name)
    ) {
      throw new Error(
        "Refusing administrative access outside the disposable test database",
      );
    }
    return await run(client);
  } finally {
    await client.end();
  }
}
