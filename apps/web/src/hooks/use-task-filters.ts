import {
  applyTaskFilterState,
  DEFAULT_TASK_FILTER_STATE,
  ownerFiltersForSpace,
  type Task,
  type TaskFilterState,
  type TaskOwnerFilterSelection,
  type TaskStatus,
  useLocalDbSelector,
} from "@liaoran/shared";
import { useCallback, useMemo, useSyncExternalStore } from "react";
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
import { useAgents } from "@/hooks/use-agents";
import { useCurrentSpace } from "@/hooks/use-spaces";
import { useProtectedSession } from "@/lib/session-context";
import { getRequestSpaceId } from "@/lib/space-session";
import { taskFilterScopeKey } from "@/lib/task-owner-filter";

export interface UseTaskFiltersOptions {
  pageKey: string;
  tasks: Task[];
  lockedScope?: LockedScope;
  defaults?: Partial<TaskFilterState>;
}

export interface UseTaskFiltersResult {
  user: TaskFilterState;

  defaults: TaskFilterState;
  setSearch: (s: string) => void;
  setStatuses: (s: TaskStatus[]) => void;
  setPriorities: (p: Priority[]) => void;
  setProjectIds: (p: string[]) => void;
  setOwner: (owner: TaskOwnerFilterSelection) => void;
  setEnergyLevels: (e: TaskFilterState["energyLevels"]) => void;
  setLabels: (labels: string[]) => void;
  setContexts: (contexts: string[]) => void;
  setSectionIds: (sectionIds: string[]) => void;
  setSortKeys: (sortKeys: TaskSortKey[]) => void;
  showOnlyStatus: (status: TaskStatus) => void;

  projects: Array<{ id: string; name: string }>;
  clearAll: () => void;
  isFiltered: boolean;
  filtered: Task[];
}

export function useTaskFilters(
  options: UseTaskFiltersOptions,
): UseTaskFiltersResult {
  const { pageKey, tasks, defaults: userDefaults } = options;
  const { isOrganization } = useCurrentSpace();
  const { user } = useProtectedSession();
  const storageKey = taskFilterScopeKey(
    user.id,
    getRequestSpaceId() ?? user.id,
    pageKey,
  );

  const defaults = useMemo<TaskFilterState>(
    () => ({
      ...DEFAULT_TASK_FILTER_STATE,
      ...userDefaults,
      owner: ownerFiltersForSpace(
        userDefaults?.owner ?? DEFAULT_TASK_FILTER_STATE.owner,
        isOrganization,
      ),
    }),

    [JSON.stringify(userDefaults), isOrganization],
  );

  const scope = options.lockedScope;
  const lockedScope = useMemo<LockedScope>(
    () => scope ?? {},
    [
      scope?.builtInFilterKey,
      scope?.labelName,
      scope?.contextName,
      scope?.projectId,
      scope?.dueDateBefore,
    ],
  );

  const subscribe = useCallback(
    (fn: () => void) => subscribeFilters(storageKey, fn),
    [storageKey],
  );
  const getSnapshot = useCallback(
    () => getFilters(storageKey, defaults),
    [storageKey, defaults],
  );
  const storedState = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const state = useMemo(() => {
    const owner = ownerFiltersForSpace(storedState.owner, isOrganization);
    return { ...storedState, owner };
  }, [storedState, isOrganization]);

  const commit = useCallback(
    (patch: Partial<TaskFilterState>) =>
      setFilters(storageKey, defaults, (prev) => ({
        ...prev,
        ...patch,
        owner: ownerFiltersForSpace(patch.owner ?? prev.owner, isOrganization),
      })),
    [storageKey, defaults, isOrganization],
  );

  const showOnlyStatus = useCallback(
    (status: TaskStatus) =>
      setFilters(storageKey, defaults, { ...defaults, statuses: [status] }),
    [storageKey, defaults],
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
  const { data: ownerAgents } = useAgents();
  const currentUserId = isOrganization ? user.id : undefined;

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
        agents: ownerAgents,
        currentUserId,
      }),
    [
      effectiveTasks,
      lockedScope,
      state,
      projectsById,
      sectionsById,
      ownerAgents,
      currentUserId,
    ],
  );

  const isFiltered = useMemo(
    () =>
      state.search !== defaults.search ||
      !hasSameItems(state.statuses, defaults.statuses) ||
      !hasSameItems(state.priorities, defaults.priorities) ||
      !hasSameItems(state.projectIds, defaults.projectIds) ||
      !hasSameItems(state.sectionIds, defaults.sectionIds) ||
      !hasSameItems(
        ownerFiltersForSpace(state.owner, isOrganization),
        ownerFiltersForSpace(defaults.owner, isOrganization),
      ) ||
      !hasSameItems(state.energyLevels, defaults.energyLevels) ||
      !hasSameItems(state.labels, defaults.labels) ||
      !hasSameItems(state.contexts, defaults.contexts),
    [state, defaults, isOrganization],
  );

  return {
    user: state,
    defaults,
    setSearch: (search) => commit({ search }),
    setStatuses: (statuses) => commit({ statuses }),
    setPriorities: (priorities) => commit({ priorities }),
    setProjectIds: (projectIds) => commit({ projectIds }),
    setOwner: (owner) => commit({ owner }),
    setEnergyLevels: (energyLevels) => commit({ energyLevels }),
    setLabels: (labels) => commit({ labels }),
    setContexts: (contexts) => commit({ contexts }),
    setSectionIds: (sectionIds) => commit({ sectionIds }),
    setSortKeys: (sortKeys) => commit({ sortKeys }),
    showOnlyStatus,
    projects,
    clearAll: () => resetFilters(storageKey),
    isFiltered,
    filtered,
  };
}
