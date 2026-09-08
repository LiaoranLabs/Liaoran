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
