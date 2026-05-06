/**
 * Task service — DB operations for tasks in the per-user D1.
 *
 * Cloud rebuild port of apps/server/src/services/task.ts. Stage 1
 * scope: CRUD only. Out of scope (port when their feature lands):
 *   - listLabelsForTasks join (label service is Stage 2)
 *   - queryTasks with facets (faceted search not yet wired in apps/web)
 *   - quickCapture NL parsing (no LLM in this service yet)
 *   - syncContextLabels (depends on label service)
 *   - actor metadata on updates (audit trail not yet ported)
 */

import { and, eq, isNull } from "drizzle-orm";
import * as schema from "../db/user/schema";

// biome-ignore lint/suspicious/noExplicitAny: see services/project.ts
type Db = any;

const sqliteNow = () =>
  new Date().toISOString().slice(0, 19).replace("T", " ");

const toIso = (d: Date | null | undefined): string | null =>
  d == null ? null : d.toISOString();

const toJsonString = (v: unknown): string | null =>
  v == null ? null : JSON.stringify(v);

const toIntFlag = (v: boolean | null | undefined): number | null => {
  if (v === undefined || v === null) return null;
  return v ? 1 : 0;
};

function normalizeContextsForStorage(
  contexts: string[] | null | undefined,
): string[] | null | undefined {
  if (contexts === undefined || contexts === null) return contexts;
  return Array.from(
    new Set(
      contexts
        .map((c) => c.trim().replace(/^@+/, ""))
        .filter(Boolean)
        .map((c) => `@${c}`),
    ),
  );
}

export interface CreateTaskParams {
  title: string;
  status?: string;
  kind?: string;
  description?: string | null;
  priority?: string | null;
  energyLevel?: string | null;
  dueDate?: Date | null;
  startDate?: Date | null;
  reviewAt?: Date | null;
  contexts?: string[];
  recurrence?: unknown;
  attachments?: unknown;
  checklist?: unknown;
  projectId?: string | null;
  sectionId?: string | null;
  parentTaskId?: string | null;
  assigneeId?: string | null;
}

export async function createTask(db: Db, params: CreateTaskParams) {
  const contexts = normalizeContextsForStorage(params.contexts);
  const [row] = await db
    .insert(schema.tasks)
    .values({
      title: params.title,
      status: params.status ?? "inbox",
      kind: params.kind ?? "user",
      description: params.description ?? null,
      priority: params.priority ?? null,
      energyLevel: params.energyLevel ?? null,
      dueDate: toIso(params.dueDate),
      startDate: toIso(params.startDate),
      reviewAt: toIso(params.reviewAt),
      contexts: toJsonString(contexts ?? null),
      recurrence: toJsonString(params.recurrence),
      attachments: toJsonString(params.attachments),
      checklist: toJsonString(params.checklist),
      projectId: params.projectId ?? null,
      sectionId: params.sectionId ?? null,
      parentTaskId: params.parentTaskId ?? null,
      assigneeId: params.assigneeId ?? null,
    })
    .returning();
  return row;
}

export async function getTask(db: Db, id: string) {
  const [row] = await db
    .select()
    .from(schema.tasks)
    .where(and(eq(schema.tasks.id, id), isNull(schema.tasks.deletedAt)))
    .limit(1);
  if (!row) return null;
  // labels: [] for now — Stage 2 wires in the label service.
  return { ...row, labels: [] };
}

export interface ListTasksParams {
  status?: string;
  projectId?: string;
  assigneeId?: string;
  includeDeleted?: boolean;
  includeArchived?: boolean;
  kind?: "user" | "all";
}

export async function listTasks(db: Db, params: ListTasksParams = {}) {
  let rows = await db.select().from(schema.tasks);
  if (!params.includeDeleted) {
    rows = rows.filter((r: typeof schema.tasks.$inferSelect) => r.deletedAt == null);
  }
  if (!params.includeArchived) {
    rows = rows.filter((r: typeof schema.tasks.$inferSelect) => r.archivedAt == null);
  }
  const kind = params.kind ?? "user";
  if (kind === "user") {
    rows = rows.filter((r: typeof schema.tasks.$inferSelect) => r.kind === "user");
  }
  if (params.status) {
    rows = rows.filter(
      (r: typeof schema.tasks.$inferSelect) => r.status === params.status,
    );
  }
  if (params.projectId) {
    rows = rows.filter(
      (r: typeof schema.tasks.$inferSelect) => r.projectId === params.projectId,
    );
  }
  if (params.assigneeId) {
    rows = rows.filter(
      (r: typeof schema.tasks.$inferSelect) =>
        r.assigneeId === params.assigneeId,
    );
  }
  rows.sort(
    (a: typeof schema.tasks.$inferSelect, b: typeof schema.tasks.$inferSelect) => {
      const ao = a.orderNum ?? Number.MAX_SAFE_INTEGER;
      const bo = b.orderNum ?? Number.MAX_SAFE_INTEGER;
      if (ao !== bo) return ao - bo;
      return (a.createdAt ?? "").localeCompare(b.createdAt ?? "");
    },
  );
  return rows.map((r: typeof schema.tasks.$inferSelect) => ({
    ...r,
    labels: [],
  }));
}

export interface UpdateTaskParams {
  title?: string;
  status?: string;
  description?: string | null;
  priority?: string | null;
  energyLevel?: string | null;
  isFocusedToday?: boolean | null;
  dueDate?: Date | null;
  startDate?: Date | null;
  reviewAt?: Date | null;
  completedAt?: Date | null;
  contexts?: string[] | null;
  recurrence?: unknown;
  attachments?: unknown;
  checklist?: unknown;
  projectId?: string | null;
  sectionId?: string | null;
  parentTaskId?: string | null;
  assigneeId?: string | null;
  blockerReason?: string | null;
  blockedBy?: string[] | null;
  blocks?: string[] | null;
  orderNum?: number | null;
}

export async function updateTask(
  db: Db,
  id: string,
  params: UpdateTaskParams,
) {
  const updates: Record<string, unknown> = { updatedAt: sqliteNow() };
  if (params.title !== undefined) updates.title = params.title;
  if (params.status !== undefined) updates.status = params.status;
  if (params.description !== undefined) updates.description = params.description;
  if (params.priority !== undefined) updates.priority = params.priority;
  if (params.energyLevel !== undefined)
    updates.energyLevel = params.energyLevel;
  if (params.isFocusedToday !== undefined)
    updates.isFocusedToday = toIntFlag(params.isFocusedToday);
  if (params.dueDate !== undefined) updates.dueDate = toIso(params.dueDate);
  if (params.startDate !== undefined)
    updates.startDate = toIso(params.startDate);
  if (params.reviewAt !== undefined) updates.reviewAt = toIso(params.reviewAt);
  if (params.completedAt !== undefined)
    updates.completedAt = toIso(params.completedAt);
  if (params.contexts !== undefined)
    updates.contexts = toJsonString(normalizeContextsForStorage(params.contexts) ?? null);
  if (params.recurrence !== undefined)
    updates.recurrence = toJsonString(params.recurrence);
  if (params.attachments !== undefined)
    updates.attachments = toJsonString(params.attachments);
  if (params.checklist !== undefined)
    updates.checklist = toJsonString(params.checklist);
  if (params.projectId !== undefined) updates.projectId = params.projectId;
  if (params.sectionId !== undefined) updates.sectionId = params.sectionId;
  if (params.parentTaskId !== undefined)
    updates.parentTaskId = params.parentTaskId;
  if (params.assigneeId !== undefined) updates.assigneeId = params.assigneeId;
  if (params.blockerReason !== undefined)
    updates.blockerReason = params.blockerReason;
  if (params.blockedBy !== undefined)
    updates.blockedBy = toJsonString(params.blockedBy);
  if (params.blocks !== undefined) updates.blocks = toJsonString(params.blocks);
  if (params.orderNum !== undefined) updates.orderNum = params.orderNum;
  const [row] = await db
    .update(schema.tasks)
    .set(updates)
    .where(eq(schema.tasks.id, id))
    .returning();
  return row ?? null;
}

/**
 * Quick capture from a single raw text line. apps/server runs NL
 * parsing here (extracts due-dates, @contexts, !priorities, project
 * tags); the cloud rebuild keeps it minimal — title = raw, everything
 * else default. Add NL parsing back when actually needed.
 */
export async function quickCapture(
  db: Db,
  params: { raw: string },
) {
  const title = params.raw.trim().slice(0, 500) || "(untitled)";
  return createTask(db, { title });
}

/**
 * Faceted search stub. apps/server computes status/priority/project/
 * label/context counts in-process; cloud rebuild returns empty facets
 * and just runs the same filters as listTasks. Wire real faceting when
 * apps/web's faceted UI actually needs it.
 */
export async function queryTasks(
  db: Db,
  input: {
    status?: string;
    projectId?: string;
    assigneeId?: string;
    includeArchived?: boolean;
    kind?: "user" | "all";
    limit?: number;
    offset?: number;
  },
) {
  const tasks = await listTasks(db, {
    status: input.status,
    projectId: input.projectId,
    assigneeId: input.assigneeId,
    includeArchived: input.includeArchived,
    kind: input.kind,
  });
  const offset = input.offset ?? 0;
  const limit = input.limit ?? tasks.length;
  return {
    tasks: tasks.slice(offset, offset + limit),
    total: tasks.length,
    limit,
    offset,
    facets: {
      statuses: [],
      priorities: [],
      projects: [],
      labels: [],
      contexts: [],
      builtIn: [],
    },
  };
}

/**
 * Two-step delete (mirrors apps/server): first call archives,
 * second call soft-deletes via deletedAt.
 */
export async function deleteTask(
  db: Db,
  id: string,
): Promise<{ action: "archived" | "deleted" } | null> {
  const [current] = await db
    .select({
      archivedAt: schema.tasks.archivedAt,
      deletedAt: schema.tasks.deletedAt,
    })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, id))
    .limit(1);
  if (!current || current.deletedAt) return null;
  const now = sqliteNow();
  if (!current.archivedAt) {
    await db
      .update(schema.tasks)
      .set({ archivedAt: now, updatedAt: now })
      .where(eq(schema.tasks.id, id));
    return { action: "archived" };
  }
  await db
    .update(schema.tasks)
    .set({ deletedAt: now, updatedAt: now })
    .where(eq(schema.tasks.id, id));
  return { action: "deleted" };
}
