import {
  DEFAULT_MOBILE_TASK_FILTERS,
  DEFAULT_OPEN_TASK_STATUSES,
  matchesAllTaskFilters,
  matchesTaskAssignees,
  matchesTaskContexts,
  matchesTaskEnergy,
  matchesTaskLabels,
  matchesTaskPriority,
  matchesTaskProjects,
  matchesTaskSearch,
  matchesTaskStatus,
  isOverdueEligibleTask,
  projectIdsToCreateProject,
  sameTaskStatuses,
  isDefaultMobileTaskFilters,
  type MobileTaskFilterState,
  type ProjectFilterSelection,
  type ProjectFilterValue,
  type SectionFilterSelection,
  type TaskFilterEnergyLevel,
  type TaskPriority,
  type TaskSortKey,
  type TaskStatus,
} from "@liaoran/shared";
import type { TranslationKey } from "../locales";

export type { TaskSortKey } from "@liaoran/shared";
export type TaskFilters = MobileTaskFilterState;
export type {
  ProjectFilterValue,
  ProjectFilterSelection,
  SectionFilterSelection,
};
export type EnergyLevel = TaskFilterEnergyLevel;

export const DEFAULT_OPEN_STATUSES = DEFAULT_OPEN_TASK_STATUSES;
export const DEFAULT_TASK_FILTERS: TaskFilters = DEFAULT_MOBILE_TASK_FILTERS;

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

export const sameStatuses = sameTaskStatuses;
export const matchesStatus = matchesTaskStatus;
export const matchesProjects = matchesTaskProjects;
export const matchesPriority = matchesTaskPriority;
export const matchesAssignees = matchesTaskAssignees;
export const matchesEnergy = matchesTaskEnergy;
export const matchesContexts = matchesTaskContexts;
export const matchesLabels = matchesTaskLabels;
export const matchesSearch = matchesTaskSearch;
export const matchesAllFilters = matchesAllTaskFilters;
export const isDefaultFilters = isDefaultMobileTaskFilters;
export { isOverdueEligibleTask, projectIdsToCreateProject };
