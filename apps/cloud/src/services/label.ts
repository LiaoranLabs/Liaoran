import { LabelSchema, type Label } from "@liaoran/shared";
import { orphanLinkedLabel } from "@liaoran/shared/util/label-kind";
import { and, asc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import * as schema from "../db/schema/tenant";

import {
  runEntitySyncTransaction,
  type TenantDb as Db,
  type EntitySyncStatement,
  type EntityRows,
} from "../db";

const isoNow = () => new Date().toISOString();

export type LabelKind = "label" | "context";

const PALETTE = [
  "#ef4444",
  "#f97316",
  "#f59e0b",
  "#84cc16",
  "#10b981",
  "#06b6d4",
  "#3b82f6",
  "#8b5cf6",
  "#ec4899",
  "#64748b",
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
    .where(
      sql`${schema.taskLabels.taskId} = ANY(${sql.param([...new Set(taskIds)])}::text[])`,
    )
    .orderBy(
      sql`${schema.labels.orderNum} ASC NULLS FIRST`,
      asc(schema.taskLabels.labelName),
    );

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

export async function writeTaskWithContextLabels<Result extends EntityRows>(
  db: Db,
  taskId: string,
  contexts: string[] | null | undefined,
  taskWrite: EntitySyncStatement<Result>,
): Promise<Result> {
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
      statement: (tx) =>
        tx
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
    const now = isoNow();
    entries.push(
      {
        entity: "labels",
        statement: (tx) =>
          tx
            .insert(schema.labels)
            .values(
              names.map((name) => ({
                kind: "context" as const,
                name,
                color: "blue",
              })),
            )
            .onConflictDoUpdate({
              target: [schema.labels.tenantKey, schema.labels.name],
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
        statement: (tx) =>
          tx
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
    entries as [EntitySyncStatement<Result>, ...EntitySyncStatement[]],
  );
  return results[0];
}

export async function listUserLabelNames(
  db: Db,
): Promise<Record<LabelKind, string[]>> {
  const rows = await db
    .select({ name: schema.labels.name, kind: schema.labels.kind })
    .from(schema.labels)
    .where(isNull(schema.labels.deletedAt))
    .orderBy(
      sql`${schema.labels.orderNum} IS NULL`,
      asc(schema.labels.orderNum),
      asc(schema.labels.name),
    );
  const names: Record<LabelKind, string[]> = { label: [], context: [] };
  for (const row of rows)
    names[row.kind === "context" ? "context" : "label"].push(row.name);
  return names;
}
