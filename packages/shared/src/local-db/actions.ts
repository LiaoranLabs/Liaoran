import {
  CommentWithAuthorSchema,
  LabelSchema,
  ProjectSchema,
  SectionSchema,
  TaskSchema,
  type CommentAuthor,
  type CommentWithAuthor,
  type Label,
  type LabelKind,
  type Notification,
  type Project,
  type Section,
  type Task,
} from "../schemas/index.ts";
import {
  entitySyncKeyOfChange,
  type CanonicalEntityChange,
  type CommentSyncRow,
  type LabelSyncRow,
  type NotificationSyncRow,
  type ProjectSyncRow,
  type SectionSyncRow,
  type SyncEntityTypes,
  type TaskLabelSyncRow,
  type TaskSyncRow,
} from "../sync/oplog.ts";
import type {
  SyncEntityName,
  SyncEntityRow,
} from "../sync/entity-schema.ts";
import {
  normalizeContextName,
  orphanLinkedLabel,
} from "../util/label-kind.ts";
import { newTaskFirstOrderNums } from "../task-order.ts";
import { buildOptimisticTask } from "../util/build-optimistic-task.ts";
import { buildTaskStatusPatch } from "../util/task-status-patch.ts";
import { randomUUID } from "../util/uuid.ts";
import type { LocalFirstClient } from "./client.ts";
import type { ProjectWithRole } from "./types.ts";

export type OptimisticCommentAuthor = CommentAuthor | null;

export type CreateLocalTaskInput = Parameters<typeof buildOptimisticTask>[1] & {
  id?: string;
  labelNames?: string[];
};

export interface UpdateLocalProjectPatch {
  name?: string;
  description?: string | null;
  backgroundUrl?: string | null;
  pmAgentId?: string | null;
  status?: Project["status"];
  supportNotes?: string | null;
  isSequential?: boolean | null;
  isFocused?: boolean | null;
  orderNum?: number | null;
  archivedAt?: Date | null;
  /** Web compatibility field mapped to status + archivedAt. */
  archived?: boolean;
}

const mutationTails = new WeakMap<LocalFirstClient, Promise<void>>();

async function serializeMutation<T>(
  client: LocalFirstClient,
  run: () => Promise<T>,
): Promise<T> {
  const previous = mutationTails.get(client)?.catch(() => undefined) ??
    Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => gate);
  mutationTails.set(client, tail);
  await previous;
  try {
    return await run();
  } finally {
    release();
    if (mutationTails.get(client) === tail) mutationTails.delete(client);
  }
}

function serializedMutation<Args extends unknown[], Result>(
  run: (client: LocalFirstClient, ...args: Args) => Promise<Result>,
): (client: LocalFirstClient, ...args: Args) => Promise<Result> {
  return (client, ...args) =>
    serializeMutation(client, () => run(client, ...args));
}

function put<E extends SyncEntityName>(
  entity: E,
  row: SyncEntityRow<E>,
): CanonicalEntityChange {
  return { op: "put", entity, row } as CanonicalEntityChange;
}

function remove<E extends SyncEntityName>(
  entity: E,
  key: SyncEntityTypes[E]["key"],
): CanonicalEntityChange {
  return { op: "delete", entity, key: [...key] } as CanonicalEntityChange;
}

async function enqueue(
  client: LocalFirstClient,
  changes: readonly CanonicalEntityChange[],
): Promise<void> {
  if (changes.length === 0) return;
  await client.sync.enqueueChanges(
    [...changes].sort((left, right) =>
      entitySyncKeyOfChange(left).localeCompare(
        entitySyncKeyOfChange(right),
      ),
    ),
  );
}

function parseJson(value: string | null): unknown {
  if (value === null) return null;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function jsonValue(value: unknown): string | null {
  return value == null ? null : JSON.stringify(value);
}

function flagValue(value: boolean | null | undefined): 0 | 1 | null {
  return value == null ? null : value ? 1 : 0;
}

function flagView(value: 0 | 1 | null): boolean | null {
  return value == null ? null : value === 1;
}

function dateValue(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

function projectFromRow(row: ProjectSyncRow): ProjectWithRole {
  return {
    ...ProjectSchema.parse({
      id: row.id,
      name: row.name,
      description: row.description,
      status: row.status,
      supportNotes: row.supportNotes,
      isSequential: flagView(row.isSequential),
      isFocused: flagView(row.isFocused),
      orderNum: row.orderNum,
      archivedAt: row.archivedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }),
    role: "admin",
  };
}

function isVisibleProjectRow(row: ProjectSyncRow): boolean {
  return row.deletedAt === null && row.status !== "delete";
}

function isVisibleLabelRow(row: LabelSyncRow): boolean {
  return row.deletedAt === null;
}

function sectionFromRow(row: SectionSyncRow): Section {
  return SectionSchema.parse({
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    description: row.description,
    orderNum: row.orderNum,
    isCollapsed: flagView(row.isCollapsed),
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

function labelFromRow(row: LabelSyncRow): Label {
  return LabelSchema.parse({
    name: row.name,
    kind: row.kind,
    color: row.color,
    orderNum: row.orderNum,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

function taskFromRow(row: TaskSyncRow, labels: Label[] = []): Task {
  return TaskSchema.parse({
    id: row.id,
    title: row.title,
    status: row.status,
    kind: row.kind,
    description: row.description,
    priority: row.priority,
    energyLevel: row.energyLevel,
    isFocusedToday: flagView(row.isFocusedToday),
    dueDate: row.dueDate,
    startDate: row.startDate,
    reviewAt: row.reviewAt,
    completedAt: row.completedAt,
    archivedAt: row.archivedAt,
    recurrence: parseJson(row.recurrence),
    trigger: parseJson(row.trigger),
    attachments: parseJson(row.attachments),
    checklist: parseJson(row.checklist),
    projectId: row.projectId,
    sectionId: row.sectionId,
    parentTaskId: row.parentTaskId,
    assigneeId: row.assigneeId,
    agentLastRunId: row.agentLastRunId,
    agentLastTouchedAt: row.agentLastTouchedAt,
    agentReviewedAt: row.agentReviewedAt,
    blockerReason: row.blockerReason,
    blockedBy: parseJson(row.blockedBy),
    blocks: parseJson(row.blocks),
    orderNums: parseJson(row.orderNums),
    deletedAt: row.deletedAt,
    purgedAt: row.purgedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    labels,
  });
}

function commentFromRow(
  row: CommentSyncRow,
  author: OptimisticCommentAuthor = null,
): CommentWithAuthor {
  return CommentWithAuthorSchema.parse({
    id: row.id,
    taskId: row.taskId,
    userId: row.userId,
    agentTaskId: row.agentTaskId,
    text: row.text,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    author,
  });
}

function getProject(
  client: LocalFirstClient,
  projectId: string,
): ProjectWithRole | undefined {
  const row = client.db.getEntityRow("projects", [projectId]);
  return row && isVisibleProjectRow(row) ? projectFromRow(row) : undefined;
}

function getSection(
  client: LocalFirstClient,
  sectionId: string,
): Section | undefined {
  const row = client.db.getEntityRow("sections", [sectionId]);
  return row ? sectionFromRow(row) : undefined;
}

function getLabel(client: LocalFirstClient, name: string): Label | undefined {
  const row = client.db.getEntityRow("labels", [name]);
  return row && isVisibleLabelRow(row) ? labelFromRow(row) : undefined;
}

function labelsForTask(client: LocalFirstClient, taskId: string): Label[] {
  return client.db
    .listEntityRows("task_labels")
    .filter((link) => link.taskId === taskId)
    .map((link) => {
      const label = client.db.getEntityRow("labels", [link.labelName]);
      if (!label) return orphanLinkedLabel(link.labelName);
      return isVisibleLabelRow(label) ? labelFromRow(label) : null;
    })
    .filter((label): label is Label => label !== null);
}

function getTask(client: LocalFirstClient, taskId: string): Task | undefined {
  const row = client.db.getEntityRow("tasks", [taskId]);
  if (!row || row.deletedAt !== null) return undefined;
  return taskFromRow(row, labelsForTask(client, taskId));
}

function getComment(
  client: LocalFirstClient,
  commentId: string,
): CommentWithAuthor | undefined {
  const row = client.db.getEntityRow("comments", [commentId]);
  return row ? commentFromRow(row) : undefined;
}

function newProjectRow(
  id: string,
  data: { name: string; description?: string | null },
  now: string,
): ProjectSyncRow {
  return {
    id,
    name: data.name,
    description: data.description ?? null,
    backgroundUrl: null,
    pmAgentId: null,
    archivedAt: null,
    status: "active",
    supportNotes: null,
    isSequential: null,
    isFocused: null,
    orderNum: null,
    rev: null,
    revBy: null,
    deletedAt: null,
    purgedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

function mergeProjectRow(
  current: ProjectSyncRow,
  patch: UpdateLocalProjectPatch,
  now: string,
): ProjectSyncRow {
  if (
    patch.archived !== undefined &&
    (patch.status !== undefined || patch.archivedAt !== undefined)
  ) {
    throw new Error("Project archived cannot be combined with status or archivedAt");
  }
  const next = { ...current, updatedAt: now };
  if (patch.name !== undefined) next.name = patch.name;
  if (patch.description !== undefined) next.description = patch.description ?? null;
  if (patch.backgroundUrl !== undefined) {
    next.backgroundUrl = patch.backgroundUrl ?? null;
  }
  if (patch.pmAgentId !== undefined) next.pmAgentId = patch.pmAgentId ?? null;
  if (patch.status !== undefined) next.status = patch.status;
  if (patch.supportNotes !== undefined) next.supportNotes = patch.supportNotes ?? null;
  if (patch.isSequential !== undefined) {
    next.isSequential = flagValue(patch.isSequential);
  }
  if (patch.isFocused !== undefined) next.isFocused = flagValue(patch.isFocused);
  if (patch.orderNum !== undefined) next.orderNum = patch.orderNum ?? null;
  if (patch.archivedAt !== undefined) {
    next.archivedAt = dateValue(patch.archivedAt);
  }
  if (patch.archived !== undefined) {
    next.status = patch.archived ? "archived" : "active";
    next.archivedAt = patch.archived ? now : null;
  }
  if (next.status === "delete" && next.deletedAt === null) {
    next.deletedAt = now;
  }
  return next;
}

function newSectionRow(
  id: string,
  data: {
    projectId: string;
    title: string;
    description?: string | null;
    orderNum?: number | null;
  },
  now: string,
): SectionSyncRow {
  return {
    id,
    projectId: data.projectId,
    title: data.title,
    description: data.description ?? null,
    orderNum: data.orderNum ?? null,
    isCollapsed: null,
    rev: null,
    revBy: null,
    archivedAt: null,
    purgedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

function mergeSectionRow(
  current: SectionSyncRow,
  patch: Partial<Section>,
  now: string,
): SectionSyncRow {
  if (patch.id !== undefined && patch.id !== current.id) {
    throw new Error("Section id cannot be changed");
  }
  const next = { ...current, updatedAt: now };
  if (patch.projectId !== undefined) next.projectId = patch.projectId;
  if (patch.title !== undefined) next.title = patch.title;
  if (patch.description !== undefined) next.description = patch.description ?? null;
  if (patch.orderNum !== undefined) next.orderNum = patch.orderNum ?? null;
  if (patch.isCollapsed !== undefined) {
    next.isCollapsed = flagValue(patch.isCollapsed);
  }
  if (patch.archivedAt !== undefined) {
    next.archivedAt = dateValue(patch.archivedAt);
  }
  return next;
}

function taskRowFromView(task: Task): TaskSyncRow {
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    kind: task.kind,
    description: task.description ?? null,
    priority: task.priority ?? null,
    energyLevel: task.energyLevel ?? null,
    timeEstimate: null,
    isFocusedToday: flagValue(task.isFocusedToday),
    dueDate: task.dueDate?.toISOString() ?? null,
    startDate: task.startDate?.toISOString() ?? null,
    reviewAt: task.reviewAt?.toISOString() ?? null,
    completedAt: task.completedAt?.toISOString() ?? null,
    recurrence: jsonValue(task.recurrence),
    trigger: jsonValue(task.trigger),
    attachments: jsonValue(task.attachments),
    checklist: jsonValue(task.checklist),
    projectId: task.projectId ?? null,
    sectionId: task.sectionId ?? null,
    parentTaskId: task.parentTaskId ?? null,
    assigneeId: task.assigneeId ?? null,
    blockerReason: task.blockerReason ?? null,
    blockedBy: jsonValue(task.blockedBy),
    blocks: jsonValue(task.blocks),
    orderNums: jsonValue(task.orderNums),
    agentLastRunId: task.agentLastRunId ?? null,
    agentLastTouchedAt: task.agentLastTouchedAt?.toISOString() ?? null,
    agentReviewedAt: task.agentReviewedAt?.toISOString() ?? null,
    rev: null,
    revBy: null,
    archivedAt: task.archivedAt?.toISOString() ?? null,
    deletedAt: task.deletedAt?.toISOString() ?? null,
    purgedAt: task.purgedAt?.toISOString() ?? null,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
  };
}

function mergeTaskRow(
  current: TaskSyncRow,
  patch: Partial<Task>,
  now: string,
): TaskSyncRow {
  if (patch.id !== undefined && patch.id !== current.id) {
    throw new Error("Task id cannot be changed");
  }
  const currentView = taskFromRow(current);
  const effective = buildTaskUpdatePatch(currentView, patch);
  const next = { ...current, updatedAt: now };
  if (effective.title !== undefined) next.title = effective.title;
  if (effective.status !== undefined) next.status = effective.status;
  if (effective.kind !== undefined) next.kind = effective.kind;
  if (effective.description !== undefined) {
    next.description = effective.description ?? null;
  }
  if (effective.priority !== undefined) next.priority = effective.priority ?? null;
  if (effective.energyLevel !== undefined) {
    next.energyLevel = effective.energyLevel ?? null;
  }
  if (effective.isFocusedToday !== undefined) {
    next.isFocusedToday = flagValue(effective.isFocusedToday);
  }
  if (effective.dueDate !== undefined) next.dueDate = dateValue(effective.dueDate);
  if (effective.startDate !== undefined) {
    next.startDate = dateValue(effective.startDate);
  }
  if (effective.reviewAt !== undefined) {
    next.reviewAt = dateValue(effective.reviewAt);
  }
  if (effective.completedAt !== undefined) {
    next.completedAt = dateValue(effective.completedAt);
  }
  if (effective.recurrence !== undefined) {
    next.recurrence = jsonValue(effective.recurrence);
  }
  if (effective.trigger !== undefined) {
    next.trigger = jsonValue(effective.trigger);
  }
  if (effective.attachments !== undefined) {
    next.attachments = jsonValue(effective.attachments);
  }
  if (effective.checklist !== undefined) {
    next.checklist = jsonValue(effective.checklist);
  }
  if (effective.projectId !== undefined) next.projectId = effective.projectId ?? null;
  if (effective.sectionId !== undefined) next.sectionId = effective.sectionId ?? null;
  if (effective.parentTaskId !== undefined) {
    next.parentTaskId = effective.parentTaskId ?? null;
  }
  if (effective.assigneeId !== undefined) {
    next.assigneeId = effective.assigneeId ?? null;
  }
  if (effective.agentLastRunId !== undefined) {
    next.agentLastRunId = effective.agentLastRunId ?? null;
  }
  if (effective.agentLastTouchedAt !== undefined) {
    next.agentLastTouchedAt = dateValue(effective.agentLastTouchedAt);
  }
  if (effective.agentReviewedAt !== undefined) {
    next.agentReviewedAt = dateValue(effective.agentReviewedAt);
  }
  if (effective.blockerReason !== undefined) {
    next.blockerReason = effective.blockerReason ?? null;
  }
  if (effective.blockedBy !== undefined) next.blockedBy = jsonValue(effective.blockedBy);
  if (effective.blocks !== undefined) next.blocks = jsonValue(effective.blocks);
  if (effective.orderNums !== undefined) next.orderNums = jsonValue(effective.orderNums);
  if (effective.archivedAt !== undefined) {
    next.archivedAt = dateValue(effective.archivedAt);
  }
  if (effective.deletedAt !== undefined) {
    next.deletedAt = dateValue(effective.deletedAt);
  }
  if (effective.purgedAt !== undefined) next.purgedAt = dateValue(effective.purgedAt);
  return next;
}

function newLabelRow(
  name: string,
  kind: LabelKind,
  color: string | null,
  now: string,
): LabelSyncRow {
  return {
    name,
    kind,
    color,
    orderNum: null,
    rev: null,
    revBy: null,
    deletedAt: null,
    purgedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

function relatedTaskDeletes(
  client: LocalFirstClient,
  taskIds: ReadonlySet<string>,
): CanonicalEntityChange[] {
  const changes: CanonicalEntityChange[] = [];
  for (const link of client.db.listEntityRows("task_labels")) {
    if (taskIds.has(link.taskId)) {
      changes.push(remove("task_labels", [link.taskId, link.labelName]));
    }
  }
  for (const comment of client.db.listEntityRows("comments")) {
    if (taskIds.has(comment.taskId)) changes.push(remove("comments", [comment.id]));
  }
  for (const notification of client.db.listEntityRows("notifications")) {
    if (notification.taskId && taskIds.has(notification.taskId)) {
      changes.push(remove("notifications", [notification.id]));
    }
  }
  for (const taskId of taskIds) changes.push(remove("tasks", [taskId]));
  return changes;
}

export function buildTaskUpdatePatch(
  current: Task,
  patch: Partial<Task>,
): Partial<Task> {
  let effective: Partial<Task> = { ...patch };
  if (
    effective.projectId !== undefined &&
    effective.projectId !== current.projectId &&
    effective.sectionId === undefined
  ) {
    effective = { ...effective, sectionId: null };
  }
  if (
    effective.dueDate !== undefined &&
    effective.dueDate !== null &&
    effective.status === undefined &&
    current.status !== "someday" &&
    current.status !== "done" &&
    current.status !== "archived"
  ) {
    effective = { ...effective, status: "next" };
  }
  if (effective.status !== undefined) {
    return {
      ...effective,
      ...buildTaskStatusPatch(current, effective.status),
    };
  }
  return effective;
}

export function getLocalTask(
  client: LocalFirstClient,
  taskId: string,
): Task | undefined {
  return getTask(client, taskId);
}

export function getLocalProject(
  client: LocalFirstClient,
  projectId: string,
): ProjectWithRole | undefined {
  return getProject(client, projectId);
}

export async function refreshLocalData(
  client: LocalFirstClient,
): Promise<void> {
  await client.sync.pull();
}

async function createLocalProjectUnlocked(
  client: LocalFirstClient,
  data: { name: string; description?: string | null },
): Promise<ProjectWithRole> {
  const now = new Date().toISOString();
  const row = newProjectRow(randomUUID(), data, now);
  await enqueue(client, [put("projects", row)]);
  return projectFromRow(row);
}

async function updateLocalProjectUnlocked(
  client: LocalFirstClient,
  projectId: string,
  patch: UpdateLocalProjectPatch,
): Promise<ProjectWithRole> {
  return serializeMutation(client, async () => {
    const current = client.db.getEntityRow("projects", [projectId]);
    if (!current || !isVisibleProjectRow(current)) {
      throw new Error("Project not found");
    }
    if (Object.keys(patch).length === 0) return projectFromRow(current);
    const row = mergeProjectRow(current, patch, new Date().toISOString());
    await enqueue(client, [put("projects", row)]);
    return projectFromRow(row);
  });
}

async function deleteLocalProjectUnlocked(
  client: LocalFirstClient,
  projectId: string,
): Promise<void> {
  const tasks = client.db
    .listEntityRows("tasks")
    .filter((task) => task.projectId === projectId);
  const taskIds = new Set(tasks.map((task) => task.id));
  const changes = relatedTaskDeletes(client, taskIds);
  for (const section of client.db.listEntityRows("sections")) {
    if (section.projectId === projectId) {
      changes.push(remove("sections", [section.id]));
    }
  }
  if (client.db.getEntityRow("projects", [projectId])) {
    changes.push(remove("projects", [projectId]));
  }
  await enqueue(client, changes);
}

async function createLocalSectionUnlocked(
  client: LocalFirstClient,
  data: {
    projectId: string;
    title: string;
    description?: string | null;
    orderNum?: number | null;
  },
): Promise<Section> {
  const now = new Date().toISOString();
  const row = newSectionRow(randomUUID(), data, now);
  await enqueue(client, [put("sections", row)]);
  return sectionFromRow(row);
}

async function updateLocalSectionUnlocked(
  client: LocalFirstClient,
  sectionId: string,
  patch: Partial<Section>,
): Promise<Section> {
  return serializeMutation(client, async () => {
    const current = client.db.getEntityRow("sections", [sectionId]);
    if (!current) throw new Error("Section not found");
    if (Object.keys(patch).length === 0) return sectionFromRow(current);
    const now = new Date().toISOString();
    const changes: CanonicalEntityChange[] = [];
    let effective = patch;
    if (patch.archivedAt) {
      const archivedAt = new Date(now);
      effective = { ...patch, archivedAt };
      for (const task of client.db.listEntityRows("tasks")) {
        if (task.sectionId === sectionId) {
          changes.push(
            put("tasks", {
              ...task,
              status: "archived",
              archivedAt: now,
              updatedAt: now,
            }),
          );
        }
      }
    }
    const row = mergeSectionRow(current, effective, now);
    changes.push(put("sections", row));
    await enqueue(client, changes);
    return sectionFromRow(row);
  });
}

async function archiveLocalSectionUnlocked(
  client: LocalFirstClient,
  sectionId: string,
): Promise<void> {
  const section = client.db.getEntityRow("sections", [sectionId]);
  const now = new Date().toISOString();
  const changes: CanonicalEntityChange[] = [];
  for (const task of client.db.listEntityRows("tasks")) {
    if (task.sectionId === sectionId) {
      changes.push(
        put("tasks", {
          ...task,
          status: "archived",
          archivedAt: now,
          updatedAt: now,
        }),
      );
    }
  }
  if (section) {
    changes.push(
      put("sections", { ...section, archivedAt: now, updatedAt: now }),
    );
  }
  await enqueue(client, changes);
}

async function unarchiveLocalSectionUnlocked(
  client: LocalFirstClient,
  sectionId: string,
): Promise<void> {
  const section = client.db.getEntityRow("sections", [sectionId]);
  if (!section) return;
  await enqueue(client, [
    put("sections", {
      ...section,
      archivedAt: null,
      updatedAt: new Date().toISOString(),
    }),
  ]);
}

async function deleteLocalSectionUnlocked(
  client: LocalFirstClient,
  sectionId: string,
): Promise<void> {
  const taskIds = new Set(
    client.db
      .listEntityRows("tasks")
      .filter((task) => task.sectionId === sectionId)
      .map((task) => task.id),
  );
  const changes = relatedTaskDeletes(client, taskIds);
  if (client.db.getEntityRow("sections", [sectionId])) {
    changes.push(remove("sections", [sectionId]));
  }
  await enqueue(client, changes);
}

async function createLocalTaskUnlocked(
  client: LocalFirstClient,
  input: CreateLocalTaskInput,
): Promise<Task> {
  const { id = randomUUID(), labelNames = [], ...overrides } = input;
  const task = buildOptimisticTask(id, overrides);
  // New tasks land FIRST in every list they appear on unless the caller
  // positioned them explicitly (e.g. a kanban column insert).
  if (!overrides.orderNums) {
    task.orderNums = newTaskFirstOrderNums(client.db.listTasks(), task);
  }
  const taskRow = taskRowFromView(task);
  const desired = new Map<string, LabelKind>();
  for (const name of labelNames.filter(Boolean)) desired.set(name, "label");
  for (const raw of overrides.contexts ?? []) {
    const name = normalizeContextName(raw);
    if (name) desired.set(name, "context");
  }
  const changes: CanonicalEntityChange[] = [put("tasks", taskRow)];
  for (const [name, kind] of desired) {
    if (!getLabel(client, name)) {
      changes.push(put("labels", newLabelRow(name, kind, null, taskRow.createdAt)));
    }
    changes.push(put("task_labels", { taskId: id, labelName: name }));
  }
  await enqueue(client, changes);
  return getTask(client, id) ?? taskFromRow(taskRow);
}

async function updateLocalTaskUnlocked(
  client: LocalFirstClient,
  taskId: string,
  patch: Partial<Task>,
): Promise<Task> {
  return serializeMutation(client, async () => {
    const current = client.db.getEntityRow("tasks", [taskId]);
    if (!current || current.deletedAt !== null) throw new Error("Task not found");
    const row = mergeTaskRow(current, patch, new Date().toISOString());
    await enqueue(client, [put("tasks", row)]);
    return taskFromRow(row, labelsForTask(client, taskId));
  });
}

async function deleteLocalTaskUnlocked(
  client: LocalFirstClient,
  taskId: string,
): Promise<{ ok: true; action: "deleted"; task?: Task }> {
  const current = client.db.getEntityRow("tasks", [taskId]);
  const task = getTask(client, taskId);
  if (current) {
    await enqueue(client, relatedTaskDeletes(client, new Set([taskId])));
  }
  return { ok: true, action: "deleted", ...(task ? { task } : {}) };
}

export function buildOptimisticComment(input: {
  id: string;
  taskId: string;
  text: string;
  userId: string;
  author: OptimisticCommentAuthor;
  agentTaskId?: string | null;
}): CommentWithAuthor {
  const now = new Date();
  return {
    id: input.id,
    taskId: input.taskId,
    userId: input.userId,
    text: input.text,
    agentTaskId: input.agentTaskId ?? null,
    createdAt: now,
    updatedAt: now,
    author: input.author,
  };
}

async function createLocalCommentUnlocked(
  client: LocalFirstClient,
  input: {
    taskId: string;
    text: string;
    userId: string;
    author: OptimisticCommentAuthor;
    agentTaskId?: string | null;
  },
): Promise<CommentWithAuthor> {
  const id = randomUUID();
  const now = new Date().toISOString();
  const row: CommentSyncRow = {
    id,
    taskId: input.taskId,
    userId: input.userId,
    agentTaskId: input.agentTaskId ?? null,
    text: input.text,
    createdAt: now,
    updatedAt: now,
  };
  await enqueue(client, [put("comments", row)]);
  return commentFromRow(row, input.author);
}

async function updateLocalCommentUnlocked(
  client: LocalFirstClient,
  commentId: string,
  text: string,
): Promise<CommentWithAuthor> {
  return serializeMutation(client, async () => {
    const current = client.db.getEntityRow("comments", [commentId]);
    if (!current) throw new Error("Comment not found");
    const row = { ...current, text, updatedAt: new Date().toISOString() };
    await enqueue(client, [put("comments", row)]);
    return commentFromRow(row);
  });
}

async function deleteLocalCommentUnlocked(
  client: LocalFirstClient,
  commentId: string,
): Promise<void> {
  const changes: CanonicalEntityChange[] = [];
  for (const notification of client.db.listEntityRows("notifications")) {
    if (
      notification.entityId === commentId &&
      (notification.kind === "agent_comment" || notification.kind === "mention")
    ) {
      changes.push(remove("notifications", [notification.id]));
    }
  }
  if (client.db.getEntityRow("comments", [commentId])) {
    changes.push(remove("comments", [commentId]));
  }
  await enqueue(client, changes);
}

function updatedNotificationRow(
  current: NotificationSyncRow,
  changes: Partial<Pick<Notification, "readAt" | "dismissedAt">>,
): NotificationSyncRow {
  const next = { ...current };
  if (changes.readAt !== undefined) next.readAt = dateValue(changes.readAt);
  if (changes.dismissedAt !== undefined) {
    next.dismissedAt = dateValue(changes.dismissedAt);
  }
  return next;
}

async function updateLocalNotificationUnlocked(
  client: LocalFirstClient,
  notificationId: string,
  changes: Partial<Pick<Notification, "readAt" | "dismissedAt">>,
): Promise<void> {
  await serializeMutation(client, async () => {
    const current = client.db.getEntityRow("notifications", [notificationId]);
    if (!current) return;
    if (changes.readAt === undefined && changes.dismissedAt === undefined) {
      return;
    }
    await enqueue(client, [
      put("notifications", updatedNotificationRow(current, changes)),
    ]);
  });
}

async function updateLocalNotificationsUnlocked(
  client: LocalFirstClient,
  notifications: Notification[],
  changesFor: (
    notification: Notification,
  ) => Partial<Pick<Notification, "readAt" | "dismissedAt">> | null,
): Promise<void> {
  const facts: CanonicalEntityChange[] = [];
  for (const notification of notifications) {
    const changes = changesFor(notification);
    if (!changes) continue;
    const current = client.db.getEntityRow("notifications", [notification.id]);
    if (!current) continue;
    if (changes.readAt === undefined && changes.dismissedAt === undefined) {
      continue;
    }
    facts.push(put("notifications", updatedNotificationRow(current, changes)));
  }
  for (let offset = 0; offset < facts.length; offset += 1_000) {
    await enqueue(client, facts.slice(offset, offset + 1_000));
  }
}

async function createLocalLabelUnlocked(
  client: LocalFirstClient,
  data: { name: string; kind?: LabelKind; color?: string | null },
): Promise<Label> {
  const row = newLabelRow(
    data.name,
    data.kind ?? "label",
    data.color ?? null,
    new Date().toISOString(),
  );
  await enqueue(client, [put("labels", row)]);
  return labelFromRow(row);
}

async function ensureLocalLabelUnlocked(
  client: LocalFirstClient,
  name: string,
  kind: "label" | "context",
): Promise<Label> {
  return getLabel(client, name) ?? createLocalLabelUnlocked(client, { name, kind });
}

async function deleteLocalLabelUnlocked(
  client: LocalFirstClient,
  name: string,
): Promise<void> {
  const changes = client.db
    .listEntityRows("task_labels")
    .filter((link) => link.labelName === name)
    .map((link) => remove("task_labels", [link.taskId, link.labelName]));
  if (client.db.getEntityRow("labels", [name])) {
    changes.push(remove("labels", [name]));
  }
  await enqueue(client, changes);
}

async function renameLocalLabelUnlocked(
  client: LocalFirstClient,
  oldName: string,
  newName: string,
): Promise<void> {
  await serializeMutation(client, async () => {
    if (oldName === newName) return;
    const existing = client.db.getEntityRow("labels", [oldName]);
    if (!existing || !isVisibleLabelRow(existing)) return;
    if (getLabel(client, newName)) {
      throw new Error("Label name already exists");
    }
    const now = new Date().toISOString();
    const changes: CanonicalEntityChange[] = [
      remove("labels", [oldName]),
      put("labels", { ...existing, name: newName, updatedAt: now }),
    ];
    for (const link of client.db.listEntityRows("task_labels")) {
      if (link.labelName !== oldName) continue;
      changes.push(
        remove("task_labels", [link.taskId, oldName]),
        put("task_labels", { taskId: link.taskId, labelName: newName }),
      );
    }
    await enqueue(client, changes);
  });
}

async function setLocalLabelColorUnlocked(
  client: LocalFirstClient,
  name: string,
  color: string | null,
): Promise<void> {
  await serializeMutation(client, async () => {
    const current = client.db.getEntityRow("labels", [name]);
    if (!current || !isVisibleLabelRow(current)) return;
    await enqueue(client, [
      put("labels", { ...current, color, updatedAt: new Date().toISOString() }),
    ]);
  });
}

function labelKindFor(
  client: LocalFirstClient,
  name: string,
): LabelKind | null {
  const row = client.db.getEntityRow("labels", [name]);
  if (row && !isVisibleLabelRow(row)) return null;
  if (row) return row.kind as LabelKind;
  return orphanLinkedLabel(name)?.kind ?? "label";
}

function currentTaskLabelNames(
  client: LocalFirstClient,
  taskId: string,
  kind: "label" | "context",
): string[] {
  return client.db
    .listEntityRows("task_labels")
    .filter(
      (link) =>
        link.taskId === taskId && labelKindFor(client, link.labelName) === kind,
    )
    .map((link) => link.labelName);
}

async function attachLocalLabelToTaskUnlocked(
  client: LocalFirstClient,
  taskId: string,
  labelName: string,
): Promise<void> {
  const task = client.db.getEntityRow("tasks", [taskId]);
  if (!task || task.deletedAt !== null) return;
  await syncLocalTaskLabelsUnlocked(
    client,
    taskId,
    [...currentTaskLabelNames(client, taskId, "label"), labelName],
    "label",
  );
}

async function detachLocalLabelFromTaskUnlocked(
  client: LocalFirstClient,
  taskId: string,
  labelName: string,
): Promise<void> {
  const task = client.db.getEntityRow("tasks", [taskId]);
  if (!task || task.deletedAt !== null) return;
  await syncLocalTaskLabelsUnlocked(
    client,
    taskId,
    currentTaskLabelNames(client, taskId, "label").filter(
      (name) => name !== labelName,
    ),
    "label",
  );
}

function normalizeTaskLabelName(
  name: string,
  kind: "label" | "context",
): string | null {
  return kind === "context" ? normalizeContextName(name) : name;
}

async function addLocalTaskLabelUnlocked(
  client: LocalFirstClient,
  input: { taskId: string; labelName: string; kind?: LabelKind },
): Promise<void> {
  const kind = input.kind ?? "label";
  const labelName = normalizeTaskLabelName(input.labelName, kind);
  const task = client.db.getEntityRow("tasks", [input.taskId]);
  if (!labelName || !task || task.deletedAt !== null) return;
  const current = currentTaskLabelNames(client, input.taskId, kind);
  if (current.includes(labelName)) return;
  await syncLocalTaskLabelsUnlocked(
    client,
    input.taskId,
    [...current, labelName],
    kind,
  );
}

async function removeLocalTaskLabelUnlocked(
  client: LocalFirstClient,
  input: { taskId: string; labelName: string; kind?: LabelKind },
): Promise<void> {
  const kind = input.kind ?? "label";
  const labelName = normalizeTaskLabelName(input.labelName, kind);
  const task = client.db.getEntityRow("tasks", [input.taskId]);
  if (!labelName || !task || task.deletedAt !== null) return;
  await syncLocalTaskLabelsUnlocked(
    client,
    input.taskId,
    currentTaskLabelNames(client, input.taskId, kind).filter(
      (name) => name !== labelName,
    ),
    kind,
  );
}

async function syncLocalTaskLabelsUnlocked(
  client: LocalFirstClient,
  taskId: string,
  nextNames: string[],
  kind: "label" | "context",
): Promise<void> {
  const task = client.db.getEntityRow("tasks", [taskId]);
  if (!task || task.deletedAt !== null) return;
  const normalized = [
    ...new Set(
      (kind === "context"
        ? nextNames
            .map(normalizeContextName)
            .filter((name): name is string => name !== null)
        : nextNames
      ).filter(Boolean),
    ),
  ];
  const current = currentTaskLabelNames(client, taskId, kind);
  const add = normalized.filter((name) => !current.includes(name));
  const removeNames = current.filter((name) => !normalized.includes(name));
  if (add.length === 0 && removeNames.length === 0) return;
  const now = new Date().toISOString();
  const changes: CanonicalEntityChange[] = [];
  for (const name of add) {
    if (!getLabel(client, name)) {
      changes.push(put("labels", newLabelRow(name, kind, null, now)));
    }
    changes.push(put("task_labels", { taskId, labelName: name }));
  }
  for (const name of removeNames) {
    changes.push(remove("task_labels", [taskId, name]));
  }
  await enqueue(client, changes);
}

export const createLocalProject = serializedMutation(createLocalProjectUnlocked);
// These implementations already hold the mutation queue across their read,
// merge, and enqueue phases.
export const updateLocalProject = updateLocalProjectUnlocked;
export const deleteLocalProject = serializedMutation(deleteLocalProjectUnlocked);
export const createLocalSection = serializedMutation(createLocalSectionUnlocked);
export const updateLocalSection = updateLocalSectionUnlocked;
export const archiveLocalSection = serializedMutation(archiveLocalSectionUnlocked);
export const unarchiveLocalSection = serializedMutation(
  unarchiveLocalSectionUnlocked,
);
export const deleteLocalSection = serializedMutation(deleteLocalSectionUnlocked);
export const createLocalTask = serializedMutation(createLocalTaskUnlocked);
export const updateLocalTask = updateLocalTaskUnlocked;
export const deleteLocalTask = serializedMutation(deleteLocalTaskUnlocked);
export const createLocalComment = serializedMutation(createLocalCommentUnlocked);
export const updateLocalComment = updateLocalCommentUnlocked;
export const deleteLocalComment = serializedMutation(deleteLocalCommentUnlocked);
export const updateLocalNotification = updateLocalNotificationUnlocked;
export const updateLocalNotifications = serializedMutation(
  updateLocalNotificationsUnlocked,
);
export const createLocalLabel = serializedMutation(createLocalLabelUnlocked);
export const ensureLocalLabel = serializedMutation(ensureLocalLabelUnlocked);
export const deleteLocalLabel = serializedMutation(deleteLocalLabelUnlocked);
export const renameLocalLabel = renameLocalLabelUnlocked;
export const setLocalLabelColor = setLocalLabelColorUnlocked;
export const attachLocalLabelToTask = serializedMutation(
  attachLocalLabelToTaskUnlocked,
);
export const detachLocalLabelFromTask = serializedMutation(
  detachLocalLabelFromTaskUnlocked,
);
export const addLocalTaskLabel = serializedMutation(addLocalTaskLabelUnlocked);
export const removeLocalTaskLabel = serializedMutation(
  removeLocalTaskLabelUnlocked,
);
export const syncLocalTaskLabels = serializedMutation(
  syncLocalTaskLabelsUnlocked,
);
