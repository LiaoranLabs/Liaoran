import { AsyncLocalStorage } from "node:async_hooks";
import type { DrizzleConfig } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pg-proxy";
import { Client, types } from "pg";
import { tracePostgresQuery } from "../lib/sql-log";

export type PostgresBinding = Pick<Hyperdrive, "connectionString">;
export class DeletedAccountError extends Error {
  constructor() {
    super("Account has been deleted");
    this.name = "DeletedAccountError";
  }
}
export type SqlRow = Record<string, unknown>;
export type PostgresRows<Row> = Row[] & {
  rowsWritten: number;
};

const sessions = new AsyncLocalStorage<{
  store: PostgresStore;
  client: Client;
}>();

function parseSafeInteger(value: string): number {
  const number = Number(value);
  if (!Number.isSafeInteger(number))
    throw new Error("PostgreSQL integer exceeds JavaScript's safe range");
  return number;
}

/** A transaction-scoped SQL executor. Statements must use PostgreSQL $n parameters. */
export class PostgresSql {
  constructor(private readonly store: PostgresStore) {}

  async exec<Row extends SqlRow = SqlRow>(
    statement: string,
    ...params: unknown[]
  ): Promise<PostgresRows<Row>> {
    return this.store.transaction(async () => {
      const session = sessions.getStore();
      if (!session || session.store !== this.store)
        throw new Error("Missing PostgreSQL transaction");
      const result = await this.store.trace(statement, params, () =>
        session.client.query<Row>({ text: statement, values: params }),
      );
      return Object.assign(result.rows, {
        rowsWritten: result.command === "SELECT" ? 0 : (result.rowCount ?? 0),
      });
    });
  }

  async raw(
    statement: string,
    params: readonly unknown[] = [],
  ): Promise<unknown[][]> {
    return this.store.transaction(async () => {
      const session = sessions.getStore();
      if (!session || session.store !== this.store)
        throw new Error("Missing PostgreSQL transaction");
      // Array mode preserves duplicate column names in joins for Drizzle's mapper.
      const result = await this.store.trace(statement, params, () =>
        session.client.query<unknown[]>({
          text: statement,
          values: [...params],
          rowMode: "array",
        }),
      );
      return result.rows;
    });
  }
}

/** No sockets are retained between Worker/DO invocations; Hyperdrive owns the pool. */
export class PostgresStore {
  readonly sql = new PostgresSql(this);

  constructor(
    private readonly binding: PostgresBinding,
    readonly tenantKey?: string,
    private readonly options: { allowDeletedTenant?: boolean } = {},
  ) {
    if (tenantKey !== undefined && (!tenantKey || tenantKey.includes("\0")))
      throw new Error("Invalid PostgreSQL tenant key");
  }

  trace<T>(
    sql: string,
    params: readonly unknown[],
    execute: () => Promise<T>,
  ): Promise<T> {
    return tracePostgresQuery(
      this.binding,
      this.tenantKey,
      sql,
      params,
      execute,
    );
  }

  get inTransaction(): boolean {
    return sessions.getStore()?.store === this;
  }

  async transaction<T>(run: () => T | Promise<T>): Promise<T> {
    if (sessions.getStore()?.store === this) return run();
    const client = new Client({
      connectionString: this.binding.connectionString,
      connectionTimeoutMillis: 10_000,
      types: {
        getTypeParser(oid, format) {
          if (format !== "binary") {
            if (oid === 20) return parseSafeInteger;
            if ([1082, 1114, 1184].includes(oid))
              return (value: string) => value;
          }
          return types.getTypeParser(oid, format);
        },
      },
    });
    try {
      await client.connect();
      // A fixed NOLOGIN, NOBYPASSRLS role also protects local development with an
      // administrative connection. Missing grants fail closed, never skip RLS.
      await client.query(
        `BEGIN;
         SET LOCAL ROLE liaoran_app;
         SET LOCAL statement_timeout = '20s';
         SET LOCAL idle_in_transaction_session_timeout = '25s'`,
      );
      if (this.tenantKey !== undefined) {
        // External I/O permits DO interleaving. Serialize a tenant's transactions
        // in PostgreSQL so sync cursors cannot observe out-of-order commits.
        await client.query(
          `SELECT set_config('app.tenant_key', $1, true),
                  pg_advisory_xact_lock(hashtextextended($1, 0))`,
          [this.tenantKey],
        );
        if (!this.options.allowDeletedTenant) {
          const deleted = await client.query(
            `SELECT 1 FROM "user" WHERE id = $1
             AND (deleted_at IS NOT NULL OR (kind = 'organization' AND deletion_requested_at IS NOT NULL))`,
            [this.tenantKey],
          );
          if (deleted.rows.length) throw new DeletedAccountError();
        }
      }
      // Assimilate lazy query thenables before leaving the session context.
      const result = await sessions.run(
        { store: this, client },
        async () => await run(),
      );
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      await client.end();
    }
  }
}

export type GlobalDatabase = PostgresBinding | PostgresStore;

/** Global tables are shared; callers must enforce authentication/authorization. */
export function createGlobalDb<
  Schema extends Record<string, unknown> = Record<string, never>,
>(binding: GlobalDatabase, config?: DrizzleConfig<Schema>) {
  const store = binding instanceof PostgresStore ? binding : new PostgresStore(binding);
  return drizzle<Schema>(
    async (sql, params, method) => ({
      rows:
        method === "execute"
          ? await store.sql.exec(sql, ...params)
          : await store.sql.raw(sql, params),
    }),
    config,
  );
}
