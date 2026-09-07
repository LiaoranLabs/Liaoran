import type {
  AgentSyncCursorOp,
  AgentSyncCursorOpResult,
} from "../sync/agent-cursor";
import { executeUserSql, type EntitySqlOperation } from "../sync/user-data";
import { instrumentPostgresForSqlLog } from "./sql-log";
import { PostgresStore } from "./postgres";

export interface UserDataManager {
  query(
    userId: string,
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: unknown[][] }>;

  entityBatch(
    userId: string,
    operations: readonly EntitySqlOperation[],
  ): Promise<{ results: Array<{ rows: unknown[][] }> }>;

  agentSyncCursor(
    userId: string,
    op: AgentSyncCursorOp,
  ): Promise<AgentSyncCursorOpResult>;

  doIdFor(userId: string): string;
  transaction<T>(userId: string, run: () => Promise<T>): Promise<T>;
}

export type UserDataManagerEnv = Pick<Env, "UserData" | "HYPERDRIVE">;

class UserDataSqlManager implements UserDataManager {
  private readonly stores = new Map<string, PostgresStore>();

  constructor(private readonly env: UserDataManagerEnv) {}

  private storeFor(userId: string): PostgresStore {
    let store = this.stores.get(userId);
    if (!store) {
      store = new PostgresStore(this.env.HYPERDRIVE, this.doIdFor(userId));
      this.stores.set(userId, store);
    }
    return store;
  }

  async query(userId: string, sql: string, params: unknown[] = []) {
    const result = await executeUserSql({
      storage: this.storeFor(userId),
      statement: sql,
      values: params,
    });
    return { rows: result.rows };
  }

  transaction<T>(userId: string, run: () => Promise<T>): Promise<T> {
    return this.storeFor(userId).transaction(run);
  }

  async entityBatch(userId: string, operations: readonly EntitySqlOperation[]) {
    const stub = this.env.UserData.get(this.env.UserData.idFromName(userId));

    return stub.entityBatch(operations, userId);
  }

  async agentSyncCursor(userId: string, op: AgentSyncCursorOp) {
    const stub = this.env.UserData.get(this.env.UserData.idFromName(userId));

    return (await stub.agentSyncCursor(op)) as AgentSyncCursorOpResult;
  }

  doIdFor(userId: string): string {
    return this.env.UserData.idFromName(userId).toString();
  }
}

export function getUserDataManager(env: UserDataManagerEnv): UserDataManager {
  instrumentPostgresForSqlLog(env);
  return new UserDataSqlManager(env);
}
