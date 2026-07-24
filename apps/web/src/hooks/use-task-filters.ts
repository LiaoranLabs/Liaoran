import {
  applyTaskFilterState,
  DEFAULT_TASK_FILTER_STATE,
  type Task,
  type TaskFilterState,
  type TaskStatus,
  useLocalDbSelector,
} from "@liaoran/shared";
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { useAgents } from "@/hooks/use-agents";
import { hasSameItems } from "@/components/filters/multi-check-filter.helpers";
import type { LockedScope, Priority } from "@/lib/task-filters";
import type { TaskSortKey } from "@/lib/task-sort";
import {
  getFilters,
  resetFilters,
  setFilters,
  subscribeFilters,
} from "@/stores/task-filter-store";
import {
  mergeTaskOverrides,
  useTaskOverridesStore,
} from "@/stores/task-overrides";

export interface UseTaskFiltersOptions {
  /** Store key — pages filter independently (product decision), so
   * each page/page-instance passes its own identity. */
  pageKey: string;
  tasks: Task[];
  lockedScope?: LockedScope;
  defaults?: Partial<TaskFilterState>;
}

export interface UseTaskFiltersResult {
  user: TaskFilterState;
  /** The page's resolved defaults — what clearAll restores and what the
   * toolbar's "Default" status affordance targets. */
  defaults: TaskFilterState;
  setSearch: (s: string) => void;
  setStatuses: (s: TaskStatus[]) => void;
  setPriorities: (p: Priority[]) => void;
  setProjectIds: (p: string[]) => void;
  setAssigneeIds: (a: string[]) => void;
  setEnergyLevels: (e: TaskFilterState["energyLevels"]) => void;
  setLabels: (labels: string[]) => void;
  setContexts: (contexts: string[]) => void;
  setSectionIds: (sectionIds: string[]) => void;
  setSortKeys: (sortKeys: TaskSortKey[]) => void;
  /** Runnable agents, for the assignee filter control. */
  agents: Array<{ id: string; name: string }>;
  /** Projects, for the project filter control. */
  projects: Array<{ id: string; name: string }>;
  clearAll: () => void;
  isFiltered: boolean;
  filtered: Task[];
}

export function useTaskFilters(
  options: UseTaskFiltersOptions,
): UseTaskFiltersResult {
  const { pageKey, tasks, defaults: userDefaults } = options;

  const defaults = useMemo<TaskFilterState>(
    () => ({ ...DEFAULT_TASK_FILTER_STATE, ...userDefaults }),
    // Compare by content; pages may pass fresh object literals.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(userDefaults)],
  );

  // Stabilize by field values — pages pass fresh scope literals per render,
  // and an identity-keyed dep would refilter the full list on every render.
  const scope = options.lockedScope;
  const lockedScope = useMemo<LockedScope>(
    () => scope ?? {},
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      scope?.builtInFilterKey,
      scope?.labelName,
      scope?.contextName,
      scope?.projectId,
      scope?.dueDateBefore,
    ],
  );

  const subscribe = useCallback(
    (fn: () => void) => subscribeFilters(pageKey, fn),
    [pageKey],
  );
  const getSnapshot = useCallback(
    () => getFilters(pageKey, defaults),
    [pageKey, defaults],
  );
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const commit = useCallback(
    (patch: Partial<TaskFilterState>) =>
      setFilters(pageKey, defaults, (prev) => ({ ...prev, ...patch })),
    [pageKey, defaults],
  );

  const agentsQuery = useAgents();
  const agents = useMemo(
    () => (agentsQuery.data ?? []).map((a) => ({ id: a.id, name: a.name })),
    [agentsQuery.data],
  );

  const projects = useLocalDbSelector((db) => db.listProjects());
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
      applyTaskFilterState(effectiveTasks, lockedScope, state, new Date(), {
        projectsById,
        sectionsById,
      }),
    [effectiveTasks, lockedScope, state, projectsById, sectionsById],
  );

  const isFiltered = useMemo(
    () =>
      state.search !== defaults.search ||
      !hasSameItems(state.statuses, defaults.statuses) ||
      !hasSameItems(state.priorities, defaults.priorities) ||
      !hasSameItems(state.projectIds, defaults.projectIds) ||
      !hasSameItems(state.sectionIds, defaults.sectionIds) ||
      !hasSameItems(state.assigneeIds, defaults.assigneeIds) ||
      !hasSameItems(state.energyLevels, defaults.energyLevels) ||
      !hasSameItems(state.labels, defaults.labels) ||
      !hasSameItems(state.contexts, defaults.contexts),
    [state, defaults],
  );

  return {
    user: state,
    defaults,
    setSearch: (search) => commit({ search }),
    setStatuses: (statuses) => commit({ statuses }),
    setPriorities: (priorities) => commit({ priorities }),
    setProjectIds: (projectIds) => commit({ projectIds }),
    setAssigneeIds: (assigneeIds) => commit({ assigneeIds }),
    setEnergyLevels: (energyLevels) => commit({ energyLevels }),
    setLabels: (labels) => commit({ labels }),
    setContexts: (contexts) => commit({ contexts }),
    setSectionIds: (sectionIds) => commit({ sectionIds }),
    setSortKeys: (sortKeys) => commit({ sortKeys }),
    agents,
    projects,
    clearAll: () => resetFilters(pageKey),
    isFiltered,
    filtered,
  };
}
