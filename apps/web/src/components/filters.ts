import {
  AlertOctagon,
  CalendarOff,
  Flame,
  Play,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import {
  FILTERS as DOMAIN_FILTERS,
  type FilterDef as DomainFilterDef,
  type FilterKey,
} from "@/lib/task-filter-defs";

export type { FilterKey } from "@/lib/task-filter-defs";

export interface FilterDef extends DomainFilterDef {
  icon: LucideIcon;
}

const FILTER_ICONS: Record<FilterKey, LucideIcon> = {
  "high-priority": Flame,
  "in-progress": Play,
  blocked: AlertOctagon,
  "no-date": CalendarOff,
  "coach-review": Sparkles,
};

export const FILTERS: readonly FilterDef[] = DOMAIN_FILTERS.map((filter) => ({
  ...filter,
  icon: FILTER_ICONS[filter.key],
}));

export const FILTERS_BY_KEY: Record<FilterKey, FilterDef> = Object.fromEntries(
  FILTERS.map((filter) => [filter.key, filter]),
) as Record<FilterKey, FilterDef>;
