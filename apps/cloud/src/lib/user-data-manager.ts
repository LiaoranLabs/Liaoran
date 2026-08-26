import type { UserData } from "../user-data";
import type {
  AgentSyncCursorOp,
  AgentSyncCursorOpResult,
} from "../sync/agent-cursor";
import type { EntitySqlOperation } from "../sync/user-data";
import { instrumentUserDataManager } from "./sql-log";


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
}

export type UserDataManagerEnv = Pick<Env, "UserData">;

class UserDataSqlManager implements UserDataManager {
  constructor(private readonly ns: DurableObjectNamespace<UserData>) {}

  async query(userId: string, sql: string, params: unknown[] = []) {
    const stub = this.ns.get(this.ns.idFromName(userId));
    return stub.query(sql, params);
  }

  async entityBatch(
    userId: string,
    operations: readonly EntitySqlOperation[],
  ) {
    const stub = this.ns.get(this.ns.idFromName(userId));


    return stub.entityBatch(operations, userId);
  }

  async agentSyncCursor(userId: string, op: AgentSyncCursorOp) {
    const stub = this.ns.get(this.ns.idFromName(userId));



    return (await stub.agentSyncCursor(op)) as AgentSyncCursorOpResult;
  }

  doIdFor(userId: string): string {
    return this.ns.idFromName(userId).toString();
  }
}

export function getUserDataManager(env: UserDataManagerEnv): UserDataManager {
  return instrumentUserDataManager(
    new UserDataSqlManager(env.UserData),
    env,
  );
}
