import {
  SYNC_ENTITY_NAMES,
  SyncEntityRefSchema,
  encodeEntitySyncKey,
  type SyncEntityName,
  type SyncEntityRef,
} from "@liaoran/shared";
import { getTableName, type DrizzleConfig } from "drizzle-orm";
import type { AnyPgTable } from "drizzle-orm/pg-core";
import { drizzle as pgDrizzle } from "drizzle-orm/pg-proxy";
import { instrumentPostgresForSqlLog } from "../lib/sql-log";
import {
  assertAgentTaskNotHandedOff,
  captureTaskRunOwners,
  stopHandedOffTaskRuns,
} from "../services/task-owner-handoff";
import { ensureSyncMetadata } from "../sync/metadata";
import { entityRefFromRow, getEntitySyncHead } from "../sync/state";
import { publishEntityStates } from "../sync/user-data";
import {
  PostgresStore,
  type PostgresBinding,
  type PostgresSql,
} from "./postgres";
import * as tenantSchema from "./schema/tenant";

export type { PostgresBinding } from "./postgres";
export type DatabaseEnv = Pick<Env, "HYPERDRIVE" | "UserData">;

/** Global tables are shared; callers must enforce authentication/authorization. */
export function createGlobalDb<
  Schema extends Record<string, unknown> = Record<string, never>,
>(binding: PostgresBinding, config?: DrizzleConfig<Schema>) {
  const store = new PostgresStore(binding);
  return pgDrizzle<Schema>(
    async (sql, params, method) => ({
      rows:
        method === "execute"
          ? await store.sql.exec(sql, ...params)
          : await store.sql.raw(sql, params),
    }),
    config,
  );
}

type BaseTenantDb = ReturnType<typeof pgDrizzle<typeof tenantSchema>>;
export type EntityWriteDb = Pick<BaseTenantDb, "insert" | "update" | "delete">;
export type EntityRows = Record<string, unknown>[];
type EntityWriteQuery<Result extends EntityRows> = PromiseLike<Result> & {
  toSQL(): unknown;
};
export interface EntitySyncStatement<Result extends EntityRows = EntityRows> {
  entity: SyncEntityName;
  statement: (db: EntityWriteDb) => EntityWriteQuery<Result>;
  /** Settle related ordinary-table records before publishing, in the same transaction. */
  afterWrite?: (rows: EntityRows) => Promise<void>;
  previousKeys?: readonly (readonly string[])[];
  previousKeyFromReturned?: readonly ({ column: string } | { value: string })[];
}
type EntitySyncStatements = readonly [
  EntitySyncStatement,
  ...EntitySyncStatement[],
];
type EntitySyncResults<Entries extends EntitySyncStatements> = {
  [Index in keyof Entries]: Entries[Index] extends EntitySyncStatement<
    infer Result
  >
    ? Result
    : never;
};
export interface EntityWriteEffects {
  head: number;
  published: number;
  changed: SyncEntityRef[];
}
type AfterEntityCommit = (effects: EntityWriteEffects) => Promise<void>;

const synchronizedTables = new Set<string>(SYNC_ENTITY_NAMES);
const tenantTables = new Set<AnyPgTable>(Object.values(tenantSchema));
const internalSyncTables = new Set<AnyPgTable>([
  tenantSchema.syncTenantState,
  tenantSchema.syncEntityChanges,
  tenantSchema.syncBatchReceipts,
]);
const ordinaryTables = new Set<AnyPgTable>(
  [...tenantTables].filter(
    (table) =>
      !synchronizedTables.has(getTableName(table)) &&
      !internalSyncTables.has(table),
  ),
);

function tableWrites(
  db: BaseTenantDb,
  accepts: (table: AnyPgTable) => boolean,
): EntityWriteDb {
  function requireTable(table: AnyPgTable): void {
    if (!accepts(table)) {
      throw new Error(
        `Table ${getTableName(table)} requires its explicit write transaction`,
      );
    }
  }
  return {
    insert(table) {
      requireTable(table);
      return db.insert(table);
    },
    update(table) {
      requireTable(table);
      return db.update(table);
    },
    delete(table) {
      requireTable(table);
      return db.delete(table);
    },
  };
}

/** Ordinary CRUD cannot write synchronized tables or internal sync metadata. */
export class TenantDb {
  get userId(): string {
    return this.store.tenantKey!;
  }

  readonly select: BaseTenantDb["select"];
  readonly query: BaseTenantDb["query"];
  readonly insert: BaseTenantDb["insert"];
  readonly update: BaseTenantDb["update"];
  readonly delete: BaseTenantDb["delete"];

  constructor(
    private readonly store: PostgresStore,
    private readonly afterCommit: AfterEntityCommit,
    private readonly agentTaskId?: string,
  ) {
    if (!store.tenantKey) throw new Error("Tenant database requires a user ID");
    const db = pgDrizzle(
      async (sql, params, method) => ({
        rows:
          method === "execute"
            ? await store.sql.exec(sql, ...params)
            : await store.sql.raw(sql, params),
      }),
      { schema: tenantSchema },
    );
    this.select = db.select.bind(db);
    this.query = db.query;
    const writes = tableWrites(db, (table) => ordinaryTables.has(table));
    this.insert = writes.insert;
    this.update = writes.update;
    this.delete = writes.delete;
  }

  sqlTransaction<T>(run: (sql: PostgresSql) => PromiseLike<T>): Promise<T> {
    return this.store.transaction(async () => await run(this.store.sql));
  }

  async syncTransaction<T>(
    run: (sql: PostgresSql) => PromiseLike<T>,
  ): Promise<T> {
    return this.store.transaction(async () => {
      await ensureSyncMetadata(this.store);
      return await run(this.store.sql);
    });
  }

  async writeEntities<Entries extends EntitySyncStatements>(
    entries: Entries,
  ): Promise<EntitySyncResults<Entries>> {
    if (this.store.inTransaction) {
      throw new Error("Sync operations must use an entity sync transaction");
    }
    const execution = await this.store.transaction(async () => {
      if (this.agentTaskId)
        await assertAgentTaskNotHandedOff(this.store.sql, this.agentTaskId);
      await ensureSyncMetadata(this.store);
      const taskOwners = entries.some((entry) => entry.entity === "tasks")
        ? await captureTaskRunOwners(this.store.sql)
        : [];
      const affected = new Map<string, SyncEntityRef>();
      const results: EntityRows[] = [];
      function record(raw: {
        entity: SyncEntityName;
        key: readonly string[];
      }): void {
        const ref = SyncEntityRefSchema.parse(raw);
        affected.set(encodeEntitySyncKey(ref), ref);
      }
      for (const entry of entries) {
        let active = true;
        let executions = 0;
        const writer = pgDrizzle(
          async (sql, params, method) => {
            if (!active || !this.store.inTransaction)
              throw new Error("Entity write escaped its transaction");
            executions += 1;
            if (executions !== 1)
              throw new Error(
                "Each entity statement must execute exactly one query",
              );
            if (method !== "all")
              throw new Error("Entity writes must RETURNING primary keys");
            return { rows: await this.store.sql.raw(sql, params) };
          },
          { schema: tenantSchema },
        );
        let rows: EntityRows;
        try {
          const query = entry.statement(
            tableWrites(
              writer,
              (table) =>
                tenantTables.has(table) && getTableName(table) === entry.entity,
            ),
          );
          if (typeof query.toSQL !== "function")
            throw new Error("Entity statements must return a Drizzle query");
          rows = await query;
          if (executions !== 1)
            throw new Error(
              "Each entity statement must execute exactly one query",
            );
        } finally {
          active = false;
        }
        if (!Array.isArray(rows))
          throw new Error("Entity writes must return rows");
        for (const row of rows) record(entityRefFromRow(entry.entity, row));
        if (rows.length > 0) {
          for (const key of entry.previousKeys ?? [])
            record({ entity: entry.entity, key: [...key] });
          for (const row of rows) {
            if (!entry.previousKeyFromReturned) continue;
            const key = entry.previousKeyFromReturned.map((part) => {
              if ("value" in part) return part.value;
              const value = row[part.column];
              if (typeof value !== "string")
                throw new Error(
                  `Entity writer did not return previous-key source ${part.column}`,
                );
              return value;
            });
            record({ entity: entry.entity, key });
          }
        }
        if (entry.afterWrite) await entry.afterWrite(rows);
        results.push(rows);
      }
      await stopHandedOffTaskRuns(this.store.sql, taskOwners);
      const changed = [...affected.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([, ref]) => ref);
      const published = await publishEntityStates(this.store, changed);
      return {
        results,
        changed,
        published,
        head: await getEntitySyncHead(this.store.sql),
      };
    });
    await this.afterCommit({
      head: execution.head,
      published: execution.published,
      changed: execution.changed,
    });
    return execution.results as EntitySyncResults<Entries>;
  }
}

export function createTenantDb(
  store: PostgresStore,
  afterCommit: AfterEntityCommit,
  agentTaskId?: string,
): TenantDb {
  return new TenantDb(store, afterCommit, agentTaskId);
}

export async function getTenantDb(
  userId: string,
  env: DatabaseEnv,
  options: { allowDeletedTenant?: boolean; agentTaskId?: string } = {},
): Promise<TenantDb> {
  instrumentPostgresForSqlLog(env);
  return createTenantDb(
    new PostgresStore(env.HYPERDRIVE, userId, options),
    (effects) =>
      env.UserData.get(env.UserData.idFromName(userId)).afterEntityWrite(
        userId,
        effects,
      ),
    options.agentTaskId,
  );
}

export function runTenantTransaction<T>(
  db: TenantDb,
  run: (sql: PostgresSql) => PromiseLike<T>,
): Promise<T> {
  return db.syncTransaction(run);
}

export function runEntitySyncTransaction<Entries extends EntitySyncStatements>(
  db: TenantDb,
  entries: Entries,
): Promise<EntitySyncResults<Entries>> {
  return db.writeEntities(entries);
}

export async function runEntityWrite<Result extends EntityRows>(
  db: TenantDb,
  entry: EntitySyncStatement<Result>,
): Promise<Result> {
  const [result] = await runEntitySyncTransaction(db, [entry]);
  return result;
}
