import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { SQLITE_OPEN_FLAGS } from "./sqlite-worker-config";

type LocalSqlParam = string | number | boolean | null;
type LocalSqlStatement = { sql: string; params?: LocalSqlParam[] };

type WorkerRequest =
  | { id: number; type: "open"; databaseName: string }
  | { id: number; type: "exec"; statements: LocalSqlStatement[] }
  | { id: number; type: "execRaw"; sql: string }
  | { id: number; type: "select"; sql: string; params?: LocalSqlParam[] }
  | { id: number; type: "export" }
  | { id: number; type: "close" };

type WorkerResponse =
  | {
      id: number;
      ok: true;
      rows?: Record<string, unknown>[];
      bytes?: Uint8Array;
    }
  | { id: number; ok: false; error: string };

type SqliteDb = {
  pointer: number;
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

type SqliteApi = Awaited<ReturnType<typeof sqlite3InitModule>> & {
  capi: {
    sqlite3_js_db_export(pointer: number): Uint8Array;
  };
};

let sqlitePromise: ReturnType<typeof sqlite3InitModule> | null = null;
let db: SqliteDb | null = null;
let currentDatabaseName = "";
let currentBackend = "";

function sqlite() {
  sqlitePromise ??= sqlite3InitModule({
    print: () => undefined,
    printErr: (...args) => console.error(...args),
  });
  return sqlitePromise as Promise<SqliteApi>;
}

async function openDatabase(databaseName: string): Promise<void> {
  const filename = normalizeOpfsPath(databaseName);
  if (db && currentDatabaseName === filename) return;
  db?.close();
  const api = await sqlite();
  if (api.oo1.OpfsDb) {
    db = new api.oo1.OpfsDb(filename, SQLITE_OPEN_FLAGS);
    currentBackend = "opfs";
    console.info("[liaoran] SQLite opened", {
      backend: currentBackend,
      filename,
    });
  } else {
    db = new api.oo1.DB(filename, SQLITE_OPEN_FLAGS);
    currentBackend = "transient";
    console.warn("[liaoran] SQLite OPFS unavailable; using transient DB", {
      crossOriginIsolated: globalThis.crossOriginIsolated,
      filename,
      hasSharedArrayBuffer: typeof SharedArrayBuffer === "function",
      hasOpfsDb: false,
    });
  }
  currentDatabaseName = filename;
}

function requireDb(): SqliteDb {
  if (!db) throw new Error("SQLite database is not open");
  return db;
}

function normalizeOpfsPath(databaseName: string): string {
  return databaseName.startsWith("/") ? databaseName : `/${databaseName}`;
}

function execStatements(statements: LocalSqlStatement[]): void {
  const database = requireDb();
  for (const statement of statements) {
    database.exec({ sql: statement.sql, bind: statement.params ?? [] });
  }
}

function selectRows(
  sql: string,
  params: LocalSqlParam[] = [],
): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  requireDb().exec({
    sql,
    bind: params,
    rowMode: "object",
    callback: (row) => rows.push(row),
  });
  return rows;
}

async function exportDatabase(): Promise<Uint8Array> {
  const api = await sqlite();
  return api.capi.sqlite3_js_db_export(requireDb().pointer);
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  void (async () => {
    const request = event.data;
    try {
      if (request.type === "open") {
        await openDatabase(request.databaseName);
        post({ id: request.id, ok: true });
        return;
      }
      if (request.type === "exec") {
        execStatements(request.statements);
        post({ id: request.id, ok: true });
        return;
      }
      if (request.type === "execRaw") {
        requireDb().exec(request.sql);
        post({ id: request.id, ok: true });
        return;
      }
      if (request.type === "select") {
        post({
          id: request.id,
          ok: true,
          rows: selectRows(request.sql, request.params),
        });
        return;
      }
      if (request.type === "export") {
        const bytes = await exportDatabase();
        const transfer =
          bytes.buffer instanceof ArrayBuffer ? [bytes.buffer] : undefined;
        post({ id: request.id, ok: true, bytes }, transfer);
        return;
      }
      if (request.type === "close") {
        db?.close();
        db = null;
        currentDatabaseName = "";
        currentBackend = "";
        post({ id: request.id, ok: true });
      }
    } catch (error) {
      post({
        id: request.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  })();
};

function post(response: WorkerResponse, transfer?: Transferable[]): void {
  self.postMessage(response, { transfer: transfer ?? [] });
}
