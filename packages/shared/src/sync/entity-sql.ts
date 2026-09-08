import {
  SYNC_ENTITY_COLUMNS,
  SYNC_ENTITY_NAMES,
  type SyncEntityName,
} from "./entity-schema.ts";

export function quoteSqlIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

const COLUMN_BY_PROPERTY: Record<
  SyncEntityName,
  ReadonlyMap<string, string>
> = Object.fromEntries(
  SYNC_ENTITY_NAMES.map(
    (entity): [SyncEntityName, ReadonlyMap<string, string>] => [
      entity,
      new Map(
        SYNC_ENTITY_COLUMNS[entity].map(({ property, column }) => [
          property,
          column,
        ]),
      ),
    ],
  ),
) as Record<SyncEntityName, ReadonlyMap<string, string>>;

export function entityColumnForProperty(
  entity: SyncEntityName,
  property: string,
): string {
  const column = COLUMN_BY_PROPERTY[entity].get(property);
  if (!column) throw new Error(`Unknown ${entity}.${property} sync column`);
  return column;
}
