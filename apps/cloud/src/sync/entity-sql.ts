import {
  SYNC_ENTITY_COLUMNS,
  SYNC_PRIMARY_KEYS,
  entityColumnForProperty,
  quoteSqlIdentifier as quote,
  type SyncEntityName,
} from "@liaoran/shared";

function keyPredicate(entity: SyncEntityName, key: readonly string[]): string {
  if (key.length !== SYNC_PRIMARY_KEYS[entity].length)
    throw new Error(`Invalid ${entity} key arity`);
  return SYNC_PRIMARY_KEYS[entity]
    .map(
      (property, index) =>
        `${quote(entityColumnForProperty(entity, property))} = $${index + 1}`,
    )
    .join(" AND ");
}

export function buildEntitySelectByKeyStatement(
  entity: SyncEntityName,
  key: readonly string[],
) {
  const fields = SYNC_ENTITY_COLUMNS[entity]
    .map(({ property, column }) => `${quote(column)} AS ${quote(property)}`)
    .join(", ");
  return {
    sql: `SELECT ${fields} FROM ${quote(entity)} WHERE ${keyPredicate(entity, key)} LIMIT 1`,
    params: [...key],
  };
}

export function buildEntityDeleteStatement(
  entity: SyncEntityName,
  key: readonly string[],
) {
  return {
    sql: `DELETE FROM ${quote(entity)} WHERE ${keyPredicate(entity, key)}`,
    params: [...key],
  };
}

export function buildEntityPutStatement(
  entity: SyncEntityName,
  row: Record<string, unknown>,
) {
  const fields = SYNC_ENTITY_COLUMNS[entity];
  const keys: readonly string[] = SYNC_PRIMARY_KEYS[entity];
  const updates = fields.filter(({ property }) => !keys.includes(property));
  const conflict =
    updates.length === 0
      ? "DO NOTHING"
      : `DO UPDATE SET ${updates.map(({ column }) => `${quote(column)} = excluded.${quote(column)}`).join(", ")}`;
  return {
    sql: `INSERT INTO ${quote(entity)} (${fields.map(({ column }) => quote(column)).join(", ")}) VALUES (${fields.map((_, index) => `$${index + 1}`).join(", ")}) ON CONFLICT (tenant_key, ${keys.map((property) => quote(entityColumnForProperty(entity, property))).join(", ")}) ${conflict}`,
    params: fields.map(({ property }) => {
      const value = row[property];
      if (
        value === null ||
        typeof value === "string" ||
        typeof value === "number"
      )
        return value;
      if (typeof value === "boolean") return value ? 1 : 0;
      throw new Error(`Invalid scalar ${entity}.${property}`);
    }),
  };
}
