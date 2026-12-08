import {
  getTaskReminderTriggerAt,
  changeTaskSchedule,
  nextDueFromRecurrence,
  recurringSchedulePatch,
  supersededOrderScopeKeys,
  TaskRecurrenceSchema,
  TaskTriggerSchema,
  TaskTimeSchema,
  TaskTimezoneSchema,
  TERMINAL_TASK_STATUSES,
  type TaskRecurrence,
  type TaskTrigger,
} from "@liaoran/shared";
import { resolveAttachmentWorkspacePath } from "@liaoran/shared/files/task-attachment-preview";
import { WORKSPACE_ROOT } from "@liaoran/shared/files/workspace-display";
import { and, eq, isNotNull, isNull, ne, notInArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { resolveProjectPath, withTrailingSlash } from "../agent/workspace-paths";
import * as schema from "../db/schema/tenant";
import { toIsoOrNull } from "../lib/dates";
import { normalizeWorkspacePath } from "../lib/workspace-upload-path";
import { listLabelsForTasks, taskContextLabelWrites } from "./label";
import { getProjectById } from "./project";
import { resolveProjectDir } from "./project-workspace";
import {
  createSectionWrite,
  INVALID_SECTION_TITLE,
  listProjectSections,
  normalizeSectionTitle,
} from "./section";
import { resolveTaskAssignee } from "./task-assignee";
import { addTaskParticipant } from "./task-participants";
import { findProjectSection } from "./task-section";

import {
  runEntitySyncTransaction,
  runEntityWrite,
  type EntityWriteDb,
  type TenantDb as Db,
} from "../db";

export interface CreateTaskParams {
  trigger?: TaskTrigger | null;
  id?: string;
  title: string;
  status?: string;
  kind?: string;
  description?: string | null;
  priority?: string | null;
  energyLevel?: string | null;
  dueDate?: Date | null;
  time?: string | null;
  timezone?: string | null;
  startDate?: Date | null;
  reviewAt?: Date | null;
  contexts?: string[];
  recurrence?: unknown;
  attachments?: unknown;
  checklist?: unknown;
  projectId?: string | null;
  sectionId?: string | null;
  orderNums?: Record<string, number> | null;
  parentTaskId?: string | null;
  assigneeId?: string | null;
}

type WireTaskRow<R> = Omit<
  R,
  "recurrence" | "attachments" | "orderNums" | "isFocusedToday" | "alarmEnabled" | "trigger"
> & {
  recurrence: TaskRecurrence | null;
  attachments: unknown[] | null;
  orderNums: Record<string, number> | null;
  isFocusedToday: boolean | null;
  alarmEnabled: boolean | null;
  trigger: TaskTrigger | null;
};

function parseJsonColumn<T>(
  schema: { parse: (value: unknown) => T },
  raw: unknown,
): T | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  try {
    return schema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

function parseRecurrenceForWire(raw: unknown): TaskRecurrence | null {
  return parseJsonColumn(TaskRecurrenceSchema, raw);
}

function parseTriggerForWire(raw: unknown): TaskTrigger | null {
  return parseJsonColumn(TaskTriggerSchema, raw);
}

function parseAttachmentsForWire(raw: unknown): unknown[] | null {
  if (raw == null) return null;
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== "string" || raw.length === 0) return null;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function parseOrderNumsForWire(raw: unknown): Record<string, number> | null {
  if (raw == null) return null;
  let parsed = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    return null;
  const entries = Object.entries(parsed).filter(
    (entry): entry is [string, number] =>
      typeof entry[1] === "number" && Number.isFinite(entry[1]),
  );
  return entries.length > 0 ? Object.fromEntries(entries) : null;
}

async function mergeStoredOrderNums(
  db: Db,
  id: string,
  patch: Record<string, number> | null,
): Promise<string | null> {
  if (patch === null) return null;
  const [current] = await db
    .select({ orderNums: schema.tasks.orderNums })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, id))
    .limit(1);
  const stored = parseOrderNumsForWire(current?.orderNums) ?? {};
  const merged: Record<string, number> = { ...stored, ...patch };

  for (const key of supersededOrderScopeKeys(
    Object.keys(stored),
    Object.keys(patch),
  )) {
    delete merged[key];
  }
  return toJsonString(merged);
}

function toWireTask<
  R extends {
    recurrence?: unknown;
    attachments?: unknown;
    orderNums?: unknown;
  },
>(row: R): WireTaskRow<R> {
  return {
    ...row,
    recurrence: parseRecurrenceForWire(row.recurrence),
    trigger: parseTriggerForWire((row as { trigger?: unknown }).trigger),
    attachments: parseAttachmentsForWire(row.attachments),
    orderNums: parseOrderNumsForWire(row.orderNums),

    isFocusedToday:
      (row as { isFocusedToday?: unknown }).isFocusedToday == null
        ? null
        : Boolean((row as { isFocusedToday?: unknown }).isFocusedToday),
    alarmEnabled: Boolean((row as { alarmEnabled?: unknown }).alarmEnabled),
  } as WireTaskRow<R>;
}

function toJsonString(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return JSON.stringify(value);
}

function normalizeContextsForStorage(
  contexts: string[] | string | null | undefined,
): string[] | null | undefined {
  if (contexts === undefined || contexts === null) return contexts;

  let asArray: string[];
  if (typeof contexts === "string") {
    try {
      const parsed = JSON.parse(contexts);
      asArray = Array.isArray(parsed) ? (parsed as string[]) : [contexts];
    } catch {
      asArray = [contexts];
    }
  } else {
    asArray = contexts;
  }
  return Array.from(
    new Set(
      asArray
        .map((context) => String(context).trim().replace(/^@+/, ""))
        .filter(Boolean)
        .map((context) => `@${context}`),
    ),
  );
}

export function isUniqueConstraintError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const code = (current as { code?: unknown }).code;
    const message = (current as { message?: unknown }).message;
    // DO RPC may preserve only the message, while direct pg errors carry SQLSTATE.
    if (
      code === "23505" ||
      (typeof message === "string" &&
        /duplicate key value violates unique constraint/i.test(message))
    ) {
      return true;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

export interface CreateTaskOptions {
  actor?: "human" | "agent";
  actorUserId?: string;

  agentTaskId?: string;
}

export async function createTask(
  db: Db,
  params: CreateTaskParams,
  options: CreateTaskOptions = {},
) {
  const id = params.id ?? crypto.randomUUID();
  const status = params.status ?? "inbox";
  const contexts = normalizeContextsForStorage(params.contexts);
  const recurrence = status === "someday" ? null : params.recurrence;
  const creatorId = options.actorUserId === db.userId ? undefined : options.actorUserId;
  const defaultAssignee = params.assigneeId === undefined && options.actorUserId
    ? await db.sqlTransaction((sql) => resolveTaskAssignee(sql, db.userId, undefined, options.actorUserId))
    : null;
  const assigneeId = defaultAssignee ? defaultAssignee.assigneeId : params.assigneeId ?? null;
  const reviewStamp =
    options.actor === "agent" && options.agentTaskId
      ? agentReviewStamp(options.agentTaskId)
      : {};
  const sectionId = params.sectionId
    ? await requireProjectSection(db, params.projectId, params.sectionId)
    : null;
  try {
    const taskWrite = {
      entity: "tasks",
      afterWrite: defaultAssignee && !creatorId ? undefined : () => db.sqlTransaction(async (sql) => {
        if (!defaultAssignee) {
          const assignee = await resolveTaskAssignee(sql, db.userId, assigneeId);
          if (assignee.human)
            await sql.exec(`UPDATE tasks SET trigger_spec = NULL WHERE id = $1`, id);
        }
        if (creatorId) await addTaskParticipant(sql, id, creatorId);
      }),
      statement: (tx: EntityWriteDb) =>
        tx
          .insert(schema.tasks)
          .values({
            id,
            title: params.title,
            status,
            ...reviewStamp,
            kind: params.kind ?? "user",
            description: params.description ?? null,
            priority: params.priority ?? null,
            energyLevel: params.energyLevel ?? null,
            dueDate: toIsoOrNull(params.dueDate),
            time:
              params.time == null ? null : TaskTimeSchema.parse(params.time),
            timezone:
              params.timezone == null
                ? null
                : TaskTimezoneSchema.parse(params.timezone),
            startDate: toIsoOrNull(params.startDate),
            reviewAt: null,
            recurrence: toJsonString(recurrence),
            trigger: defaultAssignee?.human
              ? null
              : toJsonString(
                  params.trigger && TaskTriggerSchema.parse(params.trigger),
                ),
            attachments: toJsonString(params.attachments),
            checklist: toJsonString(params.checklist),
            projectId: params.projectId ?? null,
            sectionId,
            orderNums: toJsonString(params.orderNums),
            parentTaskId: params.parentTaskId ?? null,
            assigneeId,
          })
          .returning({ id: schema.tasks.id }),
    } as const;
    await runEntitySyncTransaction(db, [
      taskWrite,
      ...taskContextLabelWrites(id, contexts),
    ] as const);
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      const existing = await getTask(db, id);
      if (existing) return existing;
      throw new Error("UNIQUE constraint failed: tasks.id", {
        cause: err,
      });
    }
    throw err;
  }

  const created = await getTask(db, id);
  if (!created) throw new Error(`Task ${id} disappeared after insert`);
  return created;
}

export function agentReviewStamp(
  agentTaskId: string,
  touchedAt: string = new Date().toISOString(),
): { agentLastRunId: string; agentLastTouchedAt: string } {
  return { agentLastRunId: agentTaskId, agentLastTouchedAt: touchedAt };
}

export async function stampTaskForAgentReview(
  db: Db,
  taskId: string,
  agentTaskId: string,
  touchedAt: string = new Date().toISOString(),
): Promise<{
  agentLastRunId: string;
  agentLastTouchedAt: string;
  updatedAt: string;
}> {
  const stamp = {
    ...agentReviewStamp(agentTaskId, touchedAt),
    updatedAt: touchedAt,
  };
  await runEntityWrite(db, {
    entity: "tasks",
    statement: (tx) =>
      tx
        .update(schema.tasks)
        .set(stamp)
        .where(eq(schema.tasks.id, taskId))
        .returning({ id: schema.tasks.id }),
  });
  return stamp;
}

export async function getTask(db: Db, id: string) {
  const [row] = await db
    .select()
    .from(schema.tasks)
    .where(and(eq(schema.tasks.id, id), isNull(schema.tasks.deletedAt)));
  if (!row) return null;
  const labelsByTaskId = await listLabelsForTasks(db, [id]);
  return { ...toWireTask(row), labels: labelsByTaskId.get(id) ?? [] };
}

function taskAttachmentWrite(
  id: string,
  attachments: unknown[],
  updatedAt: string,
  agentTaskId?: string,
) {
  return {
    entity: "tasks",
    statement: (tx: EntityWriteDb) =>
      tx
        .update(schema.tasks)
        .set({
          attachments: toJsonString(attachments),
          updatedAt,
          ...(agentTaskId && agentReviewStamp(agentTaskId, updatedAt)),
        })
        .where(and(eq(schema.tasks.id, id), isNull(schema.tasks.deletedAt)))
        .returning({ id: schema.tasks.id }),
  } as const;
}

export async function updateTaskAttachments(
  db: Db,
  id: string,
  edit: (attachments: unknown[]) => unknown[] | null | Promise<unknown[] | null>,
  agentTaskId?: string,
) {
  const [rows] = await runEntitySyncTransaction(db, async () => {
    const [task] = await db
      .select({ attachments: schema.tasks.attachments })
      .from(schema.tasks)
      .where(and(eq(schema.tasks.id, id), isNull(schema.tasks.deletedAt)));
    if (!task) return [];
    const next = await edit(parseAttachmentsForWire(task.attachments) ?? []);
    return next
      ? [taskAttachmentWrite(id, next, new Date().toISOString(), agentTaskId)]
      : [];
  });
  return rows?.length ? getTask(db, id) : null;
}

async function storedAttachmentWorkspacePath(
  value: unknown,
  getProjectDir: (projectId: string) => Promise<string>,
) {
  if (!value || typeof value !== "object") return null;
  const { kind, uri, path, projectId } = value as Record<string, unknown>;
  if (kind !== "file") return null;

  const uriPath = resolveAttachmentWorkspacePath({
    uri: typeof uri === "string" ? uri : undefined,
  });
  if (uriPath && !uriPath.includes("\0")) return normalizeWorkspacePath(uriPath);
  if (typeof path !== "string" || !path.startsWith("/") || path.includes("\0"))
    return null;

  const normalized = normalizeWorkspacePath(path);
  if (typeof projectId !== "string" || path.startsWith(`${WORKSPACE_ROOT}/`))
    return normalized;

  const projectDir = await getProjectDir(projectId);
  return normalized.startsWith(withTrailingSlash(projectDir))
    ? normalized
    : normalizeWorkspacePath(resolveProjectPath(projectDir, path));
}

export async function removeAttachmentsForWorkspacePath(
  db: Db,
  path: string,
  recursive: boolean,
): Promise<void> {
  const prefix = recursive ? withTrailingSlash(path) : undefined;
  const plan = async () => {
    const tasks = await db
      .select({ id: schema.tasks.id, attachments: schema.tasks.attachments })
      .from(schema.tasks)
      .where(
        and(
          isNull(schema.tasks.deletedAt),
          isNotNull(schema.tasks.attachments),
          ne(schema.tasks.attachments, "[]"),
        ),
      );
    const projectDirs = new Map<string, Promise<string>>();
    function getProjectDir(projectId: string) {
      let dir = projectDirs.get(projectId);
      if (!dir) {
        dir = resolveProjectDir(db, projectId);
        projectDirs.set(projectId, dir);
      }
      return dir;
    }

    const writes = [];
    const now = new Date().toISOString();
    for (const task of tasks) {
      const attachments = parseAttachmentsForWire(task.attachments);
      if (!attachments?.length) continue;
      const paths = await Promise.all(
        attachments.map((attachment) =>
          storedAttachmentWorkspacePath(attachment, getProjectDir),
        ),
      );
      const kept = attachments.filter((_, index) => {
        const attachmentPath = paths[index];
        return (
          attachmentPath !== path &&
          !(prefix && attachmentPath?.startsWith(prefix))
        );
      });
      if (kept.length < attachments.length)
        writes.push(taskAttachmentWrite(task.id, kept, now));
    }
    return writes;
  };
  if ((await plan()).length > 0) await runEntitySyncTransaction(db, plan);
}

export interface ListTasksParams {
  status?: string;
  projectId?: string;
  sectionId?: string | null;
  assigneeId?: string;
  includeDeleted?: boolean;

  includeArchived?: boolean;

  kind?: "user" | "all";
}

export async function listTasks(db: Db, params: ListTasksParams = {}) {
  const conditions = [];
  if (!params.includeDeleted) conditions.push(isNull(schema.tasks.deletedAt));
  if (!params.includeArchived) conditions.push(isNull(schema.tasks.archivedAt));
  const kind = params.kind ?? "user";
  if (kind === "user") conditions.push(eq(schema.tasks.kind, "user"));

  if (params.status) conditions.push(eq(schema.tasks.status, params.status));
  if (params.projectId)
    conditions.push(eq(schema.tasks.projectId, params.projectId));
  if (params.sectionId !== undefined)
    conditions.push(
      params.sectionId === null
        ? isNull(schema.tasks.sectionId)
        : eq(schema.tasks.sectionId, params.sectionId),
    );
  if (params.assigneeId)
    conditions.push(eq(schema.tasks.assigneeId, params.assigneeId));
  const where = conditions.length > 1 ? and(...conditions) : conditions[0];

  const rows = await db
    .select()
    .from(schema.tasks)
    .where(where)
    .orderBy(schema.tasks.createdAt);

  const labelsByTaskId = await listLabelsForTasks(
    db,
    rows.map((r: typeof schema.tasks.$inferSelect) => r.id),
  );
  return rows.map((row: typeof schema.tasks.$inferSelect) => ({
    ...toWireTask(row),
    labels: labelsByTaskId.get(row.id) ?? [],
  }));
}

export async function listOpenTaskSnapshotRows(db: Db) {
  return db
    .select({
      id: schema.tasks.id,
      title: schema.tasks.title,
      status: schema.tasks.status,
      dueDate: schema.tasks.dueDate,
      time: schema.tasks.time,
      timezone: schema.tasks.timezone,
      isFocusedToday: schema.tasks.isFocusedToday,
    })
    .from(schema.tasks)
    .where(
      and(
        isNull(schema.tasks.deletedAt),
        isNull(schema.tasks.archivedAt),
        eq(schema.tasks.kind, "user"),
        notInArray(schema.tasks.status, TERMINAL_TASK_STATUSES),
      ),
    );
}

export interface UpdateTaskParams {
  trigger?: TaskTrigger | null;
  title?: string;
  status?: string;
  description?: string | null;
  priority?: string | null;
  energyLevel?: string | null;
  isFocusedToday?: boolean | null;
  dueDate?: Date | null;
  time?: string | null;
  timezone?: string | null;
  startDate?: Date | null;
  reviewAt?: Date | null;
  completedAt?: Date | null;
  contexts?: string[] | null;
  recurrence?: unknown;
  attachments?: unknown;
  checklist?: Array<{ id: string; title: string; isCompleted: boolean }> | null;
  projectId?: string | null;
  sectionId?: string | null;
  sectionTitle?: string;
  parentTaskId?: string | null;
  assigneeId?: string | null;
  blockerReason?: string | null;
  blockedBy?: string[] | null;
  blocks?: string[] | null;
  orderNums?: Record<string, number> | null;
  archivedAt?: Date | null;
}

export interface UpdateTaskOptions {
  actor?: "human" | "agent";

  agentTaskId?: string;
  expectedAssigneeId?: string;
}

const TASK_SECTION_ERRORS = {
  invalid_section: "Choose a section by ID or by title, not both.",
  section_project_required:
    "A task needs an existing project before it can have a section.",
  section_not_found: "That section is not an active section of the task's project.",
  invalid_section_title: INVALID_SECTION_TITLE,
  ambiguous_section: "More than one active section has that title.",
} as const;

export class TaskSectionError extends HTTPException {
  constructor(readonly code: keyof typeof TASK_SECTION_ERRORS) {
    super(422, { message: TASK_SECTION_ERRORS[code] });
  }
}

async function requireProjectSection(
  db: Db,
  projectId: string | null | undefined,
  sectionId: string,
) {
  if (!projectId) throw new TaskSectionError("section_project_required");
  const section = await db.sqlTransaction((tx) =>
    findProjectSection(tx, projectId, sectionId),
  );
  if (!section || section.archived)
    throw new TaskSectionError("section_not_found");
  return section.id;
}

async function planSectionByTitle(
  db: Db,
  projectId: string | null,
  sectionTitle: string,
) {
  if (!projectId) throw new TaskSectionError("section_project_required");
  const title = normalizeSectionTitle(sectionTitle);
  if (title === null) throw new TaskSectionError("invalid_section_title");
  const name = title.toLowerCase();
  const [match, duplicate] = (await listProjectSections(db, projectId)).filter(
    (section) => section.title.trim().toLowerCase() === name,
  );
  if (duplicate) throw new TaskSectionError("ambiguous_section");
  if (match) return { sectionId: match.id, writes: [] };
  if (!(await getProjectById(db, projectId)))
    throw new TaskSectionError("section_project_required");

  const id = crypto.randomUUID();
  return {
    sectionId: id,
    writes: [createSectionWrite({ id, projectId, title })],
  };
}

export async function updateTask(
  db: Db,
  id: string,
  params: UpdateTaskParams,
  options: UpdateTaskOptions = {},
) {
  const actor = options.actor ?? "human";
  if (
    params.dueDate === undefined &&
    (params.time !== undefined || params.timezone !== undefined)
  ) {
    if (params.time != null) TaskTimeSchema.parse(params.time);
    if (params.timezone != null) TaskTimezoneSchema.parse(params.timezone);
    const current = await getTask(db, id);
    if (!current) return null;
    params = { ...params, ...changeTaskSchedule(current, params, "UTC") };
  }

  if (params.contexts !== undefined) {
    const [existing] = await db
      .select({ id: schema.tasks.id })
      .from(schema.tasks)
      .where(and(eq(schema.tasks.id, id), isNull(schema.tasks.deletedAt)))
      .limit(1);
    if (!existing) return null;
  }

  const updates: Record<string, unknown> = {
    updatedAt: new Date().toISOString(),
  };
  if (params.title !== undefined) updates.title = params.title;
  if (params.description !== undefined)
    updates.description = params.description;
  if (params.priority !== undefined) updates.priority = params.priority;
  if (params.energyLevel !== undefined)
    updates.energyLevel = params.energyLevel;
  if (params.isFocusedToday !== undefined)
    updates.isFocusedToday = params.isFocusedToday ? 1 : 0;
  if (params.dueDate !== undefined)
    updates.dueDate = toIsoOrNull(params.dueDate);
  if (params.startDate !== undefined)
    updates.startDate = toIsoOrNull(params.startDate);
  if (params.recurrence !== undefined)
    updates.recurrence = toJsonString(params.recurrence);
  if (params.trigger !== undefined)
    updates.trigger = toJsonString(
      params.trigger && TaskTriggerSchema.parse(params.trigger),
    );
  if (params.time !== undefined)
    updates.time =
      params.time === null ? null : TaskTimeSchema.parse(params.time);
  if (params.timezone !== undefined)
    updates.timezone =
      params.timezone === null
        ? null
        : TaskTimezoneSchema.parse(params.timezone);
  if (params.dueDate === null) {
    updates.recurrence = null;
    updates.time = null;
  }
  if (params.dueDate === null || params.time === null) updates.alarmEnabled = 0;
  if (params.attachments !== undefined)
    updates.attachments = toJsonString(params.attachments);
  if (params.checklist !== undefined)
    updates.checklist = toJsonString(params.checklist);
  if (params.projectId !== undefined) updates.projectId = params.projectId;

  if (params.status === "someday") {
    updates.recurrence = null;
  }

  if (params.parentTaskId !== undefined)
    updates.parentTaskId = params.parentTaskId;
  if (params.assigneeId !== undefined) updates.assigneeId = params.assigneeId;
  if (params.blockerReason !== undefined)
    updates.blockerReason = params.blockerReason;
  if (params.blockedBy !== undefined)
    updates.blockedBy = toJsonString(params.blockedBy);
  if (params.blocks !== undefined) updates.blocks = toJsonString(params.blocks);
  if (params.orderNums !== undefined)
    updates.orderNums = await mergeStoredOrderNums(db, id, params.orderNums);
  if (params.status !== undefined) {
    updates.status = params.status;
    if (params.status === "done" && params.completedAt === undefined) {
      updates.completedAt = new Date().toISOString();
    }

    if (params.archivedAt === undefined) {
      if (params.status === "archived") {
        updates.archivedAt = new Date().toISOString();
      } else {
        updates.archivedAt = null;
      }
    }
  }

  if (
    params.status === "done" &&
    params.dueDate === undefined &&
    params.recurrence === undefined
  ) {
    const [current] = await db
      .select({
        recurrence: schema.tasks.recurrence,
        dueDate: schema.tasks.dueDate,
        time: schema.tasks.time,
        timezone: schema.tasks.timezone,
      })
      .from(schema.tasks)
      .where(eq(schema.tasks.id, id))
      .limit(1);
    if (current?.recurrence) {
      try {
        const parsed = TaskRecurrenceSchema.parse(
          JSON.parse(current.recurrence),
        );
        const previousDue = current.dueDate ? new Date(current.dueDate) : null;
        if (
          actor === "agent" &&
          previousDue &&
          getTaskReminderTriggerAt(previousDue, current).getTime() > Date.now()
        ) {
          updates.status = "next";
          updates.completedAt = null;
          updates.archivedAt = null;
        } else {
          const nextDue = nextDueFromRecurrence(
            parsed,
            previousDue,
            new Date(),
            current,
          );
          if (nextDue) {
            updates.status = "next";
            Object.assign(
              updates,
              recurringSchedulePatch(
                { ...current, recurrence: parsed },
                nextDue,
              ),
            );
            updates.dueDate = nextDue.toISOString();
            updates.completedAt = null;
            updates.archivedAt = null;
          }
        }
      } catch {}
    }
  }
  if (params.completedAt !== undefined)
    updates.completedAt = toIsoOrNull(params.completedAt);
  if (params.archivedAt !== undefined)
    updates.archivedAt = toIsoOrNull(params.archivedAt);

  if (actor === "agent" && options.agentTaskId) {
    Object.assign(
      updates,
      agentReviewStamp(options.agentTaskId, updates.updatedAt as string),
    );
  }

  const { sectionId, sectionTitle } = params;
  if (sectionId !== undefined && sectionTitle !== undefined)
    throw new TaskSectionError("invalid_section");
  const resolvesSection = sectionId != null || sectionTitle !== undefined;
  if (sectionId === null) updates.sectionId = null;
  else if (!resolvesSection && params.projectId !== undefined)
    updates.sectionId = sql`CASE WHEN ${schema.tasks.projectId} = ${params.projectId} THEN ${schema.tasks.sectionId} END`;

  const taskWhere = and(
    eq(schema.tasks.id, id),
    isNull(schema.tasks.deletedAt),
    options.expectedAssigneeId === undefined
      ? undefined
      : eq(schema.tasks.assigneeId, options.expectedAssigneeId),
  );
  const taskWrite = (values: typeof updates) => ({
    entity: "tasks",
    afterWrite: async (rows: Record<string, unknown>[]) => {
      if (!rows.length || params.assigneeId === undefined) return;
      await db.sqlTransaction(async (sql) => {
        const assignee = await resolveTaskAssignee(sql, db.userId, params.assigneeId);
        if (assignee.human)
          await sql.exec(`UPDATE tasks SET trigger_spec = NULL WHERE id = $1`, id);
      });
    },
    statement: (tx: EntityWriteDb) =>
      tx
        .update(schema.tasks)
        .set(values)
        .where(taskWhere)
        .returning(),
  }) as const;
  const labelWrites =
    params.contexts === undefined
      ? []
      : taskContextLabelWrites(id, normalizeContextsForStorage(params.contexts));
  const [rows] = await runEntitySyncTransaction(
    db,
    resolvesSection
      ? async () => {
          const [current] = await db
            .select({ projectId: schema.tasks.projectId })
            .from(schema.tasks)
            .where(taskWhere)
            .limit(1);
          if (!current) return [taskWrite(updates)] as const;

          const projectId =
            params.projectId === undefined
              ? current.projectId
              : params.projectId;
          const section =
            sectionTitle === undefined
              ? {
                  sectionId: await requireProjectSection(db, projectId, sectionId!),
                  writes: [],
                }
              : await planSectionByTitle(db, projectId, sectionTitle);
          return [
            taskWrite({ ...updates, sectionId: section.sectionId }),
            ...labelWrites,
            ...section.writes,
          ] as const;
        }
      : ([taskWrite(updates), ...labelWrites] as const),
  );
  const [row] = rows;
  return row ? getTask(db, id) : null;
}

export async function deleteTask(db: Db, id: string) {
  const now = new Date().toISOString();
  const [existing] = await db
    .select()
    .from(schema.tasks)
    .where(and(eq(schema.tasks.id, id), isNull(schema.tasks.deletedAt)))
    .limit(1);
  if (!existing) return null;

  if (existing.status !== "archived") {
    const [row] = await runEntityWrite(db, {
      entity: "tasks",
      statement: (tx) =>
        tx
          .update(schema.tasks)
          .set({
            status: "archived",
            archivedAt: now,
            updatedAt: now,
          })
          .where(eq(schema.tasks.id, id))
          .returning(),
    });
    return row ? { action: "archived" as const, task: toWireTask(row) } : null;
  }

  const [row] = await runEntityWrite(db, {
    entity: "tasks",
    statement: (tx) =>
      tx
        .update(schema.tasks)
        .set({ deletedAt: now, updatedAt: now })
        .where(eq(schema.tasks.id, id))
        .returning(),
  });
  return row ? { action: "deleted" as const, task: toWireTask(row) } : null;
}
