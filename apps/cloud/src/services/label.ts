/**
 * Label service — DB operations for labels in UserData SQLite.
 *
 * Cloud rebuild port of apps/server/src/services/label.ts. Pure DB:
 * apps/server-side concerns like WS broadcasts and external hooks are
 * dropped. Functions take `db: Db` as the first param so callers wrap
 * with `withAuthedUserDb`.
 */

import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { LabelSchema, type Label } from "@liaoran/shared";
import { orphanLinkedLabel } from "@liaoran/shared/util/label-kind";
import * as schema from "../db/user/schema";

import {
  type EntitySyncStatement,
  runEntitySyncTransaction,
  runEntityWrite,
  type UserDb as Db,
} from "../lib/user-db";

const sqliteNow = () => new Date().toISOString();

export type LabelKind = "label" | "context";

const PALETTE = [
  "#ef4444", "#f97316", "#f59e0b", "#84cc16",
  "#10b981", "#06b6d4", "#3b82f6", "#8b5cf6",
  "#ec4899", "#64748b",
];

function pickColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++)
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return PALETTE[Math.abs(hash) % PALETTE.length];
}

function normalizeName(name: string, kind: LabelKind): string {
  const trimmed = name.trim();
  if (kind !== "context") return trimmed;
  const withoutPrefix = trimmed.replace(/^@+/, "");
  return withoutPrefix ? `@${withoutPrefix}` : "";
}

async function getLabelByNameIncludingDeleted(db: Db, name: string) {
  const [row] = await db
    .select()
    .from(schema.labels)
    .where(eq(schema.labels.name, name));
  return row ?? null;
}

export async function createLabel(
  db: Db,
  params: {
    kind?: LabelKind;
    name: string;
    color?: string;
    orderNum?: number;
  },
) {
  const kind = params.kind ?? "label";
  const name = normalizeName(params.name, kind);
  if (!name) throw new Error("Label name required");

  // labels.name is the key now. Creating a label is therefore idempotent:
  // if the name already exists, reuse it instead of surfacing a SQLite
  // primary-key error. Old DBs can still contain soft-deleted label rows, so
  // revive those rows in-place.
  const existing = await getLabelByNameIncludingDeleted(db, name);
  if (existing) {
    if (existing.deletedAt) {
      const [revived] = await runEntityWrite(db, {
        entity: "labels",
        statement: db
          .update(schema.labels)
          .set({
            kind,
            color:
              params.color ??
              existing.color ??
              (kind === "context" ? "blue" : pickColor(name)),
            orderNum: params.orderNum ?? existing.orderNum ?? null,
            deletedAt: null,
            purgedAt: null,
            updatedAt: sqliteNow(),
          })
          .where(eq(schema.labels.name, name))
          .returning(),
      });
      return revived ?? existing;
    }
    return existing;
  }

  const [row] = await runEntityWrite(db, {
    entity: "labels",
    statement: db
      .insert(schema.labels)
      .values({
        kind,
        name,
        color: params.color ?? (kind === "context" ? "blue" : pickColor(name)),
        orderNum: params.orderNum ?? null,
      })
      .onConflictDoNothing()
      .returning(),
  });
  if (row) return row;

  // Another request may have inserted the same name between our preflight
  // lookup and insert. Re-read and reuse the winner.
  const raced = await getLabelByNameIncludingDeleted(db, name);
  if (raced) return raced;
  throw new Error("Failed to create label");
}

export async function getLabel(db: Db, name: string) {
  const [row] = await db
    .select()
    .from(schema.labels)
    .where(and(eq(schema.labels.name, name), isNull(schema.labels.deletedAt)));
  return row ?? null;
}

export async function listLabels(db: Db, kind: LabelKind = "label") {
  const conds = [eq(schema.labels.kind, kind), isNull(schema.labels.deletedAt)];
  return db
    .select()
    .from(schema.labels)
    .where(and(...conds))
    .orderBy(asc(schema.labels.orderNum), asc(schema.labels.name));
}

export async function updateLabel(
  db: Db,
  name: string,
  params: {
    name?: string;
    color?: string | null;
    orderNum?: number | null;
  },
) {
  const existing = await getLabel(db, name);
  if (!existing) return null;

  if (params.name !== undefined) {
    const normalized = normalizeName(
      params.name,
      existing.kind as LabelKind,
    );
    if (!normalized) throw new Error("invalid-name");
    if (normalized !== name) {
      return renameExistingLabel(db, existing, normalized, {
        color: params.color,
        orderNum: params.orderNum,
      });
    }
  }

  const updates: Record<string, unknown> = { updatedAt: sqliteNow() };
  if (params.color !== undefined) updates.color = params.color;
  if (params.orderNum !== undefined) updates.orderNum = params.orderNum;
  const [row] = await runEntityWrite(db, {
    entity: "labels",
    statement: db
      .update(schema.labels)
      .set(updates)
      .where(eq(schema.labels.name, name))
      .returning(),
  });
  return row ?? null;
}

async function renameExistingLabel(
  db: Db,
  existing: typeof schema.labels.$inferSelect,
  normalized: string,
  updates: {
    color?: string | null;
    orderNum?: number | null;
  },
) {
  const conflict = await getLabel(db, normalized);
  if (conflict) throw new Error("conflict");

  // labels.name is a primary key referenced by task_labels.labelName. Some
  // existing DBs were created before ON UPDATE CASCADE was added to that FK,
  // so an in-place UPDATE can fail. Insert the new label, repoint the join
  // rows, then delete the old label — works regardless of FK config.
  const now = sqliteNow();
  const [inserted] = await runEntitySyncTransaction(db, [
    {
      entity: "labels",
      statement: db
        .insert(schema.labels)
        .values({
          kind: existing.kind,
          name: normalized,
          color:
            updates.color !== undefined ? updates.color : existing.color,
          orderNum:
            updates.orderNum !== undefined
              ? updates.orderNum
              : existing.orderNum,
          rev: existing.rev,
          revBy: existing.revBy,
          deletedAt: existing.deletedAt,
          purgedAt: existing.purgedAt,
          createdAt: existing.createdAt,
          updatedAt: now,
        })
        .returning(),
    },
    {
      entity: "task_labels",
      statement: db
        .update(schema.taskLabels)
        .set({ labelName: normalized })
        .where(eq(schema.taskLabels.labelName, existing.name))
        .returning({
          taskId: schema.taskLabels.taskId,
          labelName: schema.taskLabels.labelName,
        }),
      previousKeyFromReturned: [
        { column: "task_id" },
        { value: existing.name },
      ],
    },
    {
      entity: "labels",
      statement: db
        .delete(schema.labels)
        .where(eq(schema.labels.name, existing.name))
        .returning({ name: schema.labels.name }),
    },
  ] as const);
  const renamed = inserted[0];
  return renamed ?? existing;
}

export async function renameLabel(db: Db, oldName: string, newName: string) {
  const existing = await getLabel(db, oldName);
  if (!existing) throw new Error("not-found");

  const normalized = normalizeName(newName, existing.kind as LabelKind);
  if (!normalized) throw new Error("invalid-name");
  if (normalized === oldName) return existing;

  return renameExistingLabel(db, existing, normalized, {});
}

export async function deleteLabel(db: Db, name: string) {
  await runEntitySyncTransaction(db, [
    {
      entity: "task_labels",
      statement: db
        .delete(schema.taskLabels)
        .where(eq(schema.taskLabels.labelName, name))
        .returning({
          taskId: schema.taskLabels.taskId,
          labelName: schema.taskLabels.labelName,
        }),
    },
    {
      entity: "labels",
      statement: db
        .delete(schema.labels)
        .where(eq(schema.labels.name, name))
        .returning({ name: schema.labels.name }),
    },
  ] as const);
}

/** Find a label by its canonical name. Creates if missing. */
export async function getOrCreateLabelByName(
  db: Db,
  name: string,
  kind: LabelKind = "label",
) {
  const normalized = normalizeName(name, kind);
  const existing = await getLabel(db, normalized);
  if (existing) return existing;
  return createLabel(db, { kind, name: normalized });
}

/** Convenience for the inbox capture path: always global. */
export async function getOrCreateGlobalLabel(db: Db, name: string) {
  return getOrCreateLabelByName(db, name, "label");
}

/** Convenience for GTD contexts: always global, rendered with @ in the UI. */
export async function getOrCreateGlobalContextLabel(db: Db, name: string) {
  return getOrCreateLabelByName(db, name, "context");
}

export async function addLabelToTask(
  db: Db,
  taskId: string,
  labelName: string,
) {
  await runEntityWrite(db, {
    entity: "task_labels",
    statement: db
      .insert(schema.taskLabels)
      .values({ taskId, labelName })
      .onConflictDoNothing()
      .returning({
        taskId: schema.taskLabels.taskId,
        labelName: schema.taskLabels.labelName,
      }),
  });
}

export async function removeLabelFromTask(
  db: Db,
  taskId: string,
  labelName: string,
) {
  await runEntityWrite(db, {
    entity: "task_labels",
    statement: db
      .delete(schema.taskLabels)
      .where(
        and(
          eq(schema.taskLabels.taskId, taskId),
          eq(schema.taskLabels.labelName, labelName),
        ),
      )
      .returning({
        taskId: schema.taskLabels.taskId,
        labelName: schema.taskLabels.labelName,
      }),
  });
}

export async function listLabelsForTask(
  db: Db,
  taskId: string,
  kind: LabelKind = "label",
) {
  return (await listLabelsForTasks(db, [taskId], kind)).get(taskId) ?? [];
}

export async function listLabelsForTasks(
  db: Db,
  taskIds: string[],
  /** Filter by kind. Pass "all" (or omit when the new behaviour is wanted)
   *  to include both label and context kinds in a single map — the wire
   *  shape on `task.labels` carries both, so the client can filter
   *  client-side by `label.kind`. */
  kind: LabelKind | "all" = "all",
): Promise<Map<string, Label[]>> {
  const result = new Map<string, Label[]>();
  if (taskIds.length === 0) return result;
  const rows = await db
    .select({
      taskId: schema.taskLabels.taskId,
      labelName: schema.taskLabels.labelName,
      label: {
        kind: schema.labels.kind,
        name: schema.labels.name,
        color: schema.labels.color,
        orderNum: schema.labels.orderNum,
        deletedAt: schema.labels.deletedAt,
        createdAt: schema.labels.createdAt,
        updatedAt: schema.labels.updatedAt,
      },
    })
    .from(schema.taskLabels)
    .leftJoin(
      schema.labels,
      eq(schema.taskLabels.labelName, schema.labels.name),
    )
    .where(inArray(schema.taskLabels.taskId, taskIds))
    .orderBy(asc(schema.labels.orderNum), asc(schema.taskLabels.labelName));

  for (const row of rows as Array<{
    taskId: string;
    labelName: string;
    label: LinkedLabelRow | null;
  }>) {
    const label = linkedLabelForWire(row.labelName, row.label, kind);
    if (!label) continue;
    const list = result.get(row.taskId) ?? [];
    list.push(label);
    result.set(row.taskId, list);
  }
  return result;
}

type LinkedLabelRow = {
  kind: LabelKind;
  name: string;
  color: string | null;
  orderNum: number | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

function linkedLabelForWire(
  labelName: string,
  row: LinkedLabelRow | null,
  kind: LabelKind | "all",
): Label | null {
  const label =
    row && !row.deletedAt
      ? LabelSchema.parse({
          kind: row.kind,
          name: row.name,
          color: row.color,
          orderNum: row.orderNum,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        })
      : orphanLinkedLabel(labelName);
  if (!label) return null;
  if (kind !== "all" && label.kind !== kind) return null;
  return label;
}

export async function listTaskIdsForLabel(db: Db, labelName: string) {
  const rows = await db
    .select({ taskId: schema.taskLabels.taskId })
    .from(schema.taskLabels)
    .where(eq(schema.taskLabels.labelName, labelName));
  return rows.map((r: { taskId: string }) => r.taskId);
}

/** List labels with a count of attached open tasks (excluding done/archived/deleted). */
export async function listLabelsWithCounts(db: Db, kind: LabelKind = "label") {
  const conds = [eq(schema.labels.kind, kind), isNull(schema.labels.deletedAt)];

  const taskCount = sql<number>`
    COUNT(CASE
      WHEN ${schema.tasks.deletedAt} IS NULL
        AND ${schema.tasks.status} NOT IN ('done', 'archived')
      THEN 1
    END)
  `.as("taskCount");

  return db
    .select({
      kind: schema.labels.kind,
      name: schema.labels.name,
      color: schema.labels.color,
      orderNum: schema.labels.orderNum,
      createdAt: schema.labels.createdAt,
      updatedAt: schema.labels.updatedAt,
      taskCount,
    })
    .from(schema.labels)
    .leftJoin(
      schema.taskLabels,
      eq(schema.taskLabels.labelName, schema.labels.name),
    )
    .leftJoin(schema.tasks, eq(schema.tasks.id, schema.taskLabels.taskId))
    .where(and(...conds))
    .groupBy(schema.labels.name)
    .orderBy(asc(schema.labels.orderNum), asc(schema.labels.name));
}

export async function writeTaskWithContextLabels<Q extends BatchItem<"sqlite">>(
  db: Db,
  taskId: string,
  contexts: string[] | null | undefined,
  taskWrite: EntitySyncStatement<Q>,
): Promise<Q["_"]["result"]> {
  const names = Array.from(
    new Set(
      (contexts ?? [])
        .map((context) => normalizeName(context, "context"))
        .filter(Boolean),
    ),
  );

  const entries: EntitySyncStatement[] = [
    taskWrite,
    {
      entity: "task_labels",
      statement: db
        .delete(schema.taskLabels)
        .where(
          and(
            eq(schema.taskLabels.taskId, taskId),
            sql`(
              EXISTS (
                SELECT 1 FROM ${schema.labels}
                WHERE ${schema.labels.name} = ${schema.taskLabels.labelName}
                  AND ${schema.labels.deletedAt} IS NULL
                  AND ${schema.labels.kind} = 'context'
              )
              OR (
                ${schema.taskLabels.labelName} LIKE '@%'
                AND NOT EXISTS (
                  SELECT 1 FROM ${schema.labels}
                  WHERE ${schema.labels.name} = ${schema.taskLabels.labelName}
                    AND ${schema.labels.deletedAt} IS NULL
                )
              )
            )`,
          ),
        )
        .returning({
          taskId: schema.taskLabels.taskId,
          labelName: schema.taskLabels.labelName,
        }),
    },
  ];

  if (names.length > 0) {
    const now = sqliteNow();
    entries.push(
      {
        entity: "labels",
        statement: db
          .insert(schema.labels)
          .values(
            names.map((name) => ({
              kind: "context" as const,
              name,
              color: "blue",
            })),
          )
          .onConflictDoUpdate({
            target: schema.labels.name,
            set: {
              kind: "context",
              color: sql`coalesce(${schema.labels.color}, 'blue')`,
              deletedAt: null,
              purgedAt: null,
              updatedAt: now,
            },
            setWhere: isNotNull(schema.labels.deletedAt),
          })
          .returning({ name: schema.labels.name }),
      },
      {
        entity: "task_labels",
        statement: db
          .insert(schema.taskLabels)
          .values(names.map((labelName) => ({ taskId, labelName })))
          .onConflictDoNothing()
          .returning({
            taskId: schema.taskLabels.taskId,
            labelName: schema.taskLabels.labelName,
          }),
      },
    );
  }

  const results = await runEntitySyncTransaction(
    db,
    entries as [EntitySyncStatement<Q>, ...EntitySyncStatement[]],
  );
  return results[0] as Q["_"]["result"];
}

/** List all live (non-deleted, non-archived) tasks attached to a given label. */
export async function listTasksForLabel(db: Db, labelName: string) {
  const ids = await listTaskIdsForLabel(db, labelName);
  if (ids.length === 0) return [];
  const rows = await db
    .select()
    .from(schema.tasks)
    .where(
      and(
        inArray(schema.tasks.id, ids),
        isNull(schema.tasks.deletedAt),
        isNull(schema.tasks.archivedAt),
      ),
    )
    .orderBy(schema.tasks.createdAt);
  const labelsByTaskId = await listLabelsForTasks(
    db,
    rows.map((r: typeof schema.tasks.$inferSelect) => r.id),
  );
  return rows.map((row: typeof schema.tasks.$inferSelect) => ({
    ...row,
    labels: labelsByTaskId.get(row.id) ?? [],
  }));
}
