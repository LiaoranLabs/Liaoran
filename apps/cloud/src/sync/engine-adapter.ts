import {
  SYNC_ENTITY_NAMES,
  SYNC_ENTITY_COLUMNS,
  SYNC_PRIMARY_KEYS,
  syncModelName,
  keyFromModelId,
  toSyncModelRow,
  type SyncEntityName,
} from "@liaoran/shared";
import type {
  SyncActionInsert,
  StoredSyncAction,
  SyncServerModels,
  SyncServerStorage,
  SnapshotRow,
} from "@liaoran/sync/server";
import {
  and,
  asc,
  eq,
  getTableColumns,
  gt,
  inArray,
  or,
  sql as drizzleSql,
} from "drizzle-orm";
import { drizzle } from "drizzle-orm/pg-proxy";
import type { AnyPgTable } from "drizzle-orm/pg-core";
import type { PostgresStore } from "../db/postgres";
import * as schema from "../db/schema/tenant";
import { readEntityChangePage } from "./delta-read";
import {
  assertCanonicalSize,
  getEntitySyncHead,
  readCanonicalRow,
  setEntitySyncHead,
} from "./state";

/** All I/O reuses PostgresStore's tenant-locked transaction and RLS scope. */
export class TenantSyncStorage implements SyncServerStorage {
  readonly scope: string;

  constructor(private readonly storage: PostgresStore) {
    if (!storage.tenantKey)
      throw new Error("Sync requires an authenticated tenant");
    this.scope = storage.tenantKey;
  }

  transaction<T>(run: () => Promise<T>): Promise<T> {
    return this.storage.transaction(run);
  }

  async getHead(): Promise<bigint> {
    return BigInt(await getEntitySyncHead(this.storage.sql));
  }

  async getActionPage(after: bigint, limit: number) {
    return this.transaction(async () => {
      const page = await readEntityChangePage(this.storage.sql, {
        since: Number(after),
        maxRows: limit,
      });
      return {
        hasMore: page.hasMore,
        rows: page.rows.map((row): StoredSyncAction => {
          const action = { insert: "I", update: "U", delete: "D" }[
            row.change_kind
          ];
          if (!action) throw new Error("Invalid stored entity change");
          return {
            id: BigInt(row.position),
            modelName: row.entity,
            modelId: row.record_id,
            action: action as StoredSyncAction["action"],
            data: row.document,
            groupId: this.scope,
            clientId: row.source_client_id,
            clientTxId: row.mutation_id,
            createdAt: new Date(row.recorded_at),
          };
        }),
      };
    });
  }

  async getTouchedIds(
    after: bigint,
    modelName: string,
    ids: readonly string[],
  ): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const rows = await this.storage.sql.exec<{ record_id: string }>(
      `SELECT DISTINCT record_id FROM sync_entity_changes
       WHERE position > $1 AND entity = $2 AND record_id = ANY($3::text[])`,
      String(after),
      syncModelName(modelName),
      ids,
    );
    return new Set(rows.map((row) => row.record_id));
  }

  async appendAction(input: SyncActionInsert): Promise<StoredSyncAction> {
    return this.transaction(async () => {
      const entity = syncModelName(input.modelName);
      const key = keyFromModelId(entity, input.modelId);
      const row =
        input.action === "D"
          ? null
          : await readCanonicalRow(this.storage.sql, entity, key);
      if (input.action !== "D" && !row)
        throw new Error("Mutation did not produce a canonical row");
      const data = row
        ? toSyncModelRow(entity, row as never)
        : { id: input.modelId };
      assertCanonicalSize(data);
      const [created] = await this.storage.sql.exec<{
        position: number;
        recorded_at: string;
      }>(
        `INSERT INTO sync_entity_changes
           (entity, record_id, change_kind, document, source_client_id, mutation_id)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6)
         RETURNING position, recorded_at`,
        entity,
        input.modelId,
        { I: "insert", U: "update", D: "delete" }[input.action],
        JSON.stringify(data),
        input.clientId,
        input.clientTxId,
      );
      if (
        !created ||
        !Number.isSafeInteger(created.position) ||
        created.position < 1
      )
        throw new Error("Unsafe entity change position");
      await setEntitySyncHead(this.storage.sql, created.position);
      return {
        ...input,
        data,
        id: BigInt(created.position),
        groupId: this.scope,
        createdAt: new Date(created.recorded_at),
      };
    });
  }
}

const tables: Record<SyncEntityName, AnyPgTable> = {
  projects: schema.projects,
  sections: schema.sections,
  tasks: schema.tasks,
  labels: schema.labels,
  task_labels: schema.taskLabels,
  comments: schema.comments,
};

export function createSyncModels(storage: PostgresStore): SyncServerModels {
  if (!storage.tenantKey)
    throw new Error("Sync models require an authenticated tenant");
  const tenantKey = storage.tenantKey;
  const db = drizzle(async (statement, params, method) => ({
    rows:
      method === "execute"
        ? await storage.sql.exec(statement, ...params)
        : await storage.sql.raw(statement, params),
  }));
  return Object.fromEntries(
    SYNC_ENTITY_NAMES.map((entity) => {
      const table = tables[entity];
      const columns = getTableColumns(table);
      const keys = SYNC_PRIMARY_KEYS[entity];
      const fields = new Set<string>(
        SYNC_ENTITY_COLUMNS[entity].map(({ property }) => property),
      );
      const scope = eq(columns.tenantKey!, tenantKey);
      return [
        entity,
        {
          async readPage(after, limit) {
            return storage.transaction(async () => {
              if (after && after.length !== keys.length)
                throw new Error("Invalid bootstrap key");
              // PostgreSQL compares and orders the same key columns, including
              // Unicode composite keys; JS string ordering is never involved.
              const keyset = after
                ? or(
                    ...keys.map((key, index) =>
                      and(
                        ...keys
                          .slice(0, index)
                          .map((prior, i) =>
                            eq(columns[prior]!, after[i]!),
                          ),
                        gt(columns[key]!, after[index]!),
                      ),
                    ),
                  )
                : undefined;
              const where = and(scope, keyset);
              const orderBy = keys.map((key) => asc(columns[key]!));
              // Read only keys and sizes until the payload budget is known.
              const candidates = await db
                .select({
                  ...Object.fromEntries(
                    keys.map((key) => [key, columns[key]!]),
                  ),
                  bytes: drizzleSql<number>`octet_length(row_to_json(${table})::text)`,
                })
                .from(table)
                .where(where)
                .orderBy(...orderBy)
                .limit(Math.min(limit, 500) + 1);
              const selected: Record<string, unknown>[] = [];
              let bytes = 0;
              for (const candidate of candidates) {
                if (candidate.bytes > 1_600_000)
                  throw new Error(
                    "Stored bootstrap row exceeds the entity size limit",
                  );
                if (
                  selected.length >= Math.min(limit, 500) ||
                  (selected.length > 0 &&
                    bytes + candidate.bytes + 256 > 1_000_000)
                )
                  break;
                selected.push(candidate);
                bytes += candidate.bytes + 256;
              }
              if (!selected.length) return { rows: [], hasMore: false };
              const keyFilter =
                keys.length === 1
                  ? inArray(
                      columns[keys[0]!]!,
                      selected.map((row) => row[keys[0]!] as string),
                    )
                  : or(
                      ...selected.map((row) =>
                        and(
                          ...keys.map((key) => eq(columns[key]!, row[key])),
                        ),
                      ),
                    );
              const rows = await db
                .select()
                .from(table)
                .where(and(where, keyFilter))
                .orderBy(...orderBy);
              return {
                rows: rows.map((row): SnapshotRow => {
                  const data = toSyncModelRow(
                    entity,
                    Object.fromEntries(
                      [...fields].map((field) => [field, row[field]]),
                    ) as never,
                  );
                  return {
                    id: data.id,
                    data,
                    cursor: keys.map((key) => row[key] as string),
                  };
                }),
                hasMore: candidates.length > selected.length,
              };
            });
          },
          async write(tx) {
            const keyValues = keyFromModelId(entity, tx.modelId);
            const keyFilter = and(
              scope,
              ...keys.map((key, i) => eq(columns[key]!, keyValues[i]!)),
            );
            const payload = { ...tx.payload };
            if (entity === "labels" || entity === "task_labels")
              delete payload.id;
            for (const field of Object.keys(payload)) {
              if (!fields.has(field))
                throw new Error("Unknown sync mutation field");
              if (
                tx.action === "UPDATE" &&
                (keys as readonly string[]).includes(field)
              )
                throw new Error("Sync primary key cannot change");
            }
            if (tx.action === "INSERT") {
              keys.forEach((key, i) => {
                payload[key] = keyValues[i]!;
              });
              await db.insert(table).values({ ...payload, tenantKey });
            } else if (tx.action === "UPDATE") {
              if (entity === "task_labels")
                throw new Error("Task label keys cannot be updated");
              if (Object.keys(payload).length)
                await db.update(table).set(payload).where(keyFilter);
            } else {
              await db.delete(table).where(keyFilter);
            }
          },
        } satisfies SyncServerModels[string],
      ];
    }),
  );
}
