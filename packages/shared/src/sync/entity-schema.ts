import { getTableColumns } from "drizzle-orm";
import {
  getTableConfig,
  type SQLiteTable,
} from "drizzle-orm/sqlite-core";
import { createSelectSchema } from "drizzle-zod";
import { z } from "zod";
import {
  comments,
  labels,
  notifications,
  projects,
  sections,
  taskLabels,
  tasks,
} from "../db/user/schema.ts";

/**
 * The synchronized entity catalog contains references to the canonical
 * Drizzle tables, never a second copy of their fields.
 *
 * Declaration order is a contract: parents precede children (projects before
 * sections/tasks, tasks and labels before task_labels). Appliers derive their
 * put order from this order and their delete order from its reverse.
 */
export const SYNC_ENTITY_TABLES = {
  projects,
  sections,
  tasks,
  labels,
  task_labels: taskLabels,
  comments,
  notifications,
} as const;

export type SyncEntityName = keyof typeof SYNC_ENTITY_TABLES;
export type SyncEntityRow<E extends SyncEntityName> =
  (typeof SYNC_ENTITY_TABLES)[E]["$inferSelect"];
export const SYNC_ENTITY_NAMES = Object.keys(SYNC_ENTITY_TABLES) as [
  SyncEntityName,
  ...SyncEntityName[],
];

const NullableFlagSchema = z.union([z.literal(0), z.literal(1)]).nullable();

// createSelectSchema derives field names, required fields, nullability, scalar
// types, and text enums from Drizzle. The four integer flags need refinements
// because Drizzle's `$type<0 | 1>()` is intentionally compile-time only.
export const SYNC_ENTITY_ROW_SCHEMAS = {
  projects: createSelectSchema(projects, {
    isSequential: NullableFlagSchema,
    isFocused: NullableFlagSchema,
  }).strict(),
  sections: createSelectSchema(sections, {
    isCollapsed: NullableFlagSchema,
  }).strict(),
  tasks: createSelectSchema(tasks, {
    isFocusedToday: NullableFlagSchema,
  }).strict(),
  labels: createSelectSchema(labels).strict(),
  task_labels: createSelectSchema(taskLabels).strict(),
  comments: createSelectSchema(comments).strict(),
  notifications: createSelectSchema(notifications).strict(),
} satisfies {
  [E in SyncEntityName]: z.ZodType<SyncEntityRow<E>>;
};

type SyncPrimaryKeyTypes = {
  projects: ["id"];
  sections: ["id"];
  tasks: ["id"];
  labels: ["name"];
  task_labels: ["taskId", "labelName"];
  comments: ["id"];
  notifications: ["id"];
};

export interface SyncEntityColumn {
  property: string;
  column: string;
}

function columnsFor(table: SQLiteTable): readonly SyncEntityColumn[] {
  return Object.entries(getTableColumns(table)).map(([property, column]) => ({
    property,
    column: column.name,
  }));
}

function primaryKeyProperties(table: SQLiteTable): string[] {
  const config = getTableConfig(table);
  const columns = getTableColumns(table);
  const propertyByColumnName = new Map(
    Object.entries(columns).map(([property, column]) => [column.name, property]),
  );
  const keyColumns =
    config.primaryKeys[0]?.columns ??
    config.columns.filter((column) => column.primary);
  if (keyColumns.length === 0) {
    throw new Error(`${config.name} must have a primary key to synchronize`);
  }
  return keyColumns.map((column) => {
    const property = propertyByColumnName.get(column.name);
    if (!property) {
      throw new Error(`Missing property for ${config.name}.${column.name}`);
    }
    return property;
  });
}

/** Trusted property/SQL-column pairs used by both sync readers and appliers. */
export const SYNC_ENTITY_COLUMNS = Object.fromEntries(
  Object.entries(SYNC_ENTITY_TABLES).map(([entity, table]) => [
    entity,
    columnsFor(table),
  ]),
) as Record<SyncEntityName, readonly SyncEntityColumn[]>;

/** Primary-key properties are materialized from the same Drizzle tables. */
export const SYNC_PRIMARY_KEYS = Object.fromEntries(
  Object.entries(SYNC_ENTITY_TABLES).map(([entity, table]) => [
    entity,
    primaryKeyProperties(table),
  ]),
) as SyncPrimaryKeyTypes;
