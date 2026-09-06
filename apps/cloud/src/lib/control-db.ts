import { drizzle as pgDrizzle } from "drizzle-orm/pg-proxy";
import type { DrizzleConfig } from "drizzle-orm";
import { PostgresStore, type PostgresBinding } from "./postgres";
import { createPgBatchExecutor, type PgBatchItem } from "./pg-batch";

export type ControlDatabase = PostgresBinding;

export function drizzle<
  Schema extends Record<string, unknown> = Record<string, never>,
>(binding: ControlDatabase, config?: DrizzleConfig<Schema>) {
  const store = new PostgresStore(binding);
  const executor = createPgBatchExecutor(async ({ sql, params, method }) => ({
    rows:
      method === "execute"
        ? await store.sql.exec(sql, ...params)
        : await store.sql.raw(sql, params),
  }));
  const db = pgDrizzle<Schema>(
    (sql, params, method) => executor.query({ sql, params, method }),
    config,
  );
  return Object.assign(db, {
    batch: <Queries extends readonly PgBatchItem[]>(queries: Queries) =>
      executor.batch(queries, (entries) =>
        store.transaction(async () => {
          const results: { rows: unknown[] }[] = [];
          for (const entry of entries)
            results.push({
              rows:
                entry.method === "execute"
                  ? await store.sql.exec(entry.sql, ...entry.params)
                  : await store.sql.raw(entry.sql, entry.params),
            });
          return results;
        }),
      ),
  });
}
