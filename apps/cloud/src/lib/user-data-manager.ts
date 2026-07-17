import type { UserData } from "../user-data";
import type { EntitySqlOperation } from "../sync/user-data";
import { instrumentUserDataManager } from "./sql-log";

export type LocationHint = "apac" | "wnam" | "enam" | "weur" | "eeur" | "oc";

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

  // Hex id of this user's UserData DO (idFromName(userId)). Persisted on the
  // control-DB user row so DO-id → user attribution stays an indexed lookup.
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
    // userId rides along so the DO can attribute derived state (reminder
    // push ownership) without a separate reconcile round trip.
    return stub.entityBatch(operations, userId);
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
