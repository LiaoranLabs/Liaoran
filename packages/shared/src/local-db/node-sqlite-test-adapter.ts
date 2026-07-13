import { DatabaseSync } from "node:sqlite";
import type {
  LocalSqlParam,
  LocalSqlStatement,
  LocalSqliteAdapter,
} from "./types.ts";

function sqliteParams(params: LocalSqlParam[] = []): (string | number | null)[] {
  return params.map((param) =>
    typeof param === "boolean" ? (param ? 1 : 0) : param,
  );
}

export function createNodeSqliteTestAdapter(): LocalSqliteAdapter {
  const db = new DatabaseSync(":memory:");
  return {
    async open() {
      db.exec("PRAGMA foreign_keys = ON");
    },
    async exec(statements: LocalSqlStatement[]) {
      for (const statement of statements) {
        db.prepare(statement.sql).run(...sqliteParams(statement.params));
      }
    },
    async execRaw(sql: string) {
      db.exec(sql);
    },
    async select<T extends Record<string, unknown>>(
      sql: string,
      params: LocalSqlParam[] = [],
    ) {
      return db.prepare(sql).all(...sqliteParams(params)) as T[];
    },
    async transaction<T>(run: () => Promise<T>) {
      db.exec("BEGIN");
      try {
        const result = await run();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    async close() {
      // Keep the in-memory database alive so tests can exercise adapter
      // close/reopen boundaries (notably account unload) without replacing it
      // with a filesystem-backed fixture. Production adapters really close.
    },
  };
}
