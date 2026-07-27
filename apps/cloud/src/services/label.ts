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
