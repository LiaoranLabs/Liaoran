declare module "@sqlite.org/sqlite-wasm" {
  type SqliteExecOptions = {
    sql: string;
    bind?: unknown[];
    rowMode?: "object" | "array";
    callback?: (row: Record<string, unknown>) => void;
  };

  type SqliteDb = {
    pointer: number;
    exec(options: SqliteExecOptions | string): unknown;
    close(): void;
  };

  type SqliteApi = {
    capi: {
      sqlite3_js_db_export(pointer: number): Uint8Array;
    };
    opfs?: unknown;
    oo1: {
      DB: new (filename: string, flags?: string) => SqliteDb;
      OpfsDb?: new (filename: string, flags?: string) => SqliteDb;
    };
  };

  export default function sqlite3InitModule(options?: {
    print?: (...args: unknown[]) => void;
    printErr?: (...args: unknown[]) => void;
  }): Promise<SqliteApi>;
}
