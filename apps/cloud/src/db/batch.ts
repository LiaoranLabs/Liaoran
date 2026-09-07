import type { BatchItem } from "drizzle-orm/batch";
import { AsyncLocalStorage } from "node:async_hooks";

export type PgBatchItem = BatchItem<"pg"> & { execute(): Promise<unknown> };
export type PgBatchResults<Queries extends readonly PgBatchItem[]> = {
  [Index in keyof Queries]: Queries[Index]["_"]["result"];
};
export interface PgBatchQuery {
  sql: string;
  params: unknown[];
  method?: "all" | "execute";
}
type Result = { rows: unknown[] };
type Capture = (query: PgBatchQuery) => Promise<Result>;

/** Capture each PostgreSQL query once (including generated defaults), then let Drizzle map
 * its RETURNING rows. pg-proxy itself has no batch API. Context is async-local,
 * so overlapping batches cannot exchange SQL, tenant context, or results. */
export function createPgBatchExecutor(query: Capture) {
  const captures = new AsyncLocalStorage<Capture>();
  return {
    query: (entry: PgBatchQuery) => (captures.getStore() ?? query)(entry),
    async batch<Queries extends readonly PgBatchItem[]>(
      statements: Queries,
      execute: (queries: PgBatchQuery[]) => Promise<Result[]>,
    ): Promise<PgBatchResults<Queries>> {
      if (statements.length === 0) return [] as PgBatchResults<Queries>;
      const pending = new Map<
        number,
        {
          entry: PgBatchQuery;
          resolve: (value: Result) => void;
          reject: (error: unknown) => void;
        }
      >();
      let failed = false;
      const reject = (error: unknown) => {
        failed = true;
        for (const item of pending.values()) item.reject(error);
      };
      const result = statements.map((statement, index) =>
        captures.run(
          async (entry) => {
            if (failed || pending.has(index))
              throw new Error("Invalid PostgreSQL batch execution");
            const response = new Promise<Result>((resolve, reject) =>
              pending.set(index, { entry, resolve, reject }),
            );
            if (pending.size === statements.length) {
              const ordered = statements.map((_, i) => pending.get(i)!);
              void execute(ordered.map((item) => item.entry))
                .then((results) => {
                  if (results.length !== ordered.length)
                    throw new Error("PostgreSQL batch result count mismatch");
                  ordered.forEach((item, i) => item.resolve(results[i]!));
                })
                .catch(reject);
            }
            return response;
          },
          () =>
            Promise.resolve()
              .then(() => statement.execute())
              .catch((error) => {
                reject(error);
                throw error;
              }),
        ),
      );
      return Promise.all(result) as Promise<PgBatchResults<Queries>>;
    },
  };
}
