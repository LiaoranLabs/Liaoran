/**
 * Task service — DB operations for tasks in UserData SQLite.
 *
 * Cloud rebuild port of apps/server/src/services/task.ts. Adapted for
 * async drizzle proxy + UserData SQLite (no users table). Pure DB; the
 * route layer takes care of broadcasts.
 */

import { and, asc, eq, isNotNull, isNull, notInArray } from "drizzle-orm";
import {
  nextDueFromRecurrence,
  supersededOrderScopeKeys,
  TaskRecurrenceSchema,
  TaskTriggerSchema,
  TERMINAL_TASK_STATUSES,
  type TaskRecurrence,
  type TaskTrigger,
} from "@liaoran/shared";
import * as schema from "../db/user/schema";
import { toIsoOrNull } from "../lib/dates";
import { writeTaskWithContextLabels } from "./label";

import { runEntityWrite, type UserDb as Db } from "../lib/user-db";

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
  "recurrence" | "attachments" | "orderNums" | "isFocusedToday" | "trigger"
> & {
  recurrence: TaskRecurrence | null;
  attachments: unknown[] | null;
  orderNums: Record<string, number> | null;
  isFocusedToday: boolean | null;
  trigger: TaskTrigger | null;
};
// DB stores JSON.stringify(value); the wire schema declares the parsed
// shape. Lenient: bad payloads round-trip as null instead of throwing
// the whole read.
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
  const stored = parseOrderNumsForWire(current?.orderNums) ?? {};
  const merged: Record<string, number> = { ...stored, ...patch };
  // Merge preserves scopes the client didn't send, but drop stored keys the
  // patch supersedes (stale calendar days, the other today bucket, an old
  // status/section) so the map doesn't accumulate order for every context a
  // task ever touched. Cleanup is lazy: it happens the next time the task is
  // reordered in that family.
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
    // SQLite stores the flag as INTEGER 0/1 — clients validate the
    // wire task with zod's z.boolean() (TaskSchema.parse in the
    // attachment mutations), so a raw 0/1 fails invalid_type.
    isFocusedToday:
      (row as { isFocusedToday?: unknown }).isFocusedToday == null
        ? null
        : Boolean((row as { isFocusedToday?: unknown }).isFocusedToday),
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

export function isUniqueConstraintError(error: unknown): boolean {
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

export interface CreateTaskOptions {
  /** "agent" stamps `agentLastRunId` / `agentLastTouchedAt` (when
   *  `agentTaskId` is provided) so the new row is born in the
   *  To-review queue — the invariant is that ANY agent write to a
   *  task (create / update / comment / attach / assign) flags it for
   *  review. Default: "human" (no stamp). */
  actor?: "human" | "agent";
  /** The agent_task UUID owning this write; required for the stamp. */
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
  const reviewStamp =
    options.actor === "agent" && options.agentTaskId
      ? agentReviewStamp(options.agentTaskId)
      : {};
  try {
    await writeTaskWithContextLabels(db, id, contexts ?? [], {
      entity: "tasks",
      statement: db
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
          startDate: toIsoOrNull(params.startDate),
          reviewAt: null,
          recurrence: toJsonString(recurrence),
          attachments: toJsonString(params.attachments),
          checklist: toJsonString(params.checklist),
          projectId: params.projectId ?? null,
          sectionId: params.sectionId ?? null,
          orderNums: toJsonString(params.orderNums),
          parentTaskId: params.parentTaskId ?? null,
          assigneeId: params.assigneeId ?? null,
        })
        .returning({ id: schema.tasks.id }),
    });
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

/**
 * The column set that flags a task as awaiting review. The ONLY place
 * that knows which columns constitute the stamp — createTask,
 * updateTask, stampTaskForAgentReview, and agent-task's parent-task
 * stamp all build from it, so the "any agent write flags the task for
 * review" invariant has a single definition.
 */
export function agentReviewStamp(
  agentTaskId: string,
  touchedAt: string = new Date().toISOString(),
): { agentLastRunId: string; agentLastTouchedAt: string } {
  return { agentLastRunId: agentTaskId, agentLastTouchedAt: touchedAt };
}

/**
 * Flag a task as awaiting review after an agent write that doesn't
 * route through `updateTask` (e.g. posting a comment). Plain UPDATE on
 * the tasks row only — keeps the write portable to client-local SQLite
 * via the sync oplog (it must not reference server-only tables).
 * Returns the stamped values so callers can patch an already-fetched
 * row instead of re-reading it.
 */
export async function stampTaskForAgentReview(
  db: Db,
  taskId: string,
  agentTaskId: string,
  touchedAt: string = new Date().toISOString(),
): Promise<{ agentLastRunId: string; agentLastTouchedAt: string; updatedAt: string }> {
  const stamp = { ...agentReviewStamp(agentTaskId, touchedAt), updatedAt: touchedAt };
  await runEntityWrite(db, {
    entity: "tasks",
    statement: db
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
  const { listLabelsForTasks } = await import("./label");
  const labelsByTaskId = await listLabelsForTasks(db, [id]);
  return { ...toWireTask(row), labels: labelsByTaskId.get(id) ?? [] };
}

/** Automation-rule statuses that switch the rule OFF (closed statuses
 * plus someday). Reactivating a rule = moving its task back to an
 * active status. */
const AUTOMATION_DISABLED_STATUSES = [...TERMINAL_TASK_STATUSES, "someday"];

export interface TaskAutomation {
  id: string;
  title: string;
  description: string | null;
  assigneeId: string;
  trigger: TaskTrigger;
}

/**
 * Enabled automation rules: tasks holding a trigger, in an active
 * status, assigned to an agent (the rule's executor — an unassigned
 * rule is inert by design, which is also what makes imported rules
 * safe until the importer picks their own agent). Ordered by creation
 * so first-created wins when several rules match one task. Rows whose
 * trigger JSON fails validation are skipped, not fatal.
 */
export async function listTaskAutomations(db: Db): Promise<TaskAutomation[]> {
  const rows = await db
    .select({
      id: schema.tasks.id,
      title: schema.tasks.title,
      description: schema.tasks.description,
      assigneeId: schema.tasks.assigneeId,
      trigger: schema.tasks.trigger,
      createdAt: schema.tasks.createdAt,
    })
    .from(schema.tasks)
    .where(
      and(
        isNotNull(schema.tasks.trigger),
        isNotNull(schema.tasks.assigneeId),
        isNull(schema.tasks.deletedAt),
        notInArray(schema.tasks.status, AUTOMATION_DISABLED_STATUSES),
      ),
    )
    .orderBy(asc(schema.tasks.createdAt), asc(schema.tasks.id));
  return rows.flatMap((row) => {
    const trigger = parseTriggerForWire(row.trigger);
    if (!trigger || !row.assigneeId) return [];
    return [
      {
        id: row.id,
        title: row.title,
        description: row.description ?? null,
        assigneeId: row.assigneeId,
        trigger,
      },
    ];
  });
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
  /** "human" auto-clears agentReviewedAt when a touched field is edited.
   *  "agent" stamps `agentLastRunId` / `agentLastTouchedAt` (when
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

async function resolveAgentReviewedAtUpdate(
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
      agentLastRunId: schema.tasks.agentLastRunId,
      agentLastTouchedAt: schema.tasks.agentLastTouchedAt,
      agentReviewedAt: schema.tasks.agentReviewedAt,
    })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, id));
  if (!existing?.agentLastRunId) return null;
  if (
    existing.agentReviewedAt != null &&
    (existing.agentLastTouchedAt ?? "") <= (existing.agentReviewedAt ?? "")
  ) {
    return null;
  }

  const [run] = await db
    .select({ runSummary: schema.agentTasks.runSummary })
    .from(schema.agentTasks)
    .where(eq(schema.agentTasks.id, existing.agentLastRunId));
  let touchedFields: string[] = [];
  if (run?.runSummary) {
    try {
      const summary = JSON.parse(run.runSummary) as {
        touchedTasks?: Array<{ taskId: string; fields: string[] }>;
      };
      if (Array.isArray(summary?.touchedTasks)) {
        touchedFields =
          summary.touchedTasks.find((t) => t.taskId === id)?.fields ?? [];
      }
    } catch {
      // Malformed runSummary JSON — treat as nothing touched rather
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

  if (params.contexts !== undefined) {
    const [existing] = await db
      .select({ id: schema.tasks.id })
      .from(schema.tasks)
      .where(eq(schema.tasks.id, id))
      .limit(1);
    if (!existing) return null;
  }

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
  if (params.recurrence !== undefined)
    updates.recurrence = toJsonString(params.recurrence);
  if (params.dueDate === null) updates.recurrence = null;
  if (params.attachments !== undefined)
    updates.attachments = toJsonString(params.attachments);
  if (params.checklist !== undefined)
    updates.checklist = toJsonString(params.checklist);
  if (params.projectId !== undefined) updates.projectId = params.projectId;

  // Someday keeps using dueDate as its parked/revisit date. Recurrence still
  // belongs only to active scheduled work, so clear it when moving to someday.
  if (params.status === "someday") {
    updates.recurrence = null;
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
        if (
          actor === "agent" &&
          previousDue &&
          previousDue.getTime() > Date.now()
        ) {
          // Idempotent for agents: the occurrence isn't due yet, so it was
          // already rolled — an agent retrying a done-mark, not realizing
          // the first one already rolled the task (the result read like a
          // no-op: status "next"→"next"). Park it back on the scheduled
          // next occurrence WITHOUT advancing (would skip occurrences) or
          // terminating (would kill the schedule). A human early-completion
          // still advances — that's the else branch below.
          updates.status = "next";
          updates.completedAt = null;
          updates.archivedAt = null;
          // dueDate deliberately left untouched.
        } else {
          const nextDue = nextDueFromRecurrence(parsed, previousDue, new Date());
          if (nextDue) {
            updates.status = "next";
            updates.dueDate = nextDue.toISOString();
            updates.completedAt = null;
            updates.archivedAt = null;
          }
          // nextDue === null → `until` reached; fall through to normal done.
        }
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

  // Human edits to Liaoran-touched fields auto-clear agentReviewedAt so the
  // Liaoran review banner stays visible until the user explicitly dismisses it.
  const agentReviewedAt = await resolveAgentReviewedAtUpdate(
    db,
    id,
    params,
    actor,
  );
  if (agentReviewedAt) updates.agentReviewedAt = agentReviewedAt;

  // Agent writes stamp the row into the To-review queue so the user
  // sees what changed. Previously only gtd-* runs did this from the
  // task_update tool wrapper; consolidating here covers every agent
  // entry point (task_update, task_assign, and anything else that
  // routes through this service with `actor: "agent"`).
  if (actor === "agent" && options.agentTaskId) {
    Object.assign(
      updates,
      agentReviewStamp(options.agentTaskId, updates.updatedAt as string),
    );
  }

  const taskWrite = {
    entity: "tasks",
    statement: db
      .update(schema.tasks)
      .set(updates)
      .where(eq(schema.tasks.id, id))
      .returning(),
  } as const;
  const rows =
    params.contexts === undefined
      ? await runEntityWrite(db, taskWrite)
      : await writeTaskWithContextLabels(
          db,
          id,
          normalizeContextsForStorage(params.contexts),
          taskWrite,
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
      statement: db
        .update(schema.tasks)
        .set({
          status: "archived",
          archivedAt: now,
          updatedAt: now,
        })
        .where(eq(schema.tasks.id, id))
        .returning(),
    });
    return row
      ? { action: "archived" as const, task: toWireTask(row) }
      : null;
  }

  const [row] = await runEntityWrite(db, {
    entity: "tasks",
    statement: db
      .update(schema.tasks)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(schema.tasks.id, id))
      .returning(),
  });
  return row
    ? { action: "deleted" as const, task: toWireTask(row) }
    : null;
}
