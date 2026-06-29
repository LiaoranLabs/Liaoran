import {
  FILTER_NONE_ID,
  isKnownTaskFilterKey,
  type LockedTaskFilterScope,
  type TaskFilterAxis,
  type TaskFilterPriority,
  type TaskStatus,
  type UserTaskFilterState,
} from "@liaoran/shared";

export {
  EMPTY_USER_TASK_FILTER_STATE as EMPTY_USER_FILTER_STATE,
  applyTaskFilters as applyFilters,
  groupOverdueVsToday,
} from "@liaoran/shared";

export type Priority = TaskFilterPriority;
export type FilterAxis = TaskFilterAxis;
export type LockedScope = LockedTaskFilterScope;
export type UserFilterState = UserTaskFilterState;

const STATUS_VALUES: TaskStatus[] = [
  "inbox",
  "next",
  "in_progress",
  "waiting",
  "blocked",
  "someday",
  "reference",
  "done",
  "archived",
];

const PRIORITY_VALUES: Priority[] = ["urgent", "high", "medium", "low"];

export interface SerializeOptions {
  knownProjectIds: Set<string>;
  hiddenAxes?: FilterAxis[];
}

function sameSet<T>(a: T[], b: T[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  for (const item of b) if (!setA.has(item)) return false;
  return true;
}

export function serializeFilters(
  state: UserFilterState,
  defaults: UserFilterState,
  options: SerializeOptions,
): URLSearchParams {
  const params = new URLSearchParams();
  const hidden = new Set(options.hiddenAxes ?? []);

  if (!hidden.has("search") && state.search !== defaults.search && state.search !== "") {
    params.set("q", state.search);
  }
  if (!hidden.has("status") && !sameSet(state.statuses, defaults.statuses)) {
    if (state.statuses.length > 0) {
      params.set("status", state.statuses.slice().sort().join(","));
    } else {
      params.set("status", "");
    }
  }
  if (!hidden.has("priority") && !sameSet(state.priorities, defaults.priorities)) {
    if (state.priorities.length > 0) {
      const ordered = state.priorities
        .slice()
        .sort((a, b) => PRIORITY_VALUES.indexOf(a) - PRIORITY_VALUES.indexOf(b));
      params.set("priority", ordered.join(","));
    }
  }
  if (!hidden.has("project") && !sameSet(state.projectIds, defaults.projectIds)) {
    if (state.projectIds.length > 0) {
      params.set("project", state.projectIds.slice().sort().join(","));
    }
  }
  if (state.builtInFilterKey && state.builtInFilterKey !== defaults.builtInFilterKey) {
    params.set("filter", state.builtInFilterKey);
  }
  if (!hidden.has("label") && !sameSet(state.labels, defaults.labels)) {
    if (state.labels.length > 0) {
      params.set("label", state.labels.slice().sort().join(","));
    }
  }
  if (!hidden.has("context") && !sameSet(state.contexts, defaults.contexts)) {
    if (state.contexts.length > 0) {
      params.set("context", state.contexts.slice().sort().join(","));
    }
  }
  return params;
}

export interface ParseOptions {
  knownProjectIds: Set<string>;
  hiddenAxes?: FilterAxis[];
  knownLabelNames?: Set<string>;
  knownContextNames?: Set<string>;
}

function intoSet<T extends string>(raw: string | null, allowed: ReadonlySet<T>): T[] {
  if (!raw) return [];
  const seen = new Set<T>();
  for (const tok of raw.split(",")) {
    const trimmed = tok.trim() as T;
    if (allowed.has(trimmed)) seen.add(trimmed);
  }
  return Array.from(seen);
}

export function parseFilters(
  params: URLSearchParams,
  defaults: UserFilterState,
  options: ParseOptions,
): UserFilterState {
  const hidden = new Set(options.hiddenAxes ?? []);
  const statusAllowed = new Set(STATUS_VALUES);
  const priorityAllowed = new Set(PRIORITY_VALUES);

  const search = !hidden.has("search") ? params.get("q") ?? defaults.search : defaults.search;

  const statusRaw = !hidden.has("status") ? params.get("status") : null;
  const statuses =
    statusRaw === null
      ? defaults.statuses
      : statusRaw === ""
        ? []
        : intoSet<TaskStatus>(statusRaw, statusAllowed);

  const priorityRaw = !hidden.has("priority") ? params.get("priority") : null;
  const priorities =
    priorityRaw === null
      ? defaults.priorities
      : intoSet<Priority>(priorityRaw, priorityAllowed);

  const projectRaw = !hidden.has("project") ? params.get("project") : null;
  const projectAllowed = new Set<string>([FILTER_NONE_ID, ...options.knownProjectIds]);
  const projectIds =
    projectRaw === null
      ? defaults.projectIds
      : intoSet<string>(projectRaw, projectAllowed);

  const filterRaw = params.get("filter");
  const builtInFilterKey =
    filterRaw && isKnownTaskFilterKey(filterRaw)
      ? filterRaw
      : defaults.builtInFilterKey;

  const labelRaw = !hidden.has("label") ? params.get("label") : null;
  const labels =
    labelRaw === null
      ? defaults.labels
      : options.knownLabelNames
        ? intoSet<string>(labelRaw, options.knownLabelNames)
        : labelRaw.split(",").map((s) => s.trim()).filter(Boolean);

  const contextRaw = !hidden.has("context") ? params.get("context") : null;
  const contexts =
    contextRaw === null
      ? defaults.contexts
      : options.knownContextNames
        ? intoSet<string>(contextRaw, options.knownContextNames)
        : contextRaw.split(",").map((s) => s.trim()).filter(Boolean);

  return {
    search,
    statuses,
    priorities,
    projectIds,
    builtInFilterKey,
    labelName: defaults.labelName,
    contextName: defaults.contextName,
    labels,
    contexts,
  };
}
