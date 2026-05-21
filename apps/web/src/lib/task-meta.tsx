import type { Task } from "@liaoran/shared";
import {
  Battery,
  BatteryMedium,
  ChevronDown,
  ChevronUp,
  ChevronsUp,
  Minus,
  Zap,
} from "lucide-react";
import { useI18n } from "./i18n";
import { cn } from "./utils";
import type { TranslationKey } from "@/locales/schema";

// Priority + energy chip rendering — shared between list view (TaskItem)
// and board view (KanbanCard) so a task's metadata pills read the same
// regardless of surface.

type IconComponent = typeof Minus;

interface ChipMeta {
  Icon: IconComponent;
  tone: string;
  labelKey: TranslationKey;
}

export const PRIORITY_DISPLAY: Record<NonNullable<Task["priority"]>, ChipMeta> = {
  urgent: {
    Icon: ChevronsUp,
    tone: "text-red-700 dark:text-red-400",
    labelKey: "task.priority.urgent",
  },
  high: {
    Icon: ChevronUp,
    tone: "text-amber-700 dark:text-amber-400",
    labelKey: "task.priority.high",
  },
  medium: {
    Icon: Minus,
    tone: "text-muted-foreground",
    labelKey: "task.priority.medium",
  },
  low: {
    Icon: ChevronDown,
    tone: "text-slate-700 dark:text-slate-400",
    labelKey: "task.priority.low",
  },
};

export const ENERGY_DISPLAY: Record<
  NonNullable<Task["energyLevel"]>,
  ChipMeta
> = {
  high: {
    Icon: Zap,
    tone: "text-amber-700 dark:text-amber-400",
    labelKey: "task.energy.high",
  },
  medium: {
    Icon: BatteryMedium,
    tone: "text-muted-foreground",
    labelKey: "task.energy.medium",
  },
  low: {
    Icon: Battery,
    tone: "text-slate-700 dark:text-slate-400",
    labelKey: "task.energy.low",
  },
};

export function PriorityChip({
  value,
}: {
  value: NonNullable<Task["priority"]>;
}) {
  const { t } = useI18n();
  const meta = PRIORITY_DISPLAY[value];
  const Icon = meta.Icon;
  const label = t(meta.labelKey);
  return (
    <span
      className={cn("inline-flex items-center gap-1", meta.tone)}
      title={label}
    >
      <Icon className="h-3 w-3" />
      {label}
    </span>
  );
}

export function EnergyChip({
  value,
}: {
  value: NonNullable<Task["energyLevel"]>;
}) {
  const { t } = useI18n();
  const meta = ENERGY_DISPLAY[value];
  const Icon = meta.Icon;
  const label = t(meta.labelKey);
  return (
    <span
      className={cn("inline-flex items-center gap-1", meta.tone)}
      title={label}
    >
      <Icon className="h-3 w-3" />
      {label}
    </span>
  );
}
