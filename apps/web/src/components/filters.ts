import type { Task } from "@liaoran/shared";
import {
  AlertOctagon,
  Bot,
  CalendarOff,
  Flame,
  Play,
  type LucideIcon,
} from "lucide-react";
import type { TranslationKey } from "@/locales/schema";

export type FilterKey =
  | "high-priority"
  | "in-progress"
  | "blocked"
  | "no-date"
  | "coach-runs";

export interface FilterDef {
  key: FilterKey;
  labelKey: TranslationKey;
  icon: LucideIcon;
  match: (task: Task) => boolean;
  /** When true, activating this filter switches the server query (e.g. to
   *  surface coach-meta rows that the default list strips). The chip behaves
   *  as a view toggle rather than additive filter. */
  serverScope?: "coach-meta";
}

function isOpen(task: Task): boolean {
  return task.status !== "done" && task.status !== "archived";
}

export const FILTERS: readonly FilterDef[] = [
  {
    key: "high-priority",
    labelKey: "filters.highPriority",
    icon: Flame,
    match: (t) =>
      isOpen(t) && (t.priority === "urgent" || t.priority === "high"),
  },
  {
    key: "in-progress",
    labelKey: "filters.inProgress",
    icon: Play,
    match: (t) => t.status === "in_progress",
  },
  {
    key: "blocked",
    labelKey: "filters.blocked",
    icon: AlertOctagon,
    match: (t) => t.status === "blocked",
  },
  {
    key: "no-date",
    labelKey: "filters.noDate",
    icon: CalendarOff,
    match: (t) => isOpen(t) && !t.dueDate,
  },
  {
    key: "coach-runs",
    labelKey: "filters.coachRuns",
    icon: Bot,
    match: (t) => t.kind === "coach-meta",
    serverScope: "coach-meta",
  },
];

export const FILTERS_BY_KEY: Record<FilterKey, FilterDef> = Object.fromEntries(
  FILTERS.map((f) => [f.key, f]),
) as Record<FilterKey, FilterDef>;
