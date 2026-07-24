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

// Rows serialized into sync_ops / stored entity states before an
// additive migration lack the newly added columns entirely. An absent
// column reads as NULL in SQL, so absent nullable properties are filled
// with null before validation — derived from the same Drizzle metadata,
// never hand-listed per column. NOT NULL columns stay required and
// unknown keys stay rejected: those absences/extras are genuine bugs,
// not schema evolution.
function fillAbsentNullableColumns<Schema extends z.ZodType>(
  table: SQLiteTable,
  schema: Schema,
) {
  const nullableProperties = Object.entries(getTableColumns(table))
    .filter(([, column]) => !column.notNull)
    .map(([property]) => property);
  return z.preprocess((value) => {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return value;
    }
    const row = value as Record<string, unknown>;
    let patched = row;
    for (const property of nullableProperties) {
      if (property in row) continue;
      if (patched === row) patched = { ...row };
      patched[property] = null;
    }
    return patched;
  }, schema);
}

// createSelectSchema derives field names, required fields, nullability, scalar
// types, and text enums from Drizzle. The four integer flags need refinements
// because Drizzle's `$type<0 | 1>()` is intentionally compile-time only.
// (Each entry composes with fillAbsentNullableColumns explicitly — a generic
// wrapper fights drizzle-zod's overloads for no real win.)
export const SYNC_ENTITY_ROW_SCHEMAS = {
  projects: fillAbsentNullableColumns(
    projects,
    createSelectSchema(projects, {
      isSequential: NullableFlagSchema,
      isFocused: NullableFlagSchema,
    }).strict(),
  ),
  sections: fillAbsentNullableColumns(
    sections,
    createSelectSchema(sections, {
      isCollapsed: NullableFlagSchema,
    }).strict(),
  ),
  tasks: fillAbsentNullableColumns(
    tasks,
    createSelectSchema(tasks, {
      isFocusedToday: NullableFlagSchema,
    }).strict(),
  ),
  labels: fillAbsentNullableColumns(labels, createSelectSchema(labels).strict()),
  task_labels: fillAbsentNullableColumns(
    taskLabels,
    createSelectSchema(taskLabels).strict(),
  ),
  comments: fillAbsentNullableColumns(
    comments,
    createSelectSchema(comments).strict(),
  ),
  notifications: fillAbsentNullableColumns(
    notifications,
    createSelectSchema(notifications).strict(),
  ),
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
