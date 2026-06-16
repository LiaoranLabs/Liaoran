/**
 * Task service — DB operations for tasks in the per-user D1.
 *
 * Cloud rebuild port of apps/server/src/services/task.ts. Adapted for
 * drizzle-d1 (async) + per-user D1 (no users table). Pure DB; the
 * route layer takes care of broadcasts.
 */

import { and, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import {
  isAwaitingReviewTask,
  nextDueFromRecurrence,
  TaskRecurrenceSchema,
  type BuiltInTaskFilterKey,
  type TaskQueryInput,
  type TaskQuerySort,
  type TaskRecurrence,
} from "@liaoran/shared";
import * as schema from "../db/user/schema";
import { toIsoOrNull } from "../lib/dates";

import type { UserDb as Db } from "../lib/user-db";

export interface CreateTaskParams {
  id?: string;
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
  orderNums?: Record<string, number> | null;
  parentTaskId?: string | null;
  assigneeId?: string | null;
}

// JSON-string columns are stored opaquely in SQLite but the wire schema
// (TaskSchema) declares them as parsed shapes. Without this server-side
// parse the client gets `recurrence: '{"rule":"daily",…}'` (a string)
// and `task.recurrence?.rule` reads back as undefined — the UI picker
// shows None, calendar projection no-ops. Apply on every read site.
type WireTaskRow<R> = Omit<
  R,
  "recurrence" | "attachments" | "contexts" | "orderNums"
> & {
  recurrence: TaskRecurrence | null;
  attachments: unknown[] | null;
  contexts: string[] | null;
  orderNums: Record<string, number> | null;
};
function parseRecurrenceForWire(
  raw: unknown,
): TaskRecurrence | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  try {
    const parsed = JSON.parse(raw);
    return TaskRecurrenceSchema.parse(parsed);
  } catch {
    return null;
  }
}
// Attachments parse mirrors recurrence — DB stores JSON.stringify(array),
// wire schema declares an array. Without this, clients receive a string
// and `Array.isArray(task.attachments)` returns false. Lenient: bad
// payloads round-trip as null instead of throwing the whole read.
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
// Contexts ride the same TEXT(JSON) pattern as recurrence/attachments.
// Without this parse the wire payload is a raw string and the client's
// TaskSchema (z.array(z.string())) rejects the whole list.
function parseContextsForWire(raw: unknown): string[] | null {
  if (raw == null) return null;
  if (Array.isArray(raw))
    return raw.filter((v): v is string => typeof v === "string");
  if (typeof raw !== "string" || raw.length === 0) return null;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string")
      : null;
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
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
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
  return toJsonString({
    ...(parseOrderNumsForWire(current?.orderNums) ?? {}),
    ...patch,
  });
}

function toWireTask<
  R extends {
    recurrence?: unknown;
    attachments?: unknown;
    contexts?: unknown;
    orderNums?: unknown;
  },
>(row: R): WireTaskRow<R> {
  return {
    ...row,
    recurrence: parseRecurrenceForWire(row.recurrence),
    attachments: parseAttachmentsForWire(row.attachments),
    contexts: parseContextsForWire(row.contexts),
    orderNums: parseOrderNumsForWire(row.orderNums),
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
  // Some agent-tool runtimes (LLM JSON encoders) deliver arrays as
  // JSON-stringified strings instead of real arrays. Parse defensively
  // so a callable like `task_update({ contexts: '["@computer"]' })`
  // doesn't blow up with "contexts.map is not a function".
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

async function syncContextLabels(
  db: Db,
  taskId: string,
  contexts: string[] | null | undefined,
) {
  const { setContextLabelsForTask } = await import("./label");
  await setContextLabelsForTask(db, taskId, contexts);
}

function isUniqueConstraintError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const message = (current as { message?: unknown }).message;
    if (
      typeof message === "string" &&
      /UNIQUE constraint failed|SQLITE_CONSTRAINT/i.test(message)
    ) {
      return true;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

export async function createTask(db: Db, params: CreateTaskParams) {
  const id = params.id ?? crypto.randomUUID();
  const status = params.status ?? "inbox";
  const contexts = normalizeContextsForStorage(params.contexts);
  // someday ↔ dueDate are mutually exclusive (see updateTask). On
  // create, if both are supplied, someday wins — it's the rarer
  // explicit signal ("park this") so we clear the date and the
  // recurrence rule that rides with it.
  const isSomeday = status === "someday";
  const dueDate = isSomeday ? null : params.dueDate;
  const recurrence = isSomeday ? null : params.recurrence;
  try {
    await db.insert(schema.tasks).values({
      id,
      title: params.title,
      status,
      kind: params.kind ?? "user",
      description: params.description ?? null,
      priority: params.priority ?? null,
      energyLevel: params.energyLevel ?? null,
      dueDate: toIsoOrNull(dueDate),
      startDate: toIsoOrNull(params.startDate),
      reviewAt: toIsoOrNull(params.reviewAt),
      contexts: toJsonString(contexts ?? null),
      recurrence: toJsonString(recurrence),
      attachments: toJsonString(params.attachments),
      checklist: toJsonString(params.checklist),
      projectId: params.projectId ?? null,
      sectionId: params.sectionId ?? null,
      orderNums: toJsonString(params.orderNums),
      parentTaskId: params.parentTaskId ?? null,
      assigneeId: params.assigneeId ?? null,
    });
    await syncContextLabels(db, id, contexts ?? []);
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      // Idempotent retry: same client-provided UUID arrived twice
      // (network retry, hot reload). Return the row already on disk.
      const existing = await getTask(db, id);
      if (existing) return existing;
      throw new Error("UNIQUE constraint failed: tasks.id", {
        cause: err,
      });
    }
    throw err;
  }
  // Re-read via getTask so the return shape (row + labels) matches the
  // idempotent path above and what other reads return downstream.
  const created = await getTask(db, id);
  if (!created) throw new Error(`Task ${id} disappeared after insert`);
  return created;
}

export async function getTask(db: Db, id: string) {
  const [row] = await db
    .select()
    .from(schema.tasks)
    .where(and(eq(schema.tasks.id, id), isNull(schema.tasks.deletedAt)));
  if (!row) return null;
  const { listLabelsForTasks } = await import("./label");
  const labelsByTaskId = await listLabelsForTasks(db, [id]);
  return { ...toWireTask(row), labels: labelsByTaskId.get(id) ?? [] };
}

export interface ListTasksParams {
  status?: string;
  projectId?: string;
  assigneeId?: string;
  includeDeleted?: boolean;
  /** Default false — archived tasks are hidden the same way deleted ones are.
   *  Pass true when the caller actually wants archived rows (e.g. an explicit
   *  status="archived" filter, or an "include archived" toggle). */
  includeArchived?: boolean;
  /** Filter by `kind`. Default: only `user` tasks. Pass "all" to drop the
   *  filter entirely. */
  kind?: "user" | "all";
}

export async function listTasks(db: Db, params: ListTasksParams = {}) {
  const conditions = [];
  if (!params.includeDeleted) conditions.push(isNull(schema.tasks.deletedAt));
  if (!params.includeArchived) conditions.push(isNull(schema.tasks.archivedAt));
  const kind = params.kind ?? "user";
  if (kind === "user") conditions.push(eq(schema.tasks.kind, "user"));
  // kind === "all" → no filter
  if (params.status) conditions.push(eq(schema.tasks.status, params.status));
  if (params.projectId)
    conditions.push(eq(schema.tasks.projectId, params.projectId));
  if (params.assigneeId)
    conditions.push(eq(schema.tasks.assigneeId, params.assigneeId));
  const where = conditions.length > 1 ? and(...conditions) : conditions[0];
  // Collection baseline only. Surface-specific task order is stored in
  // tasks.order_nums and applied by each view's own comparator.
  const rows = await db
    .select()
    .from(schema.tasks)
    .where(where)
    .orderBy(schema.tasks.createdAt);

  const { listLabelsForTasks } = await import("./label");
  const labelsByTaskId = await listLabelsForTasks(
    db,
    rows.map((r: typeof schema.tasks.$inferSelect) => r.id),
  );
  return rows.map((row: typeof schema.tasks.$inferSelect) => ({
    ...toWireTask(row),
    labels: labelsByTaskId.get(row.id) ?? [],
  }));
}

export interface TaskQueryFacetValue {
  value: string;
  count: number;
}

export interface TaskQueryProjectFacet {
  id: string | null;
  name: string;
  count: number;
}

export interface TaskQueryLabelFacet {
  name: string;
  color: string | null;
  count: number;
}

export interface TaskQueryFacets {
  statuses: TaskQueryFacetValue[];
  priorities: TaskQueryFacetValue[];
  projects: TaskQueryProjectFacet[];
  labels: TaskQueryLabelFacet[];
  contexts: TaskQueryLabelFacet[];
  builtIn: TaskQueryFacetValue[];
}

export interface TaskQueryResult {
  tasks: Array<
    WireTaskRow<typeof schema.tasks.$inferSelect & { labels: LabelRow[] }>
  >;
  total: number;
  limit: number;
  offset: number;
  facets?: TaskQueryFacets;
}

type TaskRow = typeof schema.tasks.$inferSelect;
type LabelRow = {
  name: string;
  color?: string | null;
};

type EnrichedTaskRow = TaskRow & {
  labels: LabelRow[];
  contextLabels: LabelRow[];
  contextNames: string[];
};

function parseJsonStringArray(value: unknown): string[] {
  if (Array.isArray(value))
    return value.filter((item): item is string => typeof item === "string");
  if (typeof value !== "string" || value.length === 0) return [];
  try {
    const parsed = JSON.parse(value);
    return parseJsonStringArray(parsed);
  } catch {
    return [];
  }
}

function normalizeContextName(value: string): string | null {
  const trimmed = value.trim().replace(/^@+/, "");
  return trimmed ? `@${trimmed}` : null;
}

function normalizeContextFilter(values: string[] | undefined): string[] {
  return Array.from(
    new Set(
      (values ?? [])
        .map(normalizeContextName)
        .filter((value): value is string => value !== null),
    ),
  );
}

function isOpenStatus(status: string): boolean {
  return status !== "done" && status !== "archived";
}


function matchesBuiltInFilter(
  task: TaskRow,
  key: BuiltInTaskFilterKey,
): boolean {
  switch (key) {
    case "high-priority":
      return (
        isOpenStatus(task.status) &&
        (task.priority === "urgent" || task.priority === "high")
      );
    case "in-progress":
      return task.status === "in_progress";
    case "blocked":
      return task.status === "blocked";
    case "no-date":
      return isOpenStatus(task.status) && !task.dueDate;
    case "to-review":
      return isAwaitingReviewTask(task);
  }
}

function dueTime(task: TaskRow): number {
  if (!task.dueDate) return Number.NEGATIVE_INFINITY;
  const time = new Date(task.dueDate).getTime();
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
}

function dateTime(value: unknown): number {
  if (!value) return Number.NEGATIVE_INFINITY;
  const time = new Date(value as string | Date).getTime();
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
}

function sortQueriedTasks(
  rows: EnrichedTaskRow[],
  sort: TaskQuerySort,
): EnrichedTaskRow[] {
  const copy = rows.slice();
  switch (sort) {
    case "created-desc":
      return copy.sort((a, b) => dateTime(b.createdAt) - dateTime(a.createdAt));
    case "updated-desc":
      return copy.sort((a, b) => dateTime(b.updatedAt) - dateTime(a.updatedAt));
    case "due-desc":
      return copy.sort(
        (a, b) =>
          dueTime(b) - dueTime(a) ||
          dateTime(b.createdAt) - dateTime(a.createdAt),
      );
  }
}

function pushCount(
  map: Map<string, number>,
  key: string | null | undefined,
  amount = 1,
) {
  if (!key) return;
  map.set(key, (map.get(key) ?? 0) + amount);
}

function mapCounts(map: Map<string, number>): TaskQueryFacetValue[] {
  return Array.from(map.entries())
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => a.value.localeCompare(b.value));
}

async function loadProjectNames(
  db: Db,
  projectIds: string[],
): Promise<Map<string, string>> {
  const uniqueIds = Array.from(new Set(projectIds.filter(Boolean)));
  const names = new Map<string, string>();
  if (uniqueIds.length === 0) return names;
  const rows = await db
    .select({ id: schema.projects.id, name: schema.projects.name })
    .from(schema.projects)
    .where(inArray(schema.projects.id, uniqueIds));
  for (const row of rows as Array<{ id: string; name: string }>)
    names.set(row.id, row.name);
  return names;
}

function buildFacets(
  rows: EnrichedTaskRow[],
  projectNames: Map<string, string>,
  labelCandidates: Array<{
    kind: string;
    name: string;
    color: string | null;
  }> = [],
): TaskQueryFacets {
  const statuses = new Map<string, number>();
  const priorities = new Map<string, number>();
  const projects = new Map<string, number>();
  const labels = new Map<
    string,
    { name: string; color: string | null; count: number }
  >();
  const contexts = new Map<
    string,
    { name: string; color: string | null; count: number }
  >();
  for (const label of labelCandidates) {
    const target =
      label.kind === "context"
        ? contexts
        : label.kind === "label"
          ? labels
          : null;
    if (target) {
      target.set(label.name, {
        name: label.name,
        color: label.color ?? (label.kind === "context" ? "blue" : null),
        count: 0,
      });
    }
  }
  const builtInKeys: BuiltInTaskFilterKey[] = [
    "high-priority",
    "in-progress",
    "blocked",
    "no-date",
    "to-review",
  ];
  const builtIn = new Map<string, number>(builtInKeys.map((key) => [key, 0]));

  for (const row of rows) {
    pushCount(statuses, row.status);
    pushCount(priorities, row.priority);
    projects.set(
      row.projectId ?? "none",
      (projects.get(row.projectId ?? "none") ?? 0) + 1,
    );
    for (const key of builtInKeys) {
      if (matchesBuiltInFilter(row, key))
        builtIn.set(key, (builtIn.get(key) ?? 0) + 1);
    }
    for (const label of row.labels) {
      const current = labels.get(label.name) ?? {
        name: label.name,
        color: label.color ?? null,
        count: 0,
      };
      if (!current.color && label.color) current.color = label.color;
      current.count += 1;
      labels.set(label.name, current);
    }
    for (const context of row.contextNames) {
      const label = row.contextLabels.find((item) => item.name === context);
      const current = contexts.get(context) ?? {
        name: context,
        color: label?.color ?? "blue",
        count: 0,
      };
      if (!current.color && label?.color) current.color = label.color;
      current.count += 1;
      contexts.set(context, current);
    }
  }

  return {
    statuses: mapCounts(statuses),
    priorities: mapCounts(priorities),
    projects: Array.from(projects.entries())
      .map(([id, count]) => ({
        id: id === "none" ? null : id,
        name:
          id === "none" ? "No project" : (projectNames.get(id) ?? id),
        count,
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    labels: Array.from(labels.values()).sort((a, b) =>
      a.name.localeCompare(b.name),
    ),
    contexts: Array.from(contexts.values()).sort((a, b) =>
      a.name.localeCompare(b.name),
    ),
    builtIn: mapCounts(builtIn),
  };
}

function matchesSearch(
  row: EnrichedTaskRow,
  search: string | undefined,
  projectNames: Map<string, string>,
): boolean {
  const q = search?.trim().toLowerCase();
  if (!q) return true;
  if (row.title.toLowerCase().includes(q)) return true;
  if (row.projectId && projectNames.get(row.projectId)?.toLowerCase().includes(q))
    return true;
  if (row.labels.some((label) => label.name.toLowerCase().includes(q)))
    return true;
  if (row.contextNames.some((context) => context.toLowerCase().includes(q)))
    return true;
  return false;
}

function matchesTaskQueryFilters(
  row: EnrichedTaskRow,
  params: TaskQueryInput,
  projectNames: Map<string, string>,
): boolean {
  // Awaiting-review override: any row carrying unviewed agent
  // activity surfaces regardless of the user's filter criteria
  // (statuses, priorities, labels, contexts, search, built-in
  // filter). Scope (project, kind, deleted/archived) is enforced
  // earlier in the SQL where-clause and still applies.
  if (isAwaitingReviewTask(row)) return true;

  const labels = params.labels ?? [];
  const contexts = normalizeContextFilter(params.contexts);
  const contextName = params.contextName
    ? normalizeContextName(params.contextName)
    : null;
  const labelNames = new Set(row.labels.map((label) => label.name));
  const contextNames = new Set(row.contextNames);

  if (params.builtInFilterKey && !matchesBuiltInFilter(row, params.builtInFilterKey))
    return false;
  if (params.labelName && !labelNames.has(params.labelName)) return false;
  if (contextName && !contextNames.has(contextName)) return false;
  if (labels.length > 0 && !labels.some((label) => labelNames.has(label)))
    return false;
  if (
    contexts.length > 0 &&
    !contexts.some((context) => contextNames.has(context))
  )
    return false;
  return matchesSearch(row, params.search, projectNames);
}

async function loadFacetLabelCandidates(
  db: Db,
): Promise<Array<{ kind: string; name: string; color: string | null }>> {
  return db
    .select({
      kind: schema.labels.kind,
      name: schema.labels.name,
      color: schema.labels.color,
    })
    .from(schema.labels)
    .where(isNull(schema.labels.deletedAt));
}

async function enrichTaskRows(
  db: Db,
  baseRows: TaskRow[],
): Promise<{
  enriched: EnrichedTaskRow[];
  projectNames: Map<string, string>;
}> {
  const taskIds = baseRows.map((row) => row.id);
  const { listLabelsForTasks } = await import("./label");
  const labelsByTaskId = await listLabelsForTasks(db, taskIds, "label");
  const contextLabelsByTaskId = await listLabelsForTasks(
    db,
    taskIds,
    "context",
  );
  const projectNames = await loadProjectNames(
    db,
    baseRows.map((row) => row.projectId).filter((id): id is string => !!id),
  );

  const enriched: EnrichedTaskRow[] = baseRows.map((row) => {
    const contextLabels = (contextLabelsByTaskId.get(row.id) ??
      []) as LabelRow[];
    const contextNames = Array.from(
      new Set([
        ...contextLabels.map((label) => label.name),
        ...parseJsonStringArray(row.contexts)
          .map(normalizeContextName)
          .filter((value): value is string => value !== null),
      ]),
    );
    return {
      ...row,
      labels: (labelsByTaskId.get(row.id) ?? []) as LabelRow[],
      contextLabels,
      contextNames,
    };
  });

  return { enriched, projectNames };
}

/** Extra single-value aliases tolerated for back-compat with the
 *  existing cloud route which passes `status`/`projectId` (singular).
 *  Folded into the array fields before the rest of the query runs. */
export interface QueryTasksInput extends TaskQueryInput {
  status?: string;
  projectId?: string;
  assigneeId?: string;
}

export async function queryTasks(
  db: Db,
  params: QueryTasksInput = {},
): Promise<TaskQueryResult> {
  const statuses = params.statuses ?? (params.status ? [params.status] : []);
  const priorities = params.priorities ?? [];
  const projectIds =
    params.projectIds ?? (params.projectId ? [params.projectId] : []);
  const realProjectIds = projectIds.filter((id) => id !== "none");
  const includesNoProject = projectIds.includes("none");
  const includeArchived =
    params.includeArchived || statuses.includes("archived");

  const scopedConditions = [isNull(schema.tasks.deletedAt)];
  if (!includeArchived) scopedConditions.push(isNull(schema.tasks.archivedAt));
  if ((params.kind ?? "user") === "user")
    scopedConditions.push(eq(schema.tasks.kind, "user"));
  if (realProjectIds.length > 0 && includesNoProject) {
    scopedConditions.push(
      or(
        inArray(schema.tasks.projectId, realProjectIds),
        isNull(schema.tasks.projectId),
      )!,
    );
  } else if (realProjectIds.length > 0) {
    scopedConditions.push(inArray(schema.tasks.projectId, realProjectIds));
  } else if (includesNoProject) {
    scopedConditions.push(isNull(schema.tasks.projectId));
  }

  // SQL-level awaiting-review predicate mirrors `isAwaitingReviewTask`:
  // a row carrying unviewed agent activity (clarify run id set AND
  // (never reviewed OR last touched after the last review)).
  const awaitingReviewSql = and(
    sql`${schema.tasks.clarifyLastRunId} IS NOT NULL`,
    or(
      isNull(schema.tasks.clarifyReviewedAt),
      gt(schema.tasks.clarifyLastTouchedAt, schema.tasks.clarifyReviewedAt),
    ),
  );

  // Status + priority filters are bypassable: a task that's awaiting
  // review always surfaces, even if its status / priority don't
  // match. Bundle them into a single OR clause so the SQL select
  // returns the union. Scope predicates (project, kind, deleted /
  // archived) remain hard constraints earlier in scopedConditions.
  const filterClauses = [];
  if (statuses.length > 0)
    filterClauses.push(inArray(schema.tasks.status, statuses));
  if (priorities.length > 0)
    filterClauses.push(inArray(schema.tasks.priority, priorities));

  const resultConditions = [...scopedConditions];
  if (filterClauses.length > 0) {
    const matchesFilters =
      filterClauses.length === 1
        ? filterClauses[0]
        : and(...filterClauses);
    resultConditions.push(or(matchesFilters, awaitingReviewSql)!);
  }

  const resultWhere =
    resultConditions.length > 1 ? and(...resultConditions) : resultConditions[0];
  const baseRows = await db
    .select()
    .from(schema.tasks)
    .where(resultWhere)
    .orderBy(desc(schema.tasks.createdAt));

  const { enriched, projectNames } = await enrichTaskRows(db, baseRows);
  const filtered = enriched.filter((row) =>
    matchesTaskQueryFilters(row, params, projectNames),
  );
  const total = filtered.length;
  const limit = params.limit;
  const offset = params.offset ?? 0;
  const sorted = sortQueriedTasks(filtered, params.sort ?? "created-desc");
  const page =
    limit === undefined
      ? sorted.slice(offset)
      : limit === 0
        ? []
        : sorted.slice(offset, offset + limit);

  let facets: TaskQueryFacets | undefined;
  if (params.includeFacets !== false) {
    // Facets are seeded from the same DB-filtered window as the results
    // (scope + status + priority), so reuse the enriched rows. Label rows
    // are also seeded from the labels table so candidates stay visible
    // with a 0 count.
    const labelCandidates = await loadFacetLabelCandidates(db);
    facets = buildFacets(enriched, projectNames, labelCandidates);
  }

  return {
    tasks: page.map(
      ({ contextLabels: _contextLabels, contextNames: _contextNames, ...row }) =>
        toWireTask(row),
    ),
    total,
    limit: limit ?? Math.max(0, total - offset),
    offset,
    facets,
  };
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
  checklist?: Array<{ id: string; title: string; isCompleted: boolean }> | null;
  projectId?: string | null;
  sectionId?: string | null;
  parentTaskId?: string | null;
  assigneeId?: string | null;
  blockerReason?: string | null;
  blockedBy?: string[] | null;
  blocks?: string[] | null;
  orderNums?: Record<string, number> | null;
  archivedAt?: Date | null;
}

export interface UpdateTaskOptions {
  /** "human" auto-clears clarifyReviewedAt when a touched field is edited.
   *  "agent" stamps `clarifyLastRunId` / `clarifyLastTouchedAt` (when
   *  `agentTaskId` is provided) so the row lands in the To-review queue.
   *  Default: "human". */
  actor?: "human" | "agent";
  /**
   * The agent_task UUID owning this write. Required when actor="agent"
   * for the row to surface in the To-review queue — without it, the
   * write is treated as anonymous and no review state is stamped.
   */
  agentTaskId?: string;
}

async function resolveClarifyReviewedAtUpdate(
  db: Db,
  id: string,
  params: UpdateTaskParams,
  actor: "human" | "agent",
): Promise<string | null> {
  if (actor !== "human") return null;
  const editedFields = Object.keys(params).filter(
    (k) => params[k as keyof UpdateTaskParams] !== undefined,
  );
  if (editedFields.length === 0) return null;

  const [existing] = await db
    .select({
      clarifyLastRunId: schema.tasks.clarifyLastRunId,
      clarifyLastTouchedAt: schema.tasks.clarifyLastTouchedAt,
      clarifyReviewedAt: schema.tasks.clarifyReviewedAt,
    })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, id));
  if (!existing?.clarifyLastRunId) return null;
  if (
    existing.clarifyReviewedAt != null &&
    (existing.clarifyLastTouchedAt ?? "") <= (existing.clarifyReviewedAt ?? "")
  ) {
    return null;
  }

  const [run] = await db
    .select({ clarifySummary: schema.agentTasks.clarifySummary })
    .from(schema.agentTasks)
    .where(eq(schema.agentTasks.id, existing.clarifyLastRunId));
  let touchedFields: string[] = [];
  if (run?.clarifySummary) {
    try {
      const summary = JSON.parse(run.clarifySummary) as {
        touchedTasks?: Array<{ taskId: string; fields: string[] }>;
      };
      if (Array.isArray(summary?.touchedTasks)) {
        touchedFields =
          summary.touchedTasks.find((t) => t.taskId === id)?.fields ?? [];
      }
    } catch {
      // Malformed clarifySummary JSON — treat as nothing touched rather
      // than 500-ing the (human) task edit that triggered this lookup.
    }
  }
  if (!editedFields.some((f) => touchedFields.includes(f))) return null;

  return new Date().toISOString();
}

export async function updateTask(
  db: Db,
  id: string,
  params: UpdateTaskParams,
  options: UpdateTaskOptions = {},
) {
  const actor = options.actor ?? "human";

  const updates: Record<string, unknown> = {
    updatedAt: new Date().toISOString(),
  };
  if (params.title !== undefined) updates.title = params.title;
  if (params.description !== undefined) updates.description = params.description;
  if (params.priority !== undefined) updates.priority = params.priority;
  if (params.energyLevel !== undefined) updates.energyLevel = params.energyLevel;
  if (params.isFocusedToday !== undefined)
    updates.isFocusedToday = params.isFocusedToday ? 1 : 0;
  if (params.dueDate !== undefined) updates.dueDate = toIsoOrNull(params.dueDate);
  if (params.startDate !== undefined)
    updates.startDate = toIsoOrNull(params.startDate);
  if (params.reviewAt !== undefined)
    updates.reviewAt = toIsoOrNull(params.reviewAt);
  const normalizedContexts = normalizeContextsForStorage(params.contexts);
  if (params.contexts !== undefined)
    updates.contexts = toJsonString(normalizedContexts);
  if (params.recurrence !== undefined)
    updates.recurrence = toJsonString(params.recurrence);
  if (params.dueDate === null) updates.recurrence = null;
  if (params.attachments !== undefined)
    updates.attachments = toJsonString(params.attachments);
  if (params.checklist !== undefined)
    updates.checklist = toJsonString(params.checklist);
  if (params.projectId !== undefined) updates.projectId = params.projectId;

  // GTD auto-promotion: assigning a project to an inbox task means
  // it's been clarified. Flip the status to "next" so it moves out of
  // the inbox surface. Only fires when the caller isn't already
  // setting a status (their explicit choice wins) and the project is
  // being set to something real (not cleared).
  if (
    params.projectId !== undefined &&
    params.projectId !== null &&
    params.status === undefined
  ) {
    const [current] = await db
      .select({ status: schema.tasks.status })
      .from(schema.tasks)
      .where(eq(schema.tasks.id, id))
      .limit(1);
    if (current?.status === "inbox") {
      updates.status = "next";
    }
  }

  // someday ↔ dueDate are mutually exclusive: someday is the parking
  // lot for things we haven't committed to a date, dueDate is the
  // commitment. Setting either cancels the other so the calendar /
  // today views don't show contradictory state. Recurrence also rides
  // along with dueDate (a repeat rule with no anchor date is
  // meaningless) so we clear it whenever dueDate goes.
  if (params.status === "someday" && params.dueDate === undefined) {
    updates.dueDate = null;
    if (params.recurrence === undefined) {
      updates.recurrence = null;
    }
  } else if (
    params.dueDate !== undefined &&
    params.dueDate !== null &&
    params.status === undefined
  ) {
    const [current] = await db
      .select({ status: schema.tasks.status })
      .from(schema.tasks)
      .where(eq(schema.tasks.id, id))
      .limit(1);
    if (current?.status === "someday") {
      updates.status = "next";
    }
  }

  if (params.sectionId !== undefined) updates.sectionId = params.sectionId;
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
    // Auto-set/clear archivedAt on status flip so the column stays in
    // sync with the legacy "archived" status. Callers can still pass
    // archivedAt explicitly to override.
    if (params.archivedAt === undefined) {
      if (params.status === "archived") {
        updates.archivedAt = new Date().toISOString();
      } else {
        updates.archivedAt = null;
      }
    }
  }

  // Recurring-task bump. If the caller is marking a task done and the
  // task carries a `recurrence` rule (and the caller isn't explicitly
  // setting a new dueDate / recurrence), override the completion: keep
  // the same row but reset status to "next", advance the due date, and
  // clear completedAt. The done state would otherwise terminate the
  // recurrence — users expect completion to advance from the scheduled
  // due date, not from the time they clicked done.
  if (
    params.status === "done" &&
    params.dueDate === undefined &&
    params.recurrence === undefined
  ) {
    const [current] = await db
      .select({
        recurrence: schema.tasks.recurrence,
        dueDate: schema.tasks.dueDate,
      })
      .from(schema.tasks)
      .where(eq(schema.tasks.id, id))
      .limit(1);
    if (current?.recurrence) {
      try {
        const parsed = TaskRecurrenceSchema.parse(JSON.parse(current.recurrence));
        const previousDue = current.dueDate
          ? new Date(current.dueDate)
          : null;
        const nextDue = nextDueFromRecurrence(parsed, previousDue, new Date());
        if (nextDue) {
          updates.status = "next";
          updates.dueDate = nextDue.toISOString();
          updates.completedAt = null;
          updates.archivedAt = null;
        }
        // nextDue === null → `until` reached; fall through to normal done.
      } catch {
        // Recurrence row is corrupt — let the normal done write stand
        // rather than fail the completion.
      }
    }
  }
  if (params.completedAt !== undefined)
    updates.completedAt = toIsoOrNull(params.completedAt);
  if (params.archivedAt !== undefined)
    updates.archivedAt = toIsoOrNull(params.archivedAt);

  // Human edits to Liaoran-touched fields auto-clear clarifyReviewedAt so the
  // Liaoran review banner stays visible until the user explicitly dismisses it.
  const clarifyReviewedAt = await resolveClarifyReviewedAtUpdate(
    db,
    id,
    params,
    actor,
  );
  if (clarifyReviewedAt) updates.clarifyReviewedAt = clarifyReviewedAt;

  // Agent writes stamp the row into the To-review queue so the user
  // sees what changed. Previously only gtd-* runs did this from the
  // task_update tool wrapper; consolidating here covers every agent
  // entry point (task_update, task_assign, and anything else that
  // routes through this service with `actor: "agent"`).
  if (actor === "agent" && options.agentTaskId) {
    updates.clarifyLastRunId = options.agentTaskId;
    updates.clarifyLastTouchedAt = updates.updatedAt;
  }

  const [row] = await db
    .update(schema.tasks)
    .set(updates)
    .where(eq(schema.tasks.id, id))
    .returning();
  if (row && params.contexts !== undefined) {
    await syncContextLabels(db, id, normalizedContexts);
  }
  return row ? toWireTask(row) : null;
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
    const [row] = await db
      .update(schema.tasks)
      .set({
        status: "archived",
        archivedAt: now,
        updatedAt: now,
      })
      .where(eq(schema.tasks.id, id))
      .returning();
    return row
      ? { action: "archived" as const, task: toWireTask(row) }
      : null;
  }

  const [row] = await db
    .update(schema.tasks)
    .set({ deletedAt: now, updatedAt: now })
    .where(eq(schema.tasks.id, id))
    .returning();
  return row
    ? { action: "deleted" as const, task: toWireTask(row) }
    : null;
}

// Quick-capture parser: extracts @contexts and #label-names, leaves the rest as title
const CONTEXT_RX = /\s@([\p{L}\p{N}\-_/]+)/gu;

export function parseQuickCapture(raw: string): {
  title: string;
  contexts: string[];
  labelNames: string[];
} {
  const contexts: string[] = [];
  const labelNames: string[] = [];
  let title = ` ${raw} `;
  title = title.replace(CONTEXT_RX, (_, ctx) => {
    contexts.push(`@${ctx}`);
    return "";
  });
  // Extract #hashtags as label names (label resolution happens at the service layer)
  title = title.replace(/\s#([\p{L}\p{N}\-_]+)/gu, (_, t) => {
    labelNames.push(t);
    return "";
  });
  return { title: title.trim(), contexts, labelNames };
}

export async function quickCapture(db: Db, params: { raw: string; id?: string }) {
  const parsed = parseQuickCapture(params.raw);
  const task = await createTask(db, {
    id: params.id,
    title: parsed.title,
    contexts: parsed.contexts,
    status: "inbox",
  });
  if (parsed.labelNames.length > 0) {
    const { getOrCreateGlobalLabel, addLabelToTask } = await import("./label");
    for (const name of parsed.labelNames) {
      const label = await getOrCreateGlobalLabel(db, name);
      await addLabelToTask(db, task.id, label.name);
    }
  }
  return task;
}
