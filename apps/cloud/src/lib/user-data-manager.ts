import { buildClientSyncOp } from "@liaoran/shared";
import type { UserData } from "../user-data";
import { instrumentUserDataManager } from "./sql-log";
import { isUserSyncMutationSql, toSyncParam } from "./sync-sql";
import { submitUserOp } from "./user-data";

export type LocationHint = "apac" | "wnam" | "enam" | "weur" | "eeur" | "oc";

export interface UserDataManager {
  query(
    userId: string,
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: unknown[][] }>;

  exportSqlDump(input: UserDataSqlDumpExportInput): Promise<UserDataSqlDumpExportResult>;
}

export interface UserDataSqlDumpExportInput {
  userId: string;
  tables: readonly string[];
  currentBookmark?: string;
}

export type UserDataSqlDumpExportResult =
  | {
      status: "pending";
      atBookmark?: string;
      messages?: string[];
    }
  | {
      status: "complete";
      atBookmark?: string;
      downloadUrl?: string;
      expiresAt?: string;
      filename?: string;
      messages?: string[];
      sql?: string;
    };

export type UserDataManagerEnv = Pick<Env, "UserData">;

export interface UserDataManagerOptions {
  // Skip sync-op capture and execute directly on UserData SQLite. This
  // is only for UserData applying its own ordered ops and schema setup.
  bypassUserData?: boolean;
}

class UserDataSqlManager implements UserDataManager {
  constructor(
    private readonly ns: DurableObjectNamespace<UserData>,
    private readonly bypassUserData: boolean,
  ) {}

  async query(userId: string, sql: string, params: unknown[] = []) {
    if (!this.bypassUserData && isUserSyncMutationSql(sql)) {
      const op = await buildClientSyncOp({
        opId: crypto.randomUUID(),
        clientId: "cloud",
        entity: "sql",
        entityId: "user-db",
        kind: "exec",
        payload: {
          statements: [
            {
              sql,
              params: params.map(toSyncParam),
            },
          ],
        },
        createdAt: new Date().toISOString(),
      });
      const result = await submitUserOp<{ rows?: unknown[][] }>(
        this.ns,
        userId,
        op,
      );
      const rows = result.result?.rows;
      return { rows: Array.isArray(rows) ? rows : [] };
    }

    const stub = this.ns.get(this.ns.idFromName(userId));
    return stub.query(sql, params);
  }

  async exportSqlDump(input: UserDataSqlDumpExportInput) {
    const stub = this.ns.get(this.ns.idFromName(input.userId));
    const dump = await stub.dump([...input.tables]);
    return {
      status: "complete" as const,
      filename: `${input.userId}.sql`,
      sql: dump.sql,
    };
  }
}

export function getUserDataManager(
  env: UserDataManagerEnv,
  options: UserDataManagerOptions = {},
): UserDataManager {
  return instrumentUserDataManager(
    new UserDataSqlManager(env.UserData, options.bypassUserData === true),
    env,
  );
}
