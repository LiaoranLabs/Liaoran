declare module "@sqlite.org/sqlite-wasm" {
  type SqliteExecOptions = {
    sql: string;
    bind?: unknown[];
    rowMode?: "object" | "array";
    callback?: (row: Record<string, unknown>) => void;
  };

  type SqliteDb = {
    exec(options: SqliteExecOptions | string): unknown;
    close(): void;
  };

  type SqliteApi = {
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
