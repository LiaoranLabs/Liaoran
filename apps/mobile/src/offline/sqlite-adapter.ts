import type {
  LocalSqlParam,
  LocalSqlStatement,
  LocalSqliteAdapter,
} from "@liaoran/shared";
import * as SQLite from "expo-sqlite";

type DatabaseName = string | (() => string);

export type ExpoSqliteAdapter = LocalSqliteAdapter & {
  exportDatabase(): Promise<Uint8Array>;
};

function resolveName(name: DatabaseName): string {
  return typeof name === "function" ? name() : name;
}

export function createExpoSqliteAdapter(params: {
  databaseName: DatabaseName;
}): ExpoSqliteAdapter {
  let db: SQLite.SQLiteDatabase | null = null;
  let currentName = "";

  async function openDb(): Promise<SQLite.SQLiteDatabase> {
    const nextName = resolveName(params.databaseName);
    if (db && currentName === nextName) return db;
    await db?.closeAsync?.();
    db = await SQLite.openDatabaseAsync(nextName);
    currentName = nextName;
    return db;
  }

  async function execOne(statement: LocalSqlStatement): Promise<void> {
    const database = await openDb();
    if ((statement.params ?? []).length === 0) {
      await database.execAsync(statement.sql);
      return;
    }
    await database.runAsync(statement.sql, statement.params ?? []);
  }

  return {
    async open() {
      await openDb();
    },
    async exec(statements) {
      for (const statement of statements) await execOne(statement);
    },
    async execRaw(sql) {
      await (await openDb()).execAsync(sql);
    },
    async select<T extends Record<string, unknown>>(
      sql: string,
      params: LocalSqlParam[] = [],
    ) {
      return (await openDb()).getAllAsync<T>(sql, params);
    },
    async exportDatabase() {
      return (await openDb()).serializeAsync();
    },
    async transaction<T>(run: () => Promise<T>): Promise<T> {
      const database = await openDb();
      let result!: T;
      await database.withTransactionAsync(async () => {
        result = await run();
      });
      return result;
    },
    async close() {
      await db?.closeAsync?.();
      db = null;
      currentName = "";
    },
  };
}
