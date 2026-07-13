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
import type { LocalFirstClient } from "./client.ts";
import {
  buildDeleteStatement,
  buildInsertStatement,
  buildUpdateStatement,
  buildUpsertStatement,
} from "./sql.ts";
import type { LocalSqlStatement, ProjectWithRole } from "./types.ts";

export type OptimisticCommentAuthor = CommentAuthor | null;

export type CreateLocalTaskInput = Parameters<typeof buildOptimisticTask>[1] & {
  id?: string;
  labelNames?: string[];
};

// Strips a hydrated view field (labels/role/author) that has no SQL column.
function toSqlRow(value: object, virtualField: string): Record<string, unknown> {
  const row = { ...value } as Record<string, unknown>;
  delete row[virtualField];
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

async function enqueue(
  client: LocalFirstClient,
  statements: readonly LocalSqlStatement[],
): Promise<void> {
  await client.sync.enqueueChanges(statements);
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
  await enqueue(client, [
    buildInsertStatement("projects", toSqlRow(project, "role")),
  ]);
  return getProject(client, project.id) ?? project;
}

export async function updateLocalProject(
  client: LocalFirstClient,
  projectId: string,
  patch: Partial<Project>,
): Promise<ProjectWithRole> {
  if (patch.status === "delete") {
    const existing = getProject(client, projectId);
    if (!existing) throw new Error("Project not found");
    await deleteLocalProject(client, projectId);
    return existing;
  }
  if (Object.keys(patch).length > 0) {
    const statement = buildUpdateStatement("projects", "id", projectId, {
      ...patch,
      updatedAt: new Date(),
    });
    if (statement) await enqueue(client, [statement]);
  }
  const project = getProject(client, projectId);
  if (!project) throw new Error("Project not found");
  return project;
}

export async function deleteLocalProject(
  client: LocalFirstClient,
  projectId: string,
): Promise<void> {
  await enqueue(
    client,
    [
      {
        sql: "DELETE FROM task_labels WHERE task_id IN (SELECT id FROM tasks WHERE project_id = ?)",
        params: [projectId],
      },
      {
        sql: "DELETE FROM comments WHERE task_id IN (SELECT id FROM tasks WHERE project_id = ?)",
        params: [projectId],
      },
      {
        sql: "DELETE FROM notifications WHERE task_id IN (SELECT id FROM tasks WHERE project_id = ?)",
        params: [projectId],
      },
      { sql: "DELETE FROM tasks WHERE project_id = ?", params: [projectId] },
      { sql: "DELETE FROM sections WHERE project_id = ?", params: [projectId] },
      buildDeleteStatement("projects", "id", projectId),
    ],
  );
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
  await enqueue(client, [buildInsertStatement("sections", section)]);
  return getSection(client, section.id) ?? section;
}

export async function updateLocalSection(
  client: LocalFirstClient,
  sectionId: string,
  patch: Partial<Section>,
): Promise<Section> {
  if (patch.archivedAt !== undefined) {
    if (patch.archivedAt) await archiveLocalSection(client, sectionId);
    else await unarchiveLocalSection(client, sectionId);
  }
  const { archivedAt: _archivedAt, ...remainingPatch } = patch;
  if (Object.keys(remainingPatch).length > 0) {
    const statement = buildUpdateStatement("sections", "id", sectionId, {
      ...remainingPatch,
      updatedAt: new Date(),
    });
    if (statement) await enqueue(client, [statement]);
  }
  const section = getSection(client, sectionId);
  if (!section) throw new Error("Section not found");
  return section;
}

export async function archiveLocalSection(
  client: LocalFirstClient,
  sectionId: string,
): Promise<void> {
  const now = new Date();
  await enqueue(
    client,
    [
      {
        sql: "UPDATE tasks SET status = 'archived', archived_at = ?, updated_at = ? WHERE section_id = ?",
        params: [now.toISOString(), now.toISOString(), sectionId],
      },
      buildUpdateStatement("sections", "id", sectionId, {
        archivedAt: now,
        updatedAt: now,
      })!,
    ],
  );
}

export async function unarchiveLocalSection(
  client: LocalFirstClient,
  sectionId: string,
): Promise<void> {
  const now = new Date();
  await enqueue(
    client,
    [
      buildUpdateStatement("sections", "id", sectionId, {
        archivedAt: null,
        updatedAt: now,
      })!,
    ],
  );
}

export async function deleteLocalSection(
  client: LocalFirstClient,
  sectionId: string,
): Promise<void> {
  await enqueue(
    client,
    [
      {
        sql: "DELETE FROM task_labels WHERE task_id IN (SELECT id FROM tasks WHERE section_id = ?)",
        params: [sectionId],
      },
      {
        sql: "DELETE FROM comments WHERE task_id IN (SELECT id FROM tasks WHERE section_id = ?)",
        params: [sectionId],
      },
      {
        sql: "DELETE FROM notifications WHERE task_id IN (SELECT id FROM tasks WHERE section_id = ?)",
        params: [sectionId],
      },
      { sql: "DELETE FROM tasks WHERE section_id = ?", params: [sectionId] },
      buildDeleteStatement("sections", "id", sectionId),
    ],
  );
}

export async function createLocalTask(
  client: LocalFirstClient,
  input: CreateLocalTaskInput,
): Promise<Task> {
  const { id = randomUUID(), labelNames = [], ...overrides } = input;
  const task = buildOptimisticTask(id, overrides);
  const labels = [...new Set(labelNames.filter(Boolean))];
  const contexts = [
    ...new Set(
      (overrides.contexts ?? [])
        .map(normalizeContextName)
        .filter((name): name is string => name !== null),
    ),
  ];
  const statements: LocalSqlStatement[] = [
    buildInsertStatement("tasks", toSqlRow(task, "labels")),
  ];
  for (const [kind, names] of [
    ["label", labels],
    ["context", contexts],
  ] as const) {
    for (const name of names) {
      const existing = getLabel(client, name);
      if (!existing) {
        statements.push(
          buildUpsertStatement("labels", {
            name,
            kind,
            color: null,
            orderNum: null,
            createdAt: task.createdAt,
            updatedAt: task.updatedAt,
          }),
        );
      }
      statements.push(
        buildUpsertStatement("task_labels", { taskId: id, labelName: name }),
      );
    }
  }
  await enqueue(client, statements);
  return getTask(client, id) ?? task;
}

export async function updateLocalTask(
  client: LocalFirstClient,
  taskId: string,
  patch: Partial<Task>,
): Promise<Task> {
  const current = getTask(client, taskId);
  if (!current) throw new Error("Task not found");
  const effectivePatch = {
    ...buildTaskUpdatePatch(current, patch),
    updatedAt: new Date(),
  };
  const statement = buildUpdateStatement(
    "tasks",
    "id",
    taskId,
    toSqlRow(effectivePatch, "labels"),
  );
  if (statement) await enqueue(client, [statement]);
  const task = getTask(client, taskId);
  if (!task) throw new Error("Task not found");
  return task;
}

export async function deleteLocalTask(
  client: LocalFirstClient,
  taskId: string,
): Promise<{ ok: true; action: "deleted"; task?: Task }> {
  await enqueue(
    client,
    [
      { sql: "DELETE FROM task_labels WHERE task_id = ?", params: [taskId] },
      { sql: "DELETE FROM comments WHERE task_id = ?", params: [taskId] },
      { sql: "DELETE FROM notifications WHERE task_id = ?", params: [taskId] },
      buildDeleteStatement("tasks", "id", taskId),
    ],
  );
  return { ok: true, action: "deleted" };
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
  await enqueue(client, [
    buildInsertStatement("comments", toSqlRow(comment, "author")),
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
  if (statement) await enqueue(client, [statement]);
  const comment = getComment(client, commentId);
  if (!comment) throw new Error("Comment not found");
  return comment;
}

export async function deleteLocalComment(
  client: LocalFirstClient,
  commentId: string,
): Promise<void> {
  await enqueue(
    client,
    [
      {
        sql: "DELETE FROM notifications WHERE entity_id = ? AND kind IN ('agent_comment', 'mention')",
        params: [commentId],
      },
      buildDeleteStatement("comments", "id", commentId),
    ],
  );
}

async function enqueueNotificationIds(
  client: LocalFirstClient,
  ids: readonly string[],
  field: "readAt" | "dismissedAt",
  value: Date,
): Promise<void> {
  const sorted = [...new Set(ids)].sort();
  for (let offset = 0; offset < sorted.length; offset += 1_000) {
    const chunk = sorted.slice(offset, offset + 1_000);
    if (chunk.length === 0) continue;
    await enqueue(
      client,
      chunk.map((id) =>
        buildUpdateStatement("notifications", "id", id, { [field]: value })!,
      ),
    );
  }
}

export async function updateLocalNotification(
  client: LocalFirstClient,
  notificationId: string,
  changes: Partial<Pick<Notification, "readAt" | "dismissedAt">>,
): Promise<void> {
  if (changes.readAt instanceof Date) {
    await enqueue(
      client,
      [
        buildUpdateStatement("notifications", "id", notificationId, {
          readAt: changes.readAt,
        })!,
      ],
    );
  }
  if (changes.dismissedAt instanceof Date) {
    await enqueue(
      client,
      [
        buildUpdateStatement("notifications", "id", notificationId, {
          dismissedAt: changes.dismissedAt,
        })!,
      ],
    );
  }
}

export async function updateLocalNotifications(
  client: LocalFirstClient,
  notifications: Notification[],
  changesFor: (
    notification: Notification,
  ) => Partial<Pick<Notification, "readAt" | "dismissedAt">> | null,
): Promise<void> {
  const read = new Map<string, Date>();
  const dismissed = new Map<string, Date>();
  for (const notification of notifications) {
    const changes = changesFor(notification);
    if (changes?.readAt instanceof Date) read.set(notification.id, changes.readAt);
    if (changes?.dismissedAt instanceof Date) {
      dismissed.set(notification.id, changes.dismissedAt);
    }
  }
  if (read.size > 0) {
    await enqueueNotificationIds(
      client,
      [...read.keys()],
      "readAt",
      [...read.values()][0]!,
    );
  }
  if (dismissed.size > 0) {
    await enqueueNotificationIds(
      client,
      [...dismissed.keys()],
      "dismissedAt",
      [...dismissed.values()][0]!,
    );
  }
}

export async function createLocalLabel(
  client: LocalFirstClient,
  data: { name: string; kind?: LabelKind; color?: string | null },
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
  await enqueue(client, [
    buildUpsertStatement("labels", label),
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
  await enqueue(
    client,
    [
      { sql: "DELETE FROM task_labels WHERE label_name = ?", params: [name] },
      buildDeleteStatement("labels", "name", name),
    ],
  );
}

export async function renameLocalLabel(
  client: LocalFirstClient,
  oldName: string,
  newName: string,
): Promise<void> {
  const existing = getLabel(client, oldName);
  if (!existing) return;
  const now = new Date();
  await enqueue(
    client,
    [
      buildInsertStatement("labels", { ...existing, name: newName, updatedAt: now }),
      {
        sql: "UPDATE task_labels SET label_name = ? WHERE label_name = ?",
        params: [newName, oldName],
      },
      buildDeleteStatement("labels", "name", oldName),
    ],
  );
}

export async function setLocalLabelColor(
  client: LocalFirstClient,
  name: string,
  color: string | null,
): Promise<void> {
  if (!getLabel(client, name)) return;
  await enqueue(
    client,
    [
      buildUpdateStatement("labels", "name", name, {
        color,
        updatedAt: new Date(),
      })!,
    ],
  );
}

export async function attachLocalLabelToTask(
  client: LocalFirstClient,
  taskId: string,
  labelName: string,
): Promise<void> {
  await syncLocalTaskLabels(client, taskId, [
    ...currentTaskLabelNames(getTask(client, taskId), "label"),
    labelName,
  ], "label");
}

export async function detachLocalLabelFromTask(
  client: LocalFirstClient,
  taskId: string,
  labelName: string,
): Promise<void> {
  const task = getTask(client, taskId);
  if (!task) return;
  await syncLocalTaskLabels(
    client,
    taskId,
    currentTaskLabelNames(task, "label").filter((name) => name !== labelName),
    "label",
  );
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
  await syncLocalTaskLabels(
    client,
    input.taskId,
    currentTaskLabelNames(task, kind).filter((name) => name !== labelName),
    kind,
  );
}

function currentTaskLabelNames(
  task: Task | undefined,
  kind: "label" | "context",
): string[] {
  if (!task) return [];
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
  const normalized = [
    ...new Set(
      (kind === "context"
        ? nextNames.map(normalizeContextName).filter((name): name is string => !!name)
        : nextNames
      ).filter(Boolean),
    ),
  ];
  const current = currentTaskLabelNames(task, kind);
  const add = normalized.filter((name) => !current.includes(name));
  const remove = current.filter((name) => !normalized.includes(name));
  if (add.length === 0 && remove.length === 0) return;
  const now = new Date();
  const statements: LocalSqlStatement[] = [];
  for (const name of add) {
    if (!getLabel(client, name)) {
      statements.push(
        buildUpsertStatement("labels", {
          name,
          kind,
          color: null,
          orderNum: null,
          createdAt: now,
          updatedAt: now,
        }),
      );
    }
    statements.push(
      buildUpsertStatement("task_labels", { taskId, labelName: name }),
    );
  }
  for (const name of remove) {
    statements.push({
      sql: "DELETE FROM task_labels WHERE task_id = ? AND label_name = ?",
      params: [taskId, name],
    });
  }
  await enqueue(client, statements);
}
