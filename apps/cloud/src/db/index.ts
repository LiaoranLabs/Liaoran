import type { SyncEntityName } from "@liaoran/shared";
import type { DrizzleConfig } from "drizzle-orm";
import { drizzle as pgDrizzle } from "drizzle-orm/pg-proxy";
import { AsyncLocalStorage } from "node:async_hooks";
import { instrumentPostgresForSqlLog } from "../lib/sql-log";
import {
  applyAgentSyncCursorOp,
  type AgentSyncCursorOp,
  type AgentSyncCursorOpResult,
} from "../sync/agent-cursor";
import { ensureSyncMetadata } from "../sync/metadata";
import { executeTenantSql, type EntitySqlOperation } from "../sync/user-data";
import {
  createPgBatchExecutor,
  type PgBatchItem,
  type PgBatchQuery,
} from "./batch";
import { PostgresStore, type PostgresBinding } from "./postgres";
import * as tenantSchema from "./schema/tenant";

export type { PostgresBinding } from "./postgres";
export type DatabaseEnv = Pick<Env, "HYPERDRIVE" | "UserData">;

/** Global tables are shared; callers must enforce authentication/authorization. */
export function createGlobalDb<
  Schema extends Record<string, unknown> = Record<string, never>,
>(binding: PostgresBinding, config?: DrizzleConfig<Schema>) {
  const store = new PostgresStore(binding);
  const query = async ({ sql, params, method }: PgBatchQuery) => ({
    rows:
      method === "execute"
        ? await store.sql.exec(sql, ...params)
        : await store.sql.raw(sql, params),
  });
  const executor = createPgBatchExecutor(query);
  const db = pgDrizzle<Schema>(
    (sql, params, method) => executor.query({ sql, params, method }),
    config,
  );
  return Object.assign(db, {
    batch: <Queries extends readonly PgBatchItem[]>(queries: Queries) =>
      executor.batch(queries, (entries) =>
        store.transaction(async () => {
          const results = [];
          for (const entry of entries) results.push(await query(entry));
          return results;
        }),
      ),
  });
}

type BaseTenantDb = ReturnType<typeof pgDrizzle<typeof tenantSchema>>;
export interface EntitySyncStatement<Q extends PgBatchItem = PgBatchItem> {
  entity: SyncEntityName;
  statement: Q;
  previousKeys?: readonly (readonly string[])[];
  previousKeyFromReturned?: readonly ({ column: string } | { value: string })[];
}
type EntitySyncStatements = readonly [
  EntitySyncStatement,
  ...EntitySyncStatement[],
];
type EntitySyncResults<Entries extends EntitySyncStatements> = {
  [Index in keyof Entries]: Entries[Index] extends EntitySyncStatement<infer Q>
    ? Q["_"]["result"]
    : never;
};
type EntityWriter = (operations: readonly EntitySqlOperation[]) => Promise<{
  results: Array<{ rows: unknown[][] }>;
}>;
const ENTITY_SYNC_TRANSACTION = Symbol("liaoran.entity-sync-transaction");
const AGENT_SYNC_CURSOR = Symbol("liaoran.agent-sync-cursor");
type EntitySyncTransactionRunner = <Entries extends EntitySyncStatements>(
  entries: Entries,
) => Promise<EntitySyncResults<Entries>>;

export type TenantDb = BaseTenantDb & {
  sqlTransaction<T>(run: () => PromiseLike<T>): Promise<T>;
  [ENTITY_SYNC_TRANSACTION]: EntitySyncTransactionRunner;
  [AGENT_SYNC_CURSOR](op: AgentSyncCursorOp): Promise<AgentSyncCursorOpResult>;
};

/** SQL stays on this store; only synchronized entity publication uses the writer. */
export function createTenantDb(
  store: PostgresStore,
  writeEntities: EntityWriter,
): TenantDb {
  if (!store.tenantKey) throw new Error("Tenant database requires a user ID");
  const sqlTransactions = new AsyncLocalStorage<boolean>();
  const executor = createPgBatchExecutor(({ sql, params }) =>
    executeTenantSql({ storage: store, statement: sql, values: params }),
  );
  const db = pgDrizzle((sql, params) => executor.query({ sql, params }), {
    schema: tenantSchema,
  }) as TenantDb;
  db.sqlTransaction = (run) =>
    store.transaction(() => sqlTransactions.run(true, async () => await run()));
  Object.defineProperty(db, ENTITY_SYNC_TRANSACTION, {
    enumerable: false,
    value: async <Entries extends EntitySyncStatements>(entries: Entries) => {
      if (sqlTransactions.getStore()) {
        throw new Error("Sync operations must use an entity sync transaction");
      }
      return executor.batch(
        entries.map((entry) => entry.statement),
        async (batch) =>
          (
            await writeEntities(
              batch.map(({ sql, params }, index) => ({
                entity: entries[index]!.entity,
                statement: sql,
                values: params.map((value) => {
                  if (
                    value === null ||
                    typeof value === "string" ||
                    typeof value === "number" ||
                    typeof value === "boolean"
                  )
                    return value;
                  throw new Error("Invalid PostgreSQL entity parameter");
                }),
                previousKeys: entries[index]!.previousKeys,
                previousKeyFromReturned:
                  entries[index]!.previousKeyFromReturned,
              })),
            )
          ).results,
      );
    },
  });
  Object.defineProperty(db, AGENT_SYNC_CURSOR, {
    enumerable: false,
    value: (op: AgentSyncCursorOp) =>
      store.transaction(async () => {
        await ensureSyncMetadata(store);
        return await applyAgentSyncCursorOp(store.sql, op);
      }),
  });
  return db;
}

export async function getTenantDb(
  userId: string,
  env: DatabaseEnv,
): Promise<TenantDb> {
  instrumentPostgresForSqlLog(env);
  return createTenantDb(
    new PostgresStore(env.HYPERDRIVE, userId),
    (operations) =>
      env.UserData.get(env.UserData.idFromName(userId)).entityBatch(
        operations,
        userId,
      ),
  );
}

export function runAgentSyncCursorOp(db: TenantDb, op: AgentSyncCursorOp) {
  return db[AGENT_SYNC_CURSOR](op);
}
export function runEntitySyncTransaction<Entries extends EntitySyncStatements>(
  db: TenantDb,
  entries: Entries,
): Promise<EntitySyncResults<Entries>> {
  return db[ENTITY_SYNC_TRANSACTION](entries);
}
export async function runEntityWrite<Q extends PgBatchItem>(
  db: TenantDb,
  entry: EntitySyncStatement<Q>,
): Promise<Q["_"]["result"]> {
  const [result] = await runEntitySyncTransaction(db, [entry] as const);
  return result;
}
