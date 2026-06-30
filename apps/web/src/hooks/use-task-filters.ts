import {
  OPEN_TASK_STATUSES,
  type Task,
  type TaskStatus,
  useLocalDbSelector,
} from "@liaoran/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import type { FilterKey } from "@/lib/task-filter-defs";
import {
  applyFilters,
  EMPTY_USER_FILTER_STATE,
  type FilterAxis,
  type LockedScope,
  type Priority,
  type UserFilterState,
  parseFilters,
  serializeFilters,
} from "@/lib/task-filters";
import {
  mergeTaskOverrides,
  useTaskOverridesStore,
} from "@/stores/task-overrides";

// Re-exported under the legacy name so the rest of the web app
// doesn't need to migrate; the canonical name now lives in
// @liaoran/shared next to the TaskStatus enum.
export const DEFAULT_OPEN_STATUSES = OPEN_TASK_STATUSES;

const SEARCH_DEBOUNCE_MS = 250;
const SET_KEY_SEPARATOR = "\u0000";
const UNSET_SET_KEY = "\u0001";

function sortedStringKey(
  values: readonly string[] | undefined,
  unsetKey = "",
): string {
  if (!values) return unsetKey;
  return [...values].sort().join(SET_KEY_SEPARATOR);
}

function stringSetFromKey<T extends string>(key: string): Set<T> {
  if (key === "") return new Set();
  return new Set(key.split(SET_KEY_SEPARATOR) as T[]);
}

function stringListFromKey<T extends string>(key: string): T[] {
  return key === "" ? [] : (key.split(SET_KEY_SEPARATOR) as T[]);
}

function sameStringSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const seen = new Set(a);
  for (const value of b) if (!seen.has(value)) return false;
  return true;
}

function sameFilterState(a: UserFilterState, b: UserFilterState): boolean {
  return (
    a.search === b.search &&
    sameStringSet(a.statuses, b.statuses) &&
    sameStringSet(a.priorities, b.priorities) &&
    sameStringSet(a.projectIds, b.projectIds) &&
    a.builtInFilterKey === b.builtInFilterKey &&
    a.labelName === b.labelName &&
    a.contextName === b.contextName &&
    sameStringSet(a.labels, b.labels) &&
    sameStringSet(a.contexts, b.contexts)
  );
}

export interface UseTaskFiltersOptions {
  tasks: Task[];
  projects: Array<{ id: string; name: string }>;
  /** Optional allow-lists for label / context URL params. */
  knownLabelNames?: string[];
  knownContextNames?: string[];
  lockedScope?: LockedScope;
  hiddenAxes?: FilterAxis[];
  defaults?: Partial<UserFilterState>;
}

export interface UseTaskFiltersResult {
  user: UserFilterState;
  setSearch: (s: string) => void;
  setStatuses: (s: TaskStatus[]) => void;
  setPriorities: (p: Priority[]) => void;
  setProjectIds: (p: string[]) => void;
  setBuiltInFilterKey: (k: FilterKey | null) => void;
  setLabelName: (name: string | null) => void;
  setContextName: (name: string | null) => void;
  setLabels: (labels: string[]) => void;
  setContexts: (contexts: string[]) => void;
  clearAll: () => void;
  isFiltered: boolean;
  filtered: Task[];
}

export function useTaskFilters(options: UseTaskFiltersOptions): UseTaskFiltersResult {
  const {
    tasks,
    projects,
    knownLabelNames: knownLabelNamesProp,
    knownContextNames: knownContextNamesProp,
    lockedScope,
    hiddenAxes,
    defaults: userDefaults,
  } = options;
  const [searchParams, setSearchParams] = useSearchParams();

  const defaults = useMemo<UserFilterState>(
    () => ({
      ...EMPTY_USER_FILTER_STATE,
      statuses: DEFAULT_OPEN_STATUSES,
      ...userDefaults,
    }),
    // userDefaults reference equality is fine; pages should pass stable objects.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(userDefaults)],
  );

  const hiddenAxesKey = sortedStringKey(hiddenAxes);
  const parsedHiddenAxes = useMemo(
    () => stringListFromKey<FilterAxis>(hiddenAxesKey),
    [hiddenAxesKey],
  );
  const projectIdsKey = sortedStringKey(projects.map((p) => p.id));
  const knownProjectIds = useMemo(
    () => stringSetFromKey<string>(projectIdsKey),
    [projectIdsKey],
  );
  const knownLabelNamesKey = sortedStringKey(knownLabelNamesProp, UNSET_SET_KEY);
  const knownLabelNames = useMemo(
    () =>
      knownLabelNamesKey === UNSET_SET_KEY
        ? undefined
        : stringSetFromKey<string>(knownLabelNamesKey),
    [knownLabelNamesKey],
  );
  const knownContextNamesKey = sortedStringKey(
    knownContextNamesProp,
    UNSET_SET_KEY,
  );
  const knownContextNames = useMemo(
    () =>
      knownContextNamesKey === UNSET_SET_KEY
        ? undefined
        : stringSetFromKey<string>(knownContextNamesKey),
    [knownContextNamesKey],
  );
  const projectsById = useMemo(() => {
    const m = new Map<string, { id: string; name: string }>();
    for (const p of projects) m.set(p.id, p);
    return m;
  }, [projects]);
  const sections = useLocalDbSelector((db) => db.listSections());
  const sectionsById = useMemo(() => {
    const m = new Map<string, { id: string; title: string }>();
    for (const section of sections) m.set(section.id, section);
    return m;
  }, [sections]);

  const searchParamString = searchParams.toString();
  const parsedFromUrl = useMemo(
    () =>
      parseFilters(new URLSearchParams(searchParamString), defaults, {
        knownProjectIds,
        hiddenAxes: parsedHiddenAxes,
        knownLabelNames,
        knownContextNames,
      }),
    [
      searchParamString,
      defaults,
      knownProjectIds,
      parsedHiddenAxes,
      knownLabelNames,
      knownContextNames,
    ],
  );
  const [state, setState] = useState<UserFilterState>(parsedFromUrl);
  const stateRef = useRef<UserFilterState>(state);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  // URL sync: write whenever state diverges from URL. Debounce search writes.
  // Uses the callback form of setSearchParams so debounced writes read the
  // live URL at flush time — otherwise a search keystroke could capture a
  // stale searchParams snapshot and clobber concurrent filter changes
  // (e.g. typing search then toggling Status within 250 ms).
  const writeUrl = useCallback(
    (next: UserFilterState) => {
      const params = serializeFilters(next, defaults, {
        knownProjectIds,
        hiddenAxes: parsedHiddenAxes,
      });
      setSearchParams(
        (prev) => {
          const merged = new URLSearchParams(prev);
          for (const owned of [
            "q",
            "status",
            "priority",
            "project",
            "filter",
            "label",
            "context",
          ]) {
            merged.delete(owned);
          }
          for (const [k, v] of params.entries()) merged.set(k, v);
          return merged;
        },
        { replace: true },
      );
    },
    [defaults, knownProjectIds, parsedHiddenAxes, setSearchParams],
  );

  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingDebounce = useRef<UserFilterState | null>(null);

  const cancelPendingSearchWrite = useCallback(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    pendingDebounce.current = null;
    searchTimer.current = null;
  }, []);

  useEffect(() => {
    if (sameFilterState(stateRef.current, parsedFromUrl)) return;
    cancelPendingSearchWrite();
    stateRef.current = parsedFromUrl;
    setState(parsedFromUrl);
  }, [cancelPendingSearchWrite, parsedFromUrl]);

  function commitNow(next: UserFilterState) {
    cancelPendingSearchWrite();
    stateRef.current = next;
    setState(next);
    writeUrl(next);
  }

  function commitImmediate(next: UserFilterState) {
    stateRef.current = next;
    setState(next);
    cancelPendingSearchWrite();
    pendingDebounce.current = next;
    searchTimer.current = setTimeout(() => {
      if (pendingDebounce.current) writeUrl(pendingDebounce.current);
      pendingDebounce.current = null;
      searchTimer.current = null;
    }, SEARCH_DEBOUNCE_MS);
  }

  useEffect(() => {
    return cancelPendingSearchWrite;
  }, [cancelPendingSearchWrite]);

  const setSearch = (s: string) => commitImmediate({ ...state, search: s });
  const setStatuses = (statuses: TaskStatus[]) => commitNow({ ...state, statuses });
  const setPriorities = (priorities: Priority[]) => commitNow({ ...state, priorities });
  const setProjectIds = (projectIds: string[]) => commitNow({ ...state, projectIds });
  const setBuiltInFilterKey = (k: FilterKey | null) =>
    commitNow({ ...state, builtInFilterKey: k });
  const setLabelName = (name: string | null) =>
    commitNow({ ...state, labelName: name, labels: [] });
  const setContextName = (name: string | null) =>
    commitNow({ ...state, contextName: name, contexts: [] });
  const setLabels = (labels: string[]) =>
    commitNow({ ...state, labelName: null, labels });
  const setContexts = (contexts: string[]) =>
    commitNow({ ...state, contextName: null, contexts });

  function clearAll() {
    commitNow(defaults);
  }

  // Optimistic overrides take priority over the live data — click
  // handlers stamp a patch into the store before firing the mutation,
  // so the visual response is decoupled from the network round-trip.
  const overrides = useTaskOverridesStore((s) => s.overrides);
  const effectiveTasks = useMemo(
    () => mergeTaskOverrides(tasks, overrides),
    [tasks, overrides],
  );
  const filtered = useMemo(
    () =>
      applyFilters(effectiveTasks, lockedScope ?? {}, state, new Date(), {
        projectsById,
        sectionsById,
      }),
    [effectiveTasks, lockedScope, state, projectsById, sectionsById],
  );

  const isFiltered = useMemo(
    () =>
      state.search !== defaults.search ||
      JSON.stringify(state.statuses.slice().sort()) !==
        JSON.stringify(defaults.statuses.slice().sort()) ||
      state.priorities.length !== defaults.priorities.length ||
      state.projectIds.length !== defaults.projectIds.length ||
      state.builtInFilterKey !== defaults.builtInFilterKey ||
      state.labelName !== defaults.labelName ||
      state.contextName !== defaults.contextName ||
      state.labels.length !== defaults.labels.length ||
      state.contexts.length !== defaults.contexts.length,
    [state, defaults],
  );

  return {
    user: state,
    setSearch,
    setStatuses,
    setPriorities,
    setProjectIds,
    setBuiltInFilterKey,
    setLabelName,
    setContextName,
    setLabels,
    setContexts,
    clearAll,
    isFiltered,
    filtered,
  };
}
