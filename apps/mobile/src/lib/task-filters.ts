import {
  FILTER_NONE_ID,
  matchesSectionFilter,
  shouldShowSectionFilter,
  OPEN_TASK_STATUSES,
  isTerminalStatus,
  taskMatchesSearch,
  type Task,
  type TaskPriority,
  type TaskSearchOptions,
  type TaskSortKey,
  type TaskStatus,
} from "@liaoran/shared";
import { filterLabelsByKind } from "@liaoran/shared/util/label-kind";
import type { TranslationKey } from "../locales";
import { normalizeTaskContexts } from "./normalize-task-contexts";

export type { TaskSortKey } from "@liaoran/shared";

// Single-project value used only when pre-filling create routes.
export type ProjectFilterValue = string | null | undefined;
// Multi-project filter selection. Empty means "Any project"; "none"
// matches tasks without a project, mirroring web's filter model.
export type ProjectFilterSelection = string[];
export type SectionFilterSelection = string[];
export type EnergyLevel = NonNullable<Task["energyLevel"]>;

export interface TaskFilters {
  statuses: TaskStatus[];
  projectIds: ProjectFilterSelection;
  sectionIds: SectionFilterSelection;
  priorities: TaskPriority[];
  energyLevels: EnergyLevel[];
  contexts: string[];
  labels: string[];
  search: string;
  sortKeys: TaskSortKey[];
}

// Default filter explicitly lists the "open" statuses; an empty
// array means "no status filter at all" (matches everything including
// Done/Archived). Canonical list lives in @liaoran/shared so web and
// mobile can't drift.
export const DEFAULT_OPEN_STATUSES = OPEN_TASK_STATUSES;

export const DEFAULT_TASK_FILTERS: TaskFilters = {
  statuses: DEFAULT_OPEN_STATUSES,
  projectIds: [],
  sectionIds: [],
  priorities: [],
  energyLevels: [],
  contexts: [],
  labels: [],
  search: "",
  sortKeys: [],
};

export const STATUS_OPTIONS: TaskStatus[] = [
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

export interface PriorityOption {
  value: TaskPriority;
  label: string;
  labelKey: TranslationKey;
}

export const PRIORITY_OPTIONS: PriorityOption[] = [
  { value: "low", label: "Low", labelKey: "task.priority.low" },
  { value: "medium", label: "Medium", labelKey: "task.priority.medium" },
  { value: "high", label: "High", labelKey: "task.priority.high" },
  { value: "urgent", label: "Urgent", labelKey: "task.priority.urgent" },
];

export interface EnergyOption {
  value: EnergyLevel;
  label: string;
  labelKey: TranslationKey;
}

export const ENERGY_OPTIONS: EnergyOption[] = [
  { value: "low", label: "Low", labelKey: "task.energy.low" },
  { value: "medium", label: "Medium", labelKey: "task.energy.medium" },
  { value: "high", label: "High", labelKey: "task.energy.high" },
];

export function sameStatuses(a: TaskStatus[], b: TaskStatus[]): boolean {
  if (a.length !== b.length) return false;
  const setB = new Set(b);
  return a.every((s) => setB.has(s));
}

export function matchesStatus(task: Task, statuses: TaskStatus[]): boolean {
  // Empty array = no status filter at all (matches every task,
  // including Done/Archived). Matches web's applyFilters convention.
  if (statuses.length === 0) return true;
  return statuses.includes(task.status);
}

export function isOverdueEligibleTask(task: Pick<Task, "status">): boolean {
  return !isTerminalStatus(task.status);
}

export function matchesProjects(
  task: Task,
  projectIds: ProjectFilterSelection,
): boolean {
  if (projectIds.length === 0) return true;
  if (!task.projectId) return projectIds.includes(FILTER_NONE_ID);
  return projectIds.includes(task.projectId);
}

export function projectIdsToCreateProject(
  projectIds: ProjectFilterSelection,
): ProjectFilterValue {
  return projectIds.length === 1 && projectIds[0] !== FILTER_NONE_ID
    ? projectIds[0]
    : undefined;
}

export function matchesPriority(
  task: Task,
  priorities: TaskPriority[],
): boolean {
  if (priorities.length === 0) return true;
  return task.priority != null && priorities.includes(task.priority);
}

export function matchesEnergy(
  task: Task,
  energyLevels: EnergyLevel[],
): boolean {
  if (energyLevels.length === 0) return true;
  return task.energyLevel != null && energyLevels.includes(task.energyLevel);
}

export function matchesContexts(task: Task, contexts: string[]): boolean {
  if (contexts.length === 0) return true;
  const taskContexts = new Set(
    normalizeTaskContexts(task.contexts).map((name) => name.toLowerCase()),
  );
  return contexts.some((name) => taskContexts.has(name.toLowerCase()));
}

export function matchesLabels(task: Task, labels: string[]): boolean {
  if (labels.length === 0) return true;
  const taskLabels = new Set(
    filterLabelsByKind(task.labels, "label").map((label) =>
      label.name.toLowerCase(),
    ),
  );
  return labels.some((name) => taskLabels.has(name.toLowerCase()));
}

export function matchesSearch(
  task: Task,
  q: string,
  options: TaskSearchOptions = {},
): boolean {
  return taskMatchesSearch(task, q, options);
}

export function matchesAllFilters(
  task: Task,
  f: TaskFilters,
  options: TaskSearchOptions = {},
): boolean {
  return (
    matchesStatus(task, f.statuses) &&
    matchesProjects(task, f.projectIds) &&
    matchesSectionFilter(task, f.sectionIds, f.projectIds) &&
    matchesPriority(task, f.priorities) &&
    matchesEnergy(task, f.energyLevels) &&
    matchesContexts(task, f.contexts) &&
    matchesLabels(task, f.labels) &&
    matchesSearch(task, f.search, options)
  );
}

export function isDefaultFilters(f: TaskFilters): boolean {
  return (
    sameStatuses(f.statuses, DEFAULT_OPEN_STATUSES) &&
    f.projectIds.length === 0 &&
    (f.sectionIds.length === 0 || !shouldShowSectionFilter(f.projectIds)) &&
    f.priorities.length === 0 &&
    f.energyLevels.length === 0 &&
    f.contexts.length === 0 &&
    f.labels.length === 0 &&
    f.search.length === 0 &&
    f.sortKeys.length === 0
  );
}
