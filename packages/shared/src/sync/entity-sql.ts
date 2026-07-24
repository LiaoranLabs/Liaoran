import {
  SYNC_ENTITY_COLUMNS,
  SYNC_ENTITY_NAMES,
  SYNC_PRIMARY_KEYS,
  type SyncEntityName,
} from "./entity-schema.ts";

/**
 * Canonical entity SQL shared by the client replica appliers and the server
 * reconciler. Both sides execute exactly these statements so the projection
 * and authoritative rows cannot drift on quoting or conflict handling.
 */
export type CanonicalSqlValue = string | number | null;

export interface EntitySqlStatement {
  sql: string;
  params: CanonicalSqlValue[];
}

export function quoteSqlIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

const COLUMN_BY_PROPERTY: Record<
  SyncEntityName,
  ReadonlyMap<string, string>
> = Object.fromEntries(
  SYNC_ENTITY_NAMES.map((entity): [SyncEntityName, ReadonlyMap<string, string>] => [
    entity,
    new Map(
      SYNC_ENTITY_COLUMNS[entity].map(({ property, column }) => [
        property,
        column,
      ]),
    ),
  ]),
) as Record<SyncEntityName, ReadonlyMap<string, string>>;

export function entityColumnForProperty(
  entity: SyncEntityName,
  property: string,
): string {
  const column = COLUMN_BY_PROPERTY[entity].get(property);
  if (!column) throw new Error(`Unknown ${entity}.${property} sync column`);
  return column;
}

/** Raw primary-key column names in declaration order. */
export const CANONICAL_KEY_COLUMNS: Record<
  SyncEntityName,
  readonly string[]
> = Object.fromEntries(
  SYNC_ENTITY_NAMES.map((entity): [SyncEntityName, readonly string[]] => [
    entity,
    SYNC_PRIMARY_KEYS[entity].map((property) =>
      entityColumnForProperty(entity, property),
    ),
  ]),
) as Record<SyncEntityName, readonly string[]>;

/** `"column" AS "property"` select list producing canonical property names. */
export const CANONICAL_SELECT_LISTS: Record<SyncEntityName, string> =
  Object.fromEntries(
    SYNC_ENTITY_NAMES.map((entity): [SyncEntityName, string] => [
      entity,
      SYNC_ENTITY_COLUMNS[entity]
        .map(
          ({ property, column }) =>
            `${quoteSqlIdentifier(column)} AS ${quoteSqlIdentifier(property)}`,
        )
        .join(", "),
    ]),
  ) as Record<SyncEntityName, string>;

export function canonicalSqlValue(value: unknown): CanonicalSqlValue {
  if (value === null || typeof value === "string" || typeof value === "number") {
    return value;
  }
  if (typeof value === "boolean") return value ? 1 : 0;
  throw new Error("Canonical sync rows may contain only SQLite scalar values");
}

const ENTITY_PUT_SQL: Record<SyncEntityName, string> = Object.fromEntries(
  SYNC_ENTITY_NAMES.map((entity): [SyncEntityName, string] => {
    const columns = SYNC_ENTITY_COLUMNS[entity];
    const keyProperties = SYNC_PRIMARY_KEYS[entity] as readonly string[];
    const updateColumns = columns.filter(
      ({ property }) => !keyProperties.includes(property),
    );
    const conflictAction =
      updateColumns.length === 0
        ? "DO NOTHING"
        : `DO UPDATE SET ${updateColumns
            .map(
              ({ column }) =>
                `${quoteSqlIdentifier(column)} = excluded.${quoteSqlIdentifier(column)}`,
            )
            .join(", ")}`;
    return [
      entity,
      `INSERT INTO ${quoteSqlIdentifier(entity)} (${columns
        .map(({ column }) => quoteSqlIdentifier(column))
        .join(", ")}) VALUES (${columns.map(() => "?").join(", ")}) ON CONFLICT(${CANONICAL_KEY_COLUMNS[
        entity
      ]
        .map(quoteSqlIdentifier)
        .join(", ")}) ${conflictAction}`,
    ];
  }),
) as Record<SyncEntityName, string>;

const ENTITY_DELETE_SQL: Record<SyncEntityName, string> = Object.fromEntries(
  SYNC_ENTITY_NAMES.map((entity): [SyncEntityName, string] => [
    entity,
    `DELETE FROM ${quoteSqlIdentifier(entity)} WHERE ${CANONICAL_KEY_COLUMNS[
      entity
    ]
      .map((column) => `${quoteSqlIdentifier(column)} = ?`)
      .join(" AND ")}`,
  ]),
) as Record<SyncEntityName, string>;

const ENTITY_SELECT_BY_KEY_SQL: Record<SyncEntityName, string> =
  Object.fromEntries(
    SYNC_ENTITY_NAMES.map((entity): [SyncEntityName, string] => [
      entity,
      `SELECT ${CANONICAL_SELECT_LISTS[entity]} FROM ${quoteSqlIdentifier(entity)} WHERE ${CANONICAL_KEY_COLUMNS[
        entity
      ]
        .map((column) => `${quoteSqlIdentifier(column)} = ?`)
        .join(" AND ")} LIMIT 1`,
    ]),
  ) as Record<SyncEntityName, string>;

const ENTITY_EXISTS_BY_KEY_SQL: Record<SyncEntityName, string> =
  Object.fromEntries(
    SYNC_ENTITY_NAMES.map((entity): [SyncEntityName, string] => [
      entity,
      `SELECT 1 FROM ${quoteSqlIdentifier(entity)} WHERE ${CANONICAL_KEY_COLUMNS[
        entity
      ]
        .map((column) => `${quoteSqlIdentifier(column)} = ?`)
        .join(" AND ")} LIMIT 1`,
    ]),
  ) as Record<SyncEntityName, string>;

export function buildEntityPutStatement(
  entity: SyncEntityName,
  row: Record<string, unknown>,
): EntitySqlStatement {
  return {
    sql: ENTITY_PUT_SQL[entity],
    params: SYNC_ENTITY_COLUMNS[entity].map(({ property }) =>
      canonicalSqlValue(row[property]),
    ),
  };
}

export function buildEntityDeleteStatement(
  entity: SyncEntityName,
  key: readonly string[],
): EntitySqlStatement {
  if (key.length !== CANONICAL_KEY_COLUMNS[entity].length) {
    throw new Error(`Invalid ${entity} delete key arity`);
  }
  return { sql: ENTITY_DELETE_SQL[entity], params: [...key] };
}

export function buildEntitySelectByKeyStatement(
  entity: SyncEntityName,
  key: readonly string[],
): EntitySqlStatement {
  if (key.length !== CANONICAL_KEY_COLUMNS[entity].length) {
    throw new Error(`Invalid ${entity} sync key arity`);
  }
  return { sql: ENTITY_SELECT_BY_KEY_SQL[entity], params: [...key] };
}

/** Existence probe: SELECT 1 by primary key. The full select above
 * materializes every column (large text blobs included) — callers that
 * only need "is there a row" must not pay that on the hot push path. */
export function buildEntityExistsByKeyStatement(
  entity: SyncEntityName,
  key: readonly string[],
): EntitySqlStatement {
  if (key.length !== CANONICAL_KEY_COLUMNS[entity].length) {
    throw new Error(`Invalid ${entity} sync key arity`);
  }
  return { sql: ENTITY_EXISTS_BY_KEY_SQL[entity], params: [...key] };
}
