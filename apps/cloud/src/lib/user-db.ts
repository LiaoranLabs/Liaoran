import { AsyncLocalStorage } from "node:async_hooks";
import { drizzle as proxyDrizzle } from "drizzle-orm/pg-proxy";
import { createPgBatchExecutor, type PgBatchItem } from "./pg-batch";
import type { SyncEntityName } from "@liaoran/shared";
import * as userSchema from "../db/user/schema";
import type {
  AgentSyncCursorOp,
  AgentSyncCursorOpResult,
} from "../sync/agent-cursor";
import type { EntitySqlOperation } from "../sync/user-data";
import type { UserDataManager } from "./user-data-manager";

type BaseUserDb = ReturnType<typeof proxyDrizzle<typeof userSchema>>;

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

interface UserDbExecutor {
  query(sql: string, params: unknown[]): Promise<{ rows: unknown[][] }>;
  transaction<T>(run: () => Promise<T>): Promise<T>;
  entityBatch(
    operations: readonly EntitySqlOperation[],
  ): Promise<{ results: Array<{ rows: unknown[][] }> }>;

  agentSyncCursor(op: AgentSyncCursorOp): Promise<AgentSyncCursorOpResult>;
}

const ENTITY_SYNC_TRANSACTION = Symbol("liaoran.entity-sync-transaction");
const AGENT_SYNC_CURSOR = Symbol("liaoran.agent-sync-cursor");

type EntitySyncTransactionRunner = <Entries extends EntitySyncStatements>(
  entries: Entries,
) => Promise<EntitySyncResults<Entries>>;

export type UserDb = BaseUserDb & {
  sqlTransaction<T>(run: () => Promise<T>): Promise<T>;
  [ENTITY_SYNC_TRANSACTION]: EntitySyncTransactionRunner;
  [AGENT_SYNC_CURSOR]: (
    op: AgentSyncCursorOp,
  ) => Promise<AgentSyncCursorOpResult>;
};

export function createUserDbProxy(executor: UserDbExecutor): UserDb {
  const sqlTransactions = new AsyncLocalStorage<boolean>();
  const assertOutsideSqlTransaction = () => {
    if (sqlTransactions.getStore()) {
      throw new Error("Sync operations must use an entity sync transaction");
    }
  };
  const executorBatch = createPgBatchExecutor(({ sql, params }) =>
    executor.query(sql, params),
  );
  const db = proxyDrizzle(
    (sql, params) => executorBatch.query({ sql, params }),
    { schema: userSchema },
  ) as UserDb;
  db.sqlTransaction = (run) =>
    executor.transaction(() => sqlTransactions.run(true, run));
  Object.defineProperty(db, ENTITY_SYNC_TRANSACTION, {
    enumerable: false,
    value: async <Entries extends EntitySyncStatements>(entries: Entries) => {
      assertOutsideSqlTransaction();
      return executorBatch.batch(
        entries.map((entry) => entry.statement),
        async (batch) =>
          (
            await executor.entityBatch(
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
    value: (op: AgentSyncCursorOp) => {
      assertOutsideSqlTransaction();
      return executor.agentSyncCursor(op);
    },
  });
  return db;
}

export function runAgentSyncCursorOp(
  db: UserDb,
  op: AgentSyncCursorOp,
): Promise<AgentSyncCursorOpResult> {
  return db[AGENT_SYNC_CURSOR](op);
}

export function runEntitySyncTransaction<Entries extends EntitySyncStatements>(
  db: UserDb,
  entries: Entries,
): Promise<EntitySyncResults<Entries>> {
  return db[ENTITY_SYNC_TRANSACTION](entries);
}

export async function runEntityWrite<Q extends PgBatchItem>(
  db: UserDb,
  entry: EntitySyncStatement<Q>,
): Promise<Q["_"]["result"]> {
  const [result] = await runEntitySyncTransaction(db, [entry] as const);
  return result;
}

export async function getUserDb(
  userId: string,
  userData: UserDataManager,
): Promise<UserDb> {
  return createUserDbProxy({
    query: (sql, params) => userData.query(userId, sql, params),
    transaction: (run) => userData.transaction(userId, run),
    entityBatch: (operations) => userData.entityBatch(userId, operations),
    agentSyncCursor: (op) => userData.agentSyncCursor(userId, op),
  });
}
