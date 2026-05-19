/**
 * Label service — DB operations for labels in the per-user D1.
 *
 * Cloud rebuild port of apps/server/src/services/label.ts. Pure DB:
 * apps/server-side concerns like WS broadcasts and external hooks are
 * dropped. Functions take `db: Db` as the first param so callers wrap
 * with `withAuthedUserDb`.
 */

import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import * as schema from "../db/user/schema";

import type { UserDb as Db } from "../lib/user-db";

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
    projectId?: string | null;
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
      const [revived] = await db
        .update(schema.labels)
        .set({
          projectId: params.projectId ?? existing.projectId ?? null,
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
        .returning();
      return revived ?? existing;
    }
    return existing;
  }

  const [row] = await db
    .insert(schema.labels)
    .values({
      projectId: params.projectId ?? null,
      kind,
      name,
      color: params.color ?? (kind === "context" ? "blue" : pickColor(name)),
      orderNum: params.orderNum ?? null,
    })
    .onConflictDoNothing()
    .returning();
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

export async function listLabels(
  db: Db,
  projectId?: string | null,
  kind: LabelKind = "label",
) {
  const conds = [eq(schema.labels.kind, kind), isNull(schema.labels.deletedAt)];
  if (projectId === null) conds.push(isNull(schema.labels.projectId));
  else if (projectId !== undefined)
    conds.push(eq(schema.labels.projectId, projectId));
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
  const updates: Record<string, unknown> = { updatedAt: sqliteNow() };
  if (params.name !== undefined)
    updates.name = normalizeName(params.name, existing.kind as LabelKind);
  if (params.color !== undefined) updates.color = params.color;
  if (params.orderNum !== undefined) updates.orderNum = params.orderNum;
  const [row] = await db
    .update(schema.labels)
    .set(updates)
    .where(eq(schema.labels.name, name))
    .returning();
  return row ?? null;
}

export async function renameLabel(db: Db, oldName: string, newName: string) {
  const existing = await getLabel(db, oldName);
  if (!existing) throw new Error("not-found");

  const normalized = normalizeName(newName, existing.kind as LabelKind);
  if (!normalized) throw new Error("invalid-name");
  if (normalized === oldName) return existing;

  const conflict = await getLabel(db, normalized);
  if (conflict) throw new Error("conflict");

  // Capture affected task IDs BEFORE the rename — needed for context JSON rewrite.
  const affectedTaskIds =
    existing.kind === "context" ? await listTaskIdsForLabel(db, oldName) : [];

  // labels.name is a primary key referenced by task_labels.labelName. Some
  // existing DBs were created before ON UPDATE CASCADE was added to that FK,
  // so an in-place UPDATE can fail. Insert the new label, repoint the join
  // rows, then delete the old label — works regardless of FK config.
  const now = sqliteNow();
  await db.insert(schema.labels).values({
    projectId: existing.projectId,
    kind: existing.kind,
    name: normalized,
    color: existing.color,
    orderNum: existing.orderNum,
    createdAt: existing.createdAt,
    updatedAt: now,
  });
  await db
    .update(schema.taskLabels)
    .set({ labelName: normalized })
    .where(eq(schema.taskLabels.labelName, oldName));
  await db.delete(schema.labels).where(eq(schema.labels.name, oldName));

  if (existing.kind === "context") {
    for (const taskId of affectedTaskIds) {
      await writeTaskContextsFromLabels(db, taskId);
    }
  }

  const [renamed] = await db
    .select()
    .from(schema.labels)
    .where(eq(schema.labels.name, normalized));
  return renamed ?? existing;
}

export async function deleteLabel(db: Db, name: string) {
  const label = await getLabel(db, name);
  const taskIds =
    label?.kind === "context" ? await listTaskIdsForLabel(db, name) : [];
  await db.delete(schema.labels).where(eq(schema.labels.name, name));
  for (const taskId of taskIds) {
    await writeTaskContextsFromLabels(db, taskId);
  }
}

/** Find a label by its canonical name. Creates if missing. */
export async function getOrCreateLabelByName(
  db: Db,
  name: string,
  projectId: string | null = null,
  kind: LabelKind = "label",
) {
  const normalized = normalizeName(name, kind);
  const existing = await getLabel(db, normalized);
  if (existing) return existing;
  return createLabel(db, { projectId, kind, name: normalized });
}

/** Convenience for the inbox capture path: always global. */
export async function getOrCreateGlobalLabel(db: Db, name: string) {
  return getOrCreateLabelByName(db, name, null, "label");
}

/** Convenience for GTD contexts: always global, rendered with @ in the UI. */
export async function getOrCreateGlobalContextLabel(db: Db, name: string) {
  return getOrCreateLabelByName(db, name, null, "context");
}

export async function addLabelToTask(
  db: Db,
  taskId: string,
  labelName: string,
) {
  await db
    .insert(schema.taskLabels)
    .values({ taskId, labelName })
    .onConflictDoNothing();
  const label = await getLabel(db, labelName);
  if (label?.kind === "context") await writeTaskContextsFromLabels(db, taskId);
}

export async function removeLabelFromTask(
  db: Db,
  taskId: string,
  labelName: string,
) {
  await db
    .delete(schema.taskLabels)
    .where(
      and(
        eq(schema.taskLabels.taskId, taskId),
        eq(schema.taskLabels.labelName, labelName),
      ),
    );
  const label = await getLabel(db, labelName);
  if (label?.kind === "context") await writeTaskContextsFromLabels(db, taskId);
}

export async function listLabelsForTask(
  db: Db,
  taskId: string,
  kind: LabelKind = "label",
) {
  return db
    .select({
      projectId: schema.labels.projectId,
      kind: schema.labels.kind,
      name: schema.labels.name,
      color: schema.labels.color,
      orderNum: schema.labels.orderNum,
      createdAt: schema.labels.createdAt,
      updatedAt: schema.labels.updatedAt,
    })
    .from(schema.labels)
    .innerJoin(
      schema.taskLabels,
      eq(schema.taskLabels.labelName, schema.labels.name),
    )
    .where(
      and(
        eq(schema.taskLabels.taskId, taskId),
        eq(schema.labels.kind, kind),
        isNull(schema.labels.deletedAt),
      ),
    )
    .orderBy(asc(schema.labels.orderNum), asc(schema.labels.name));
}

export async function listLabelsForTasks(
  db: Db,
  taskIds: string[],
  /** Filter by kind. Pass "all" (or omit when the new behaviour is wanted)
   *  to include both label and context kinds in a single map — the wire
   *  shape on `task.labels` carries both, so the client can filter
   *  client-side by `label.kind`. */
  kind: LabelKind | "all" = "all",
): Promise<Map<string, Array<typeof schema.labels.$inferSelect>>> {
  const result = new Map<string, Array<typeof schema.labels.$inferSelect>>();
  if (taskIds.length === 0) return result;
  const baseConditions = [
    inArray(schema.taskLabels.taskId, taskIds),
    isNull(schema.labels.deletedAt),
  ];
  if (kind !== "all") baseConditions.push(eq(schema.labels.kind, kind));
  const rows = await db
    .select({
      taskId: schema.taskLabels.taskId,
      label: {
        projectId: schema.labels.projectId,
        kind: schema.labels.kind,
        name: schema.labels.name,
        color: schema.labels.color,
        orderNum: schema.labels.orderNum,
        createdAt: schema.labels.createdAt,
        updatedAt: schema.labels.updatedAt,
      },
    })
    .from(schema.labels)
    .innerJoin(
      schema.taskLabels,
      eq(schema.taskLabels.labelName, schema.labels.name),
    )
    .where(and(...baseConditions))
    .orderBy(asc(schema.labels.orderNum), asc(schema.labels.name));

  for (const row of rows as Array<{
    taskId: string;
    label: typeof schema.labels.$inferSelect;
  }>) {
    const list = result.get(row.taskId) ?? [];
    list.push(row.label);
    result.set(row.taskId, list);
  }
  return result;
}

export async function listTaskIdsForLabel(db: Db, labelName: string) {
  const rows = await db
    .select({ taskId: schema.taskLabels.taskId })
    .from(schema.taskLabels)
    .where(eq(schema.taskLabels.labelName, labelName));
  return rows.map((r: { taskId: string }) => r.taskId);
}

/** List labels with a count of attached open tasks (excluding done/archived/deleted). */
export async function listLabelsWithCounts(
  db: Db,
  projectId?: string | null,
  kind: LabelKind = "label",
) {
  const conds = [eq(schema.labels.kind, kind), isNull(schema.labels.deletedAt)];
  if (projectId === null) conds.push(isNull(schema.labels.projectId));
  else if (projectId !== undefined)
    conds.push(eq(schema.labels.projectId, projectId));

  const taskCount = sql<number>`
    COUNT(CASE
      WHEN ${schema.tasks.deletedAt} IS NULL
        AND ${schema.tasks.status} NOT IN ('done', 'archived')
      THEN 1
    END)
  `.as("taskCount");

  return db
    .select({
      projectId: schema.labels.projectId,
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

export async function setContextLabelsForTask(
  db: Db,
  taskId: string,
  contexts: string[] | null | undefined,
) {
  const current = await listLabelsForTask(db, taskId, "context");
  for (const label of current as Array<{ name: string }>) {
    await removeLabelFromTask(db, taskId, label.name);
  }

  const names = Array.from(
    new Set(
      (contexts ?? [])
        .map((context) => normalizeName(context, "context"))
        .filter(Boolean),
    ),
  );

  for (const name of names) {
    const label = await getOrCreateGlobalContextLabel(db, name);
    await addLabelToTask(db, taskId, label.name);
  }
}

async function writeTaskContextsFromLabels(db: Db, taskId: string) {
  const contextLabels = (await listLabelsForTask(db, taskId, "context")) as Array<{
    name: string;
  }>;
  const contexts = contextLabels.map((label) =>
    normalizeName(label.name, "context"),
  );
  await db
    .update(schema.tasks)
    .set({
      contexts: JSON.stringify(contexts),
      updatedAt: sqliteNow(),
    })
    .where(eq(schema.tasks.id, taskId));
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
    .orderBy(schema.tasks.orderNum, schema.tasks.createdAt);
  const labelsByTaskId = await listLabelsForTasks(
    db,
    rows.map((r: typeof schema.tasks.$inferSelect) => r.id),
  );
  return rows.map((row: typeof schema.tasks.$inferSelect) => ({
    ...row,
    labels: labelsByTaskId.get(row.id) ?? [],
  }));
}
