import type {
  CommentAuthor,
  CommentWithAuthor,
  Label,
  LabelKind,
  Notification,
  Project,
  Section,
  Task,
} from "../schemas/index.ts";
import {
  contextNamesFromLabels,
  filterLabelsByKind,
  normalizeContextName,
} from "../util/label-kind.ts";
import { buildOptimisticTask } from "../util/build-optimistic-task.ts";
import { buildTaskStatusPatch } from "../util/task-status-patch.ts";
import { randomUUID } from "../util/uuid.ts";
import type { SqlStatementSyncPayload } from "../sync/oplog.ts";
import type { LocalFirstClient } from "./client.ts";
import {
  buildDeleteStatement,
  buildInsertStatement,
  buildUpdateStatement,
  canonicalizeInsertStatement,
} from "./sql.ts";
import type { ProjectWithRole } from "./types.ts";

export type OptimisticCommentAuthor = CommentAuthor | null;

export type CreateLocalTaskInput = Parameters<typeof buildOptimisticTask>[1] & {
  id?: string;
  labelNames?: string[];
};

function taskToSqlRow(task: Partial<Task>): Record<string, unknown> {
  const row = { ...task } as Record<string, unknown>;
  delete row.labels;
  return row;
}

function taskSnapshotUpdateRow(task: Task): Record<string, unknown> {
  const row = taskToSqlRow(task);
  delete row.id;
  return row;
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
    effective.projectId !== undefined &&
    effective.projectId !== null &&
    effective.status === undefined &&
    current.status === "inbox"
  ) {
    effective = { ...effective, status: "next" };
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
    const statusPatch = buildTaskStatusPatch(current, effective.status);
    return { ...effective, ...statusPatch };
  }

  return effective;
}

function projectToSqlRow(project: Partial<ProjectWithRole>): Record<string, unknown> {
  const row = { ...project } as Record<string, unknown>;
  delete row.role;
  return row;
}

function commentToSqlRow(comment: Partial<CommentWithAuthor>): Record<string, unknown> {
  const row = { ...comment } as Record<string, unknown>;
  delete row.author;
  return row;
}

function getTask(client: LocalFirstClient, taskId: string): Task | undefined {
  return client.db.listTasks().find((task) => task.id === taskId);
}

function getProject(
  client: LocalFirstClient,
  projectId: string,
): ProjectWithRole | undefined {
  return client.db.listProjects().find((project) => project.id === projectId);
}

function getSection(
  client: LocalFirstClient,
  sectionId: string,
): Section | undefined {
  return client.db.listSections().find((section) => section.id === sectionId);
}

function getLabel(client: LocalFirstClient, name: string): Label | undefined {
  return client.db.listLabels().find((label) => label.name === name);
}

function getComment(
  client: LocalFirstClient,
  commentId: string,
): CommentWithAuthor | undefined {
  return client.db
    .listTasks()
    .flatMap((task) => client.db.listCommentsForTask(task.id))
    .find((comment) => comment.id === commentId);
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
  await client.sync.pull().catch(() => undefined);
}

export async function createLocalProject(
  client: LocalFirstClient,
  data: { name: string; description?: string | null },
): Promise<ProjectWithRole> {
  const now = new Date();
  const project: ProjectWithRole = {
    id: randomUUID(),
    name: data.name,
    description: data.description ?? null,
    status: "active",
    supportNotes: null,
    isSequential: null,
    isFocused: null,
    orderNum: null,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    role: "admin",
  };
  await client.sync.enqueueStatements([
    buildInsertStatement("projects", projectToSqlRow(project)),
  ]);
  return getProject(client, project.id) ?? project;
}

export async function updateLocalProject(
  client: LocalFirstClient,
  projectId: string,
  patch: Partial<Project>,
): Promise<ProjectWithRole> {
  const statement = buildUpdateStatement("projects", "id", projectId, patch);
  if (statement) await client.sync.enqueueStatements([statement]);
  const project = getProject(client, projectId);
  if (!project) throw new Error("Project not found");
  return project;
}

export async function deleteLocalProject(
  client: LocalFirstClient,
  projectId: string,
): Promise<void> {
  await client.sync.enqueueStatements([
    buildDeleteStatement("projects", "id", projectId),
  ]);
}

export async function createLocalSection(
  client: LocalFirstClient,
  data: {
    projectId: string;
    title: string;
    description?: string | null;
    orderNum?: number | null;
  },
): Promise<Section> {
  const now = new Date();
  const section: Section = {
    id: randomUUID(),
    projectId: data.projectId,
    title: data.title,
    description: data.description ?? null,
    orderNum: data.orderNum ?? null,
    isCollapsed: null,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  await client.sync.enqueueStatements([
    buildInsertStatement("sections", section),
  ]);
  return getSection(client, section.id) ?? section;
}

export async function updateLocalSection(
  client: LocalFirstClient,
  sectionId: string,
  patch: Partial<Section>,
): Promise<Section> {
  const statement = buildUpdateStatement("sections", "id", sectionId, patch);
  if (statement) await client.sync.enqueueStatements([statement]);
  const section = getSection(client, sectionId);
  if (!section) throw new Error("Section not found");
  return section;
}

export async function deleteLocalSection(
  client: LocalFirstClient,
  sectionId: string,
): Promise<void> {
  await client.sync.enqueueStatements([
    buildDeleteStatement("sections", "id", sectionId),
  ]);
}

export async function updateLocalTask(
  client: LocalFirstClient,
  taskId: string,
  patch: Partial<Task>,
): Promise<Task> {
  const current = getTask(client, taskId);
  const effectivePatch = {
    ...(current ? buildTaskUpdatePatch(current, patch) : patch),
    updatedAt: new Date(),
  };
  const statement = buildUpdateStatement(
    "tasks",
    "id",
    taskId,
    taskToSqlRow(effectivePatch),
  );
  if (statement) await client.sync.enqueueStatements([statement]);
  const task = getTask(client, taskId);
  if (!task) throw new Error("Task not found");
  return task;
}

export async function createLocalTask(
  client: LocalFirstClient,
  input: CreateLocalTaskInput,
): Promise<Task> {
  const { id = randomUUID(), labelNames = [], ...overrides } = input;
  const task = buildOptimisticTask(id, overrides);
  await client.sync.enqueueStatements([
    buildInsertStatement("tasks", taskToSqlRow(task)),
  ]);
  if (labelNames.length > 0) {
    await syncLocalTaskLabels(client, id, labelNames, "label");
  }
  if (overrides.contexts && overrides.contexts.length > 0) {
    await syncLocalTaskLabels(client, id, overrides.contexts, "context");
  }
  return getTask(client, id) ?? task;
}

export async function deleteLocalTask(
  client: LocalFirstClient,
  taskId: string,
): Promise<{ ok: true; action: "archived" | "deleted"; task?: Task }> {
  const now = new Date();
  await client.sync.enqueueStatements([
    buildUpdateStatement("tasks", "id", taskId, {
      deletedAt: now,
      updatedAt: now,
    })!,
  ]);
  const stillPresent = getTask(client, taskId);
  return {
    ok: true,
    action: stillPresent ? "archived" : "deleted",
    task: stillPresent ?? undefined,
  };
}

export async function syncTaskSnapshot(
  client: LocalFirstClient,
  task: Task,
): Promise<Task> {
  // Local-only resurrect (never synced) — canonicalize so an existing row
  // is refreshed from the snapshot instead of failing the insert.
  await client.db
    .execute([
      canonicalizeInsertStatement(
        buildInsertStatement("tasks", taskToSqlRow(task)),
      ),
    ])
    .catch(() => undefined);
  const statement = buildUpdateStatement(
    "tasks",
    "id",
    task.id,
    taskSnapshotUpdateRow(task),
  );
  if (statement) {
    await client.sync.enqueueStatements([statement]).catch(() => undefined);
  }
  return getTask(client, task.id) ?? task;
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

export async function createLocalComment(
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
  const comment = buildOptimisticComment({ id, ...input });
  await client.sync.enqueueStatements([
    buildInsertStatement("comments", commentToSqlRow(comment)),
  ]);
  return getComment(client, id) ?? comment;
}

export async function updateLocalComment(
  client: LocalFirstClient,
  commentId: string,
  text: string,
): Promise<CommentWithAuthor> {
  const statement = buildUpdateStatement("comments", "id", commentId, {
    text,
    updatedAt: new Date(),
  });
  if (statement) await client.sync.enqueueStatements([statement]);
  const comment = getComment(client, commentId);
  if (!comment) throw new Error("Comment not found");
  return comment;
}

export async function deleteLocalComment(
  client: LocalFirstClient,
  commentId: string,
): Promise<void> {
  await client.sync.enqueueStatements([
    buildDeleteStatement("comments", "id", commentId),
  ]);
}

export async function updateLocalNotification(
  client: LocalFirstClient,
  notificationId: string,
  changes: Partial<Pick<Notification, "readAt" | "dismissedAt">>,
): Promise<void> {
  const statement = buildUpdateStatement(
    "notifications",
    "id",
    notificationId,
    changes,
  );
  if (statement) await client.sync.enqueueStatements([statement]);
}

export async function updateLocalNotifications(
  client: LocalFirstClient,
  notifications: Notification[],
  changesFor: (
    notification: Notification,
  ) => Partial<Pick<Notification, "readAt" | "dismissedAt">> | null,
): Promise<void> {
  const statements = notifications.flatMap((notification) => {
    const changes = changesFor(notification);
    if (!changes) return [];
    const statement = buildUpdateStatement(
      "notifications",
      "id",
      notification.id,
      changes,
    );
    return statement ? [statement] : [];
  });
  if (statements.length > 0) await client.sync.enqueueStatements(statements);
}

export async function createLocalLabel(
  client: LocalFirstClient,
  data: {
    name: string;
    kind?: LabelKind;
    color?: string | null;
  },
): Promise<Label> {
  const now = new Date();
  const label: Label = {
    name: data.name,
    kind: data.kind ?? "label",
    color: data.color ?? null,
    orderNum: null,
    createdAt: now,
    updatedAt: now,
  };
  await client.sync.enqueueStatements([
    buildInsertStatement("labels", label),
  ]);
  return getLabel(client, data.name) ?? label;
}

export async function ensureLocalLabel(
  client: LocalFirstClient,
  name: string,
  kind: "label" | "context",
): Promise<Label> {
  const existing = getLabel(client, name);
  if (existing) return existing;
  return createLocalLabel(client, { name, kind });
}

export async function deleteLocalLabel(
  client: LocalFirstClient,
  name: string,
): Promise<void> {
  await client.sync.enqueueStatements([
    buildDeleteStatement("labels", "name", name),
  ]);
}

export async function renameLocalLabel(
  client: LocalFirstClient,
  oldName: string,
  newName: string,
): Promise<void> {
  const existing = getLabel(client, oldName);
  if (!existing) return;
  const now = new Date();
  const statements: SqlStatementSyncPayload[] = [
    buildInsertStatement("labels", {
      ...existing,
      name: newName,
      updatedAt: now,
    }),
    buildUpdateStatement("task_labels", "labelName", oldName, {
      labelName: newName,
    })!,
    buildDeleteStatement("labels", "name", oldName),
  ];

  await client.sync.enqueueStatements(statements);
}

export async function setLocalLabelColor(
  client: LocalFirstClient,
  name: string,
  color: string | null,
): Promise<void> {
  const existing = getLabel(client, name);
  if (!existing) return;
  const statement = buildUpdateStatement("labels", "name", name, {
    color,
    updatedAt: new Date(),
  });
  if (!statement) return;
  await client.sync.enqueueStatements([statement]);
}

export async function attachLocalLabelToTask(
  client: LocalFirstClient,
  taskId: string,
  labelName: string,
): Promise<void> {
  await client.sync.enqueueStatements([
    buildInsertStatement("task_labels", { taskId, labelName }),
  ]);
}

export async function detachLocalLabelFromTask(
  client: LocalFirstClient,
  taskId: string,
  labelName: string,
): Promise<void> {
  await client.sync.enqueueStatements([
    {
      sql: "DELETE FROM task_labels WHERE task_id = ? AND label_name = ?",
      params: [taskId, labelName],
    },
  ]);
}

function normalizeTaskLabelName(
  name: string,
  kind: "label" | "context",
): string | null {
  return kind === "context" ? normalizeContextName(name) : name;
}

export async function addLocalTaskLabel(
  client: LocalFirstClient,
  input: { taskId: string; labelName: string; kind?: LabelKind },
): Promise<void> {
  const task = getTask(client, input.taskId);
  if (!task) return;
  const kind = input.kind ?? "label";
  const labelName = normalizeTaskLabelName(input.labelName, kind);
  if (!labelName) return;
  const current = currentTaskLabelNames(task, kind);
  if (current.includes(labelName)) return;
  await syncLocalTaskLabels(client, input.taskId, [...current, labelName], kind);
}

export async function removeLocalTaskLabel(
  client: LocalFirstClient,
  input: { taskId: string; labelName: string; kind?: LabelKind },
): Promise<void> {
  const task = getTask(client, input.taskId);
  if (!task) return;
  const kind = input.kind ?? "label";
  const labelName = normalizeTaskLabelName(input.labelName, kind);
  if (!labelName) return;
  const current = currentTaskLabelNames(task, kind);
  if (!current.includes(labelName)) return;
  await syncLocalTaskLabels(
    client,
    input.taskId,
    current.filter((name) => name !== labelName),
    kind,
  );
}

function currentTaskLabelNames(task: Task, kind: "label" | "context"): string[] {
  return kind === "context"
    ? contextNamesFromLabels(task.labels)
    : filterLabelsByKind(task.labels, "label").map((label) => label.name);
}

export async function syncLocalTaskLabels(
  client: LocalFirstClient,
  taskId: string,
  nextNames: string[],
  kind: "label" | "context",
): Promise<void> {
  const task = getTask(client, taskId);
  if (!task) return;

  const normalizedNextNames =
    kind === "context"
      ? Array.from(
          new Set(
            nextNames
              .map((name) => normalizeContextName(name))
              .filter((name): name is string => name !== null),
          ),
        )
      : nextNames;
  const currentNames = currentTaskLabelNames(task, kind);
  const toAdd = normalizedNextNames.filter(
    (name) => !currentNames.includes(name),
  );
  const toRemove = currentNames.filter(
    (name) => !normalizedNextNames.includes(name),
  );
  if (toAdd.length === 0 && toRemove.length === 0) {
    return;
  }

  const now = new Date();
  const statements: SqlStatementSyncPayload[] = [];
  for (const name of toAdd) {
    const existing = getLabel(client, name);
    if (!existing) {
      statements.push(
        buildInsertStatement("labels", {
          name,
          kind,
          color: null,
          orderNum: null,
          createdAt: now,
          updatedAt: now,
        } satisfies Label),
      );
    }
    statements.push(
      buildInsertStatement("task_labels", { taskId, labelName: name }),
    );
  }
  for (const name of toRemove) {
    statements.push({
      sql: "DELETE FROM task_labels WHERE task_id = ? AND label_name = ?",
      params: [taskId, name],
    });
  }
  if (statements.length > 0) await client.sync.enqueueStatements(statements);
}
