import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import type {
  LocalSqlParam,
  LocalSqlStatement,
  LocalSqliteAdapter,
} from "@liaoran/shared";

type DatabaseName = string | (() => string);
type SqliteDb = {
  exec(
    options:
      | string
      | {
          sql: string;
          bind?: unknown[];
          rowMode?: "object";
          callback?: (row: Record<string, unknown>) => void;
        },
  ): unknown;
  close(): void;
};

function resolveName(name: DatabaseName): string {
  return typeof name === "function" ? name() : name;
}

function normalizeOpfsPath(databaseName: string): string {
  return databaseName.startsWith("/") ? databaseName : `/${databaseName}`;
}

export function createExpoSqliteAdapter(params: {
  databaseName: DatabaseName;
}): LocalSqliteAdapter {
  let sqlitePromise: ReturnType<typeof sqlite3InitModule> | null = null;
  let db: SqliteDb | null = null;
  let currentName = "";

  async function openDb(): Promise<SqliteDb> {
    const nextName = normalizeOpfsPath(resolveName(params.databaseName));
    if (db && currentName === nextName) return db;
    db?.close();
    sqlitePromise ??= sqlite3InitModule({
      print: () => undefined,
      printErr: (...args) => console.error(...args),
    });
    const sqlite = await sqlitePromise;
    if (sqlite.oo1.OpfsDb) {
      db = new sqlite.oo1.OpfsDb(nextName, "ct");
      console.info("[liaoran] SQLite opened", {
        backend: "opfs",
        filename: nextName,
      });
    } else {
      db = new sqlite.oo1.DB(nextName, "ct");
      console.warn("[liaoran] SQLite OPFS unavailable; using transient DB", {
        crossOriginIsolated: globalThis.crossOriginIsolated,
        filename: nextName,
        hasSharedArrayBuffer: typeof SharedArrayBuffer === "function",
        hasOpfsDb: false,
      });
    }
    currentName = nextName;
    return db;
  }

  return {
    async open() {
      await openDb();
    },
    async exec(statements: LocalSqlStatement[]) {
      const database = await openDb();
      for (const statement of statements) {
        database.exec({ sql: statement.sql, bind: statement.params ?? [] });
      }
    },
    async execRaw(sql: string) {
      (await openDb()).exec(sql);
    },
    async select<T extends Record<string, unknown>>(
      sql: string,
      params: LocalSqlParam[] = [],
    ) {
      const rows: T[] = [];
      (await openDb()).exec({
        sql,
        bind: params,
        rowMode: "object",
        callback: (row) => rows.push(row as T),
      });
      return rows;
    },
    async transaction(run) {
      const database = await openDb();
      database.exec("BEGIN");
      try {
        const result = await run();
        database.exec("COMMIT");
        return result;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
    async close() {
      db?.close();
      db = null;
      currentName = "";
    },
  };
}
