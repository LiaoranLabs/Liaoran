import type { Task } from "@liaoran/shared";
import { useI18n } from "./i18n";
import { cn } from "./utils";
import { ENERGY_DISPLAY, PRIORITY_DISPLAY } from "./task-meta-display";

// Priority + energy chip rendering — shared between list view (TaskItem)
// and board view (KanbanCard) so a task's metadata pills read the same
// regardless of surface.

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
