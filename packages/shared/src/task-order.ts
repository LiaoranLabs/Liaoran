import { getPositionBetween, POSITION_GAP } from "./constants.ts";
import type { Task } from "./schemas/index.ts";
import { FILTER_NONE_ID } from "./task-filter-predicates.ts";
import { projectIdsToCreateProject } from "./task-filters.ts";

type TaskOrderFields = Pick<Task, "id" | "createdAt" | "dueDate">;
type ManualOrderFields = TaskOrderFields & Pick<Task, "orderNums">;

export const taskOrderScope = {
  status(status: Task["status"]): string {
    return `status:${status}`;
  },
  today(): string {
    return "today";
  },
  filter(key: string): string {
    return `filter:${key}`;
  },
  label(name: string): string {
    return `label:${name}`;
  },
  projectList(projectId: string): string {
    return `project:${projectId}:list`;
  },
  projectKanban(projectId: string, sectionId: string | null): string {
    return `project:${projectId}:kanban:${sectionId ?? "unsorted"}`;
  },
  calendarDay(iso: string): string {
    return `calendar:day:${iso}`;
  },
  filterState(): string {
    return "filters";
  },
};

// Mirrors `formatLocalDate` in ./util/date but kept local: importing it (a
// value import) needs a `.ts` extension for the strip-types test loader, which
// the web tsconfig rejects (TS5097) — same tradeoff as this file's other local
// helpers. Must stay identical to formatLocalDate so the scope isos line up.
function localDateIso(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Order scope for a Today-list bucket. The "today" bucket reuses the calendar's
 * `calendar:day:<todayIso>` scope — a task due today lives in both the Today
 * list and the calendar's today column, so they share one order instead of a
 * redundant `today:today`. "Overdue" spans many past days, so it keeps its own
 * combined `today:overdue` scope. Shared by the web and mobile Today lists.
 */
export function todayBucketOrderScope(
  bucket: "overdue" | "today",
  now?: Date,
): string {
  if (bucket === "overdue") return `${taskOrderScope.today()}:overdue`;
  return taskOrderScope.calendarDay(localDateIso(now ?? new Date()));
}

/**
 * Manual-order scope for an ad-hoc filter list (web's filters page, mobile's
 * Tasks tab). Rows share the tightest scope the filter narrows to:
 *   - single project + single section → that kanban column's order
 *     (`project:<id>:kanban:<section>`), so reordering matches the board;
 *   - single project → that project's list order (`project:<id>:list`);
 *   - otherwise → the one `filters` scope.
 * The status axis never changes the scope. `FILTER_NONE_ID` sections map to the
 * "unsorted" kanban column (`sectionId === null`).
 */
export function taskOrderScopeForFilters(
  projectIds: readonly string[],
  sectionIds: readonly string[] = [],
): string {
  const projectId = projectIdsToCreateProject(projectIds);
  if (!projectId) return taskOrderScope.filterState();
  if (sectionIds.length === 1) {
    const [sectionId] = sectionIds;
    return taskOrderScope.projectKanban(
      projectId,
      sectionId === FILTER_NONE_ID ? null : sectionId,
    );
  }
  return taskOrderScope.projectList(projectId);
}

/**
 * orderNums for a brand-new task so it lands FIRST in every list surface
 * it will appear on (inbox/status list, Tasks-tab filters list, its
 * calendar day / Today bucket, its project list and kanban column).
 *
 * Never-dragged tasks sort by a date-derived synthetic key that is always
 * >= POSITION_GAP, and dragged tasks hold explicit scoped orders — so
 * "first" means beating the smaller of POSITION_GAP and every explicit
 * order already written for the scope. Passing all tasks (not just the
 * scope's current members) only makes the value smaller, never wrong.
 *
 * Single-membership scope keys (status, calendar day, project list /
 * kanban) are pruned by the superseded-family cleanup when the task moves
 * on; only the multi-membership `filters` key persists.
 */
export function newTaskFirstOrderNums(
  existingTasks: readonly Pick<Task, "orderNums">[],
  fields: Pick<Task, "status" | "dueDate" | "projectId" | "sectionId">,
): Record<string, number> {
  const scopes = new Set<string>([
    taskOrderScope.status(fields.status),
    taskOrderScope.filterState(),
  ]);
  if (fields.dueDate) {
    scopes.add(taskOrderScope.calendarDay(localDateIso(new Date(fields.dueDate))));
  }
  if (fields.projectId) {
    scopes.add(taskOrderScope.projectList(fields.projectId));
    scopes.add(
      taskOrderScope.projectKanban(fields.projectId, fields.sectionId ?? null),
    );
  }
  const orderNums: Record<string, number> = {};
  for (const scope of scopes) {
    let min = POSITION_GAP;
    for (const task of existingTasks) {
      const value = taskOrderValue(task, scope);
      if (value !== null && value < min) min = value;
    }
    orderNums[scope] = getPositionBetween(null, min);
  }
  return orderNums;
}

export function taskOrderValue(
  task: Pick<Task, "orderNums">,
  scope: string,
): number | null {
  const scoped = task.orderNums?.[scope];
  if (typeof scoped === "number" && Number.isFinite(scoped)) return scoped;
  return null;
}

// Scope families where a task holds exactly one key at a time, so writing one
// member makes the others stale (a task is on one calendar day, in one today
// bucket, has one status, one project list, one kanban section). Returns a
// stable family id, or null for multi-membership scopes (`filters`, `filter:*`,
// `label:*`, plain `today`) which are kept as-is.
function orderScopeFamily(scope: string): string | null {
  // `today:today` is the legacy alias for "due today" — same family as the
  // calendar's current-day scope, so a calendar-day write supersedes it. (The
  // Today list now writes calendar:day:<todayIso> for that bucket directly; see
  // todayBucketOrderScope.) `today:overdue` is a lone singular scope — it never
  // accumulates, so it needs no family.
  if (scope === "today:today" || scope.startsWith("calendar:day:")) {
    return "calendar-day";
  }
  if (scope.startsWith("status:")) return "status";
  if (/^project:[^:]+:kanban:/.test(scope)) return "kanban";
  if (/^project:[^:]+:list$/.test(scope)) return "project-list";
  return null;
}

/**
 * Given the order-scope keys already present and the keys a write is setting,
 * return the present keys that are now superseded: same single-membership
 * family as a written key, but not themselves written. Used to prune the
 * accumulated `orderNums` map so a task doesn't keep an order for every calendar
 * day / status / section it ever touched. Shared by the client write patch
 * ({@link taskOrderPatch}) and the server-side merge so both agree on what to
 * drop; cleanup happens lazily the next time a task is reordered in that family.
 */
export function supersededOrderScopeKeys(
  presentKeys: Iterable<string>,
  writtenKeys: Iterable<string>,
): string[] {
  const written = new Set(writtenKeys);
  const writtenFamilies = new Set<string>();
  for (const key of written) {
    const family = orderScopeFamily(key);
    if (family) writtenFamilies.add(family);
  }
  if (writtenFamilies.size === 0) return [];
  const stale: string[] = [];
  for (const key of presentKeys) {
    if (written.has(key)) continue;
    const family = orderScopeFamily(key);
    if (family && writtenFamilies.has(family)) stale.push(key);
  }
  return stale;
}

export function taskOrderPatch(
  task: Pick<Task, "orderNums">,
  scope: string,
  orderNum: number,
): Pick<Task, "orderNums"> {
  const orderNums = { ...(task.orderNums ?? {}) };
  if (scope === "filters") {
    for (const key of Object.keys(orderNums)) {
      if (key.startsWith("filters:")) delete orderNums[key];
    }
  }
  orderNums[scope] = orderNum;
  // Drop keys this write supersedes (stale calendar days, the other today
  // bucket, an old status/section) so the map doesn't grow without bound.
  for (const key of supersededOrderScopeKeys(Object.keys(orderNums), [scope])) {
    delete orderNums[key];
  }
  return { orderNums };
}

/**
 * Sort task-list rows so explicit scoped order values interleave correctly
 * with never-dragged tasks.
 *
 * Each task gets a numeric key on the same scale: explicit order in the
 * requested scope if set, otherwise a synthetic key derived from its position
 * in the date-desc sort (`(date_index + 1) * POSITION_GAP`).
 */
export function sortTasksByManualOrder<T extends ManualOrderFields>(
  tasks: readonly T[],
  scope: string,
): T[] {
  return keyedTasksByManualOrder(tasks, scope).map((k) => k.task);
}

export interface KeyedTask<T extends ManualOrderFields> {
  task: T;
  /** Effective sort key: scoped order value or date-derived synthetic. */
  key: number;
}

/**
 * Same sort as `sortTasksByManualOrder` but exposes each task's effective key.
 * Drag-end uses these keys when computing a new scoped order value.
 */
export function keyedTasksByManualOrder<T extends ManualOrderFields>(
  tasks: readonly T[],
  scope: string,
): Array<KeyedTask<T>> {
  const byDate = sortTasksByDueOrCreatedDesc(tasks);
  const keyed: Array<KeyedTask<T>> = byDate.map((task, idx) => ({
    task,
    key: taskOrderValue(task, scope) ?? (idx + 1) * POSITION_GAP,
  }));
  return keyed.sort((a, b) => {
    if (a.key !== b.key) return a.key - b.key;
    return (
      (timeValue(b.task.createdAt) ?? -Infinity) -
      (timeValue(a.task.createdAt) ?? -Infinity)
    );
  });
}

export interface TaskManualReorder {
  taskId: string;
  /** The new scoped order value that was written. */
  orderNum: number;
  /** Patch to persist (full orderNums map with `scope` set to `orderNum`). */
  patch: Pick<Task, "orderNums">;
}

/**
 * Compute the manual-order write for a task that has just moved to a new slot.
 * `ordered` is the list in its final (post-move) order and `movedId` is the
 * task that moved.
 *
 * Neighbor keys come from `keyedTasksByManualOrder` (real scoped order, or the
 * date-derived synthetic for never-dragged tasks), so the task lands between
 * its new neighbors' effective positions without rewriting anyone else's
 * order. Returns `null` when the task is absent or the new value equals its
 * existing scoped order (a no-op).
 *
 * Web drag-end and mobile drag-to-reorder both build the reordered list for
 * their optimistic preview and pass it here, so both write identically.
 */
export function reorderTaskOrderWrite<T extends ManualOrderFields>(
  ordered: readonly T[],
  movedId: string,
  scope: string,
): TaskManualReorder | null {
  const index = ordered.findIndex((task) => task.id === movedId);
  if (index < 0) return null;
  const moved = ordered[index];
  if (!moved) return null;

  const keyById = new Map<string, number>();
  for (const keyed of keyedTasksByManualOrder(ordered, scope)) {
    keyById.set(keyed.task.id, keyed.key);
  }

  const before = ordered[index - 1];
  const after = ordered[index + 1];
  const beforeKey = before ? (keyById.get(before.id) ?? null) : null;
  const afterKey = after ? (keyById.get(after.id) ?? null) : null;
  // No-op when the task's explicit order already places it between its
  // new neighbors (e.g. dropped back where it was) — no write needed.
  const current = taskOrderValue(moved, scope);
  if (
    current !== null &&
    (beforeKey === null || beforeKey < current) &&
    (afterKey === null || current < afterKey)
  ) {
    return null;
  }
  const orderNum = getPositionBetween(beforeKey, afterKey);
  if (orderNum === current) return null;

  return { taskId: moved.id, orderNum, patch: taskOrderPatch(moved, scope, orderNum) };
}

function timeValue(value: Date | string | null | undefined): number | null {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

export function sortTasksByDueOrCreatedDesc<T extends TaskOrderFields>(
  tasks: readonly T[],
): T[] {
  return [...tasks].sort((a, b) => {
    const aDue = timeValue(a.dueDate);
    const bDue = timeValue(b.dueDate);
    if (aDue !== null || bDue !== null) {
      if (aDue === null) return 1;
      if (bDue === null) return -1;
      const dueDiff = bDue - aDue;
      if (dueDiff !== 0) return dueDiff;
    }

    const createdDiff = (timeValue(b.createdAt) ?? -Infinity) -
      (timeValue(a.createdAt) ?? -Infinity);
    if (createdDiff !== 0) return createdDiff;

    return a.id.localeCompare(b.id);
  });
}
