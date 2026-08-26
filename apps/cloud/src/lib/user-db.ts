import { drizzle as proxyDrizzle } from "drizzle-orm/sqlite-proxy";
import type { BatchItem } from "drizzle-orm/batch";
import type { SyncEntityName } from "@liaoran/shared";
import * as userSchema from "../db/user/schema";
import type {
  AgentSyncCursorOp,
  AgentSyncCursorOpResult,
} from "../sync/agent-cursor";
import type { EntitySqlOperation } from "../sync/user-data";
import type { UserDataManager } from "./user-data-manager";
import { ensureUserDbInitialized } from "./user-init";


type BaseUserDb = ReturnType<typeof proxyDrizzle<typeof userSchema>>;
type SqliteBatchItem = BatchItem<"sqlite">;

export interface EntitySyncStatement<Q extends SqliteBatchItem = SqliteBatchItem> {
  entity: SyncEntityName;
  statement: Q;
  previousKeys?: readonly (readonly string[])[];
  previousKeyFromReturned?: readonly (
    | { column: string }
    | { value: string }
  )[];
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
  query(
    sql: string,
    params: unknown[],
  ): Promise<{ rows: unknown[][] }>;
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
  [ENTITY_SYNC_TRANSACTION]: EntitySyncTransactionRunner;
  [AGENT_SYNC_CURSOR]: (
    op: AgentSyncCursorOp,
  ) => Promise<AgentSyncCursorOpResult>;
};

export function createUserDbProxy(executor: UserDbExecutor): UserDb {
  const query = async (sql: string, params: unknown[], method: string) => {
    const result = await executor.query(sql, params);
    if (method === "get") return { rows: result.rows[0] ?? [] };
    return result;
  };
  const db = proxyDrizzle(query, { schema: userSchema }) as UserDb;
  Object.defineProperty(db, ENTITY_SYNC_TRANSACTION, {
    enumerable: false,
    value: async <Entries extends EntitySyncStatements>(entries: Entries) => {
      const batchDb = proxyDrizzle(
        query,
        async (batch) => {
          if (batch.length !== entries.length) {
            throw new Error(
              "Entity transaction metadata does not match its SQL batch",
            );
          }
          const operations: EntitySqlOperation[] = batch.map(
            ({ sql, params }, index) => {
              const entry = entries[index]!;
              return {
                entity: entry.entity,
                statement: sql,
                values: params,
                previousKeys: entry.previousKeys,
                previousKeyFromReturned: entry.previousKeyFromReturned,
              };
            },
          );
          return (await executor.entityBatch(operations)).results;
        },
        { schema: userSchema },
      );
      return batchDb.batch(
        entries.map((entry) => entry.statement) as unknown as [
          SqliteBatchItem,
          ...SqliteBatchItem[],
        ],
      ) as Promise<EntitySyncResults<Entries>>;
    },
  });
  Object.defineProperty(db, AGENT_SYNC_CURSOR, {
    enumerable: false,
    value: executor.agentSyncCursor.bind(executor),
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

export async function runEntityWrite<Q extends SqliteBatchItem>(
  db: UserDb,
  entry: EntitySyncStatement<Q>,
): Promise<Q["_"]["result"]> {
  const [result] = await runEntitySyncTransaction(db, [entry] as const);
  return result;
}












const initializedDbs = new Set<string>();
const initializingDbs = new Map<string, Promise<void>>();

async function ensureInitializedOnce(
  userData: UserDataManager,
  userDataId: string,
): Promise<void> {
  if (initializedDbs.has(userDataId)) return;
  const existing = initializingDbs.get(userDataId);
  if (existing) {
    await existing;
    return;
  }
  const initialization = ensureUserDbInitialized(userData, userDataId)
    .then(() => {
      initializedDbs.add(userDataId);
    })
    .finally(() => {
      initializingDbs.delete(userDataId);
    });
  initializingDbs.set(userDataId, initialization);
  await initialization;
}

function createUserDbForUserDataId(
  userData: UserDataManager,
  userDataId: string,
): UserDb {
  return createUserDbProxy({
    query: (sql, params) => userData.query(userDataId, sql, params),
    entityBatch: (operations) => userData.entityBatch(userDataId, operations),
    agentSyncCursor: (op) => userData.agentSyncCursor(userDataId, op),
  });
}

export async function getUserDbByUserDataId(
  userData: UserDataManager,
  userDataId: string,
): Promise<UserDb> {
  await ensureInitializedOnce(userData, userDataId);
  return createUserDbForUserDataId(userData, userDataId);
}




export async function getUserDb(
  userId: string,
  userData: UserDataManager,
) {
  return getUserDbByUserDataId(userData, userId);
}
