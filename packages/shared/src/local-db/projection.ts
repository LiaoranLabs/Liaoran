import {
  CommentWithAuthorSchema,
  LabelSchema,
  ProjectSchema,
  SectionSchema,
  TaskSchema,
  type CommentAuthor,
  type CommentWithAuthor,
  type Label,
  type Section,
  type Task,
} from "../schemas/index.ts";
import {
  SYNC_ENTITY_NAMES,
  type CommentSyncRow,
  type LabelSyncRow,
  type ProjectSyncRow,
  type SectionSyncRow,
  type TaskSyncRow,
  type SyncEntityName,
} from "../sync/oplog.ts";
import type { SyncEntityRow } from "../sync/entity-schema.ts";
import type { ProjectWithRole } from "./types.ts";
import { orphanLinkedLabel } from "../util/label-kind.ts";

export type AnySyncEntityRow = SyncEntityRow<SyncEntityName>;
export type EntityRowCache = Record<
  SyncEntityName,
  Map<string, AnySyncEntityRow>
>;

export function emptyEntityRows(): EntityRowCache {
  return Object.fromEntries(
    SYNC_ENTITY_NAMES.map((entity) => [entity, new Map()]),
  ) as EntityRowCache;
}

export function rowsFor<E extends SyncEntityName>(
  cache: EntityRowCache,
  entity: E,
): Map<string, SyncEntityRow<E>> {
  return cache[entity] as unknown as Map<string, SyncEntityRow<E>>;
}

export function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return value ?? null;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

export function toBool(value: unknown): boolean | null {
  if (value == null) return null;
  return value === true || value === 1 || value === "1";
}

export function rowToProject(row: ProjectSyncRow): ProjectWithRole {
  return {
    ...ProjectSchema.parse({
      id: row.id,
      name: row.name,
      description: row.description ?? null,
      status: row.status ?? "active",
      supportNotes: row.supportNotes ?? null,
      isSequential: toBool(row.isSequential),
      isFocused: toBool(row.isFocused),
      orderNum: row.orderNum ?? null,
      archivedAt: row.archivedAt ?? null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }),
    role: "admin",
  };
}

export function rowToSection(row: SectionSyncRow): Section {
  return SectionSchema.parse({
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    description: row.description ?? null,
    orderNum: row.orderNum ?? null,
    isCollapsed: toBool(row.isCollapsed),
    archivedAt: row.archivedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

export function rowToLabel(row: LabelSyncRow): Label {
  return LabelSchema.parse({
    kind: row.kind ?? "label",
    name: row.name,
    color: row.color ?? null,
    orderNum: row.orderNum ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

export function isVisibleProjectRow(row: ProjectSyncRow): boolean {
  return row.deletedAt === null && row.status !== "delete";
}

export function isVisibleLabelRow(row: LabelSyncRow): boolean {
  return row.deletedAt === null;
}

interface TaskLabelLookup {
  labelRowsByName: ReadonlyMap<string, LabelSyncRow>;
  labelNamesByTask: ReadonlyMap<string, string[]>;
}

export function taskLabelLookup(cache: EntityRowCache): TaskLabelLookup {
  const allLabelRowsByName = new Map<string, LabelSyncRow>();
  const labelRowsByName = new Map<string, LabelSyncRow>();
  for (const row of rowsFor(cache, "labels").values()) {
    allLabelRowsByName.set(row.name, row);
    if (isVisibleLabelRow(row)) labelRowsByName.set(row.name, row);
  }
  const labelNamesByTask = new Map<string, string[]>();
  for (const link of rowsFor(cache, "task_labels").values()) {
    const label = allLabelRowsByName.get(link.labelName);
    if (label && !isVisibleLabelRow(label)) continue;
    const taskId = link.taskId;
    const names = labelNamesByTask.get(taskId);
    if (names) names.push(link.labelName);
    else labelNamesByTask.set(taskId, [link.labelName]);
  }
  return { labelRowsByName, labelNamesByTask };
}

export function labelsForTask(
  lookup: TaskLabelLookup,
  taskId: string,
): Label[] {
  return (lookup.labelNamesByTask.get(taskId) ?? [])
    .map((name) => {
      const row = lookup.labelRowsByName.get(name);
      return row ? rowToLabel(row) : orphanLinkedLabel(name);
    })
    .filter((label): label is NonNullable<typeof label> => !!label);
}

export function rowToTask(row: TaskSyncRow, labels: Label[] = []): Task {
  return TaskSchema.parse({
    id: row.id,
    title: row.title,
    status: row.status ?? "inbox",
    kind: row.kind ?? "user",
    description: row.description ?? null,
    priority: row.priority ?? null,
    energyLevel: row.energyLevel ?? null,
    isFocusedToday: toBool(row.isFocusedToday),
    dueDate: row.dueDate ?? null,
    time: row.time ?? null,
    timezone: row.timezone ?? null,
    alarmEnabled: toBool(row.alarmEnabled),
    startDate: row.startDate ?? null,
    reviewAt: row.reviewAt ?? null,
    completedAt: row.completedAt ?? null,
    archivedAt: row.archivedAt ?? null,
    recurrence: parseJson(row.recurrence),
    trigger: parseJson(row.trigger),
    attachments: parseJson(row.attachments),
    checklist: parseJson(row.checklist),
    projectId: row.projectId ?? null,
    sectionId: row.sectionId ?? null,
    parentTaskId: row.parentTaskId ?? null,
    assigneeId: row.assigneeId ?? null,
    agentLastRunId: row.agentLastRunId ?? null,
    agentLastTouchedAt: row.agentLastTouchedAt ?? null,
    agentReviewedAt: row.agentReviewedAt ?? null,
    blockerReason: row.blockerReason ?? null,
    blockedBy: parseJson(row.blockedBy),
    blocks: parseJson(row.blocks),
    orderNums: parseJson(row.orderNums),
    deletedAt: row.deletedAt ?? null,
    purgedAt: row.purgedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    labels,
  });
}

export function rowToComment(
  row: CommentSyncRow,
  author: CommentAuthor | null = null,
): CommentWithAuthor {
  return CommentWithAuthorSchema.parse({
    id: row.id,
    taskId: row.taskId,
    userId: row.userId,
    agentTaskId: row.agentTaskId ?? null,
    text: row.text,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    author,
  });
}
