import {
  ArrowUpDown,
  CalendarClock,
  ChevronsUp,
  Clock,
  ListFilter,
  Pencil,
  Type,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useI18n } from "@/lib/i18n";
import { TASK_SORT_OPTIONS, type TaskSortKey } from "@/lib/task-sort";
import { cn } from "@/lib/utils";

const SORT_ICON: Record<TaskSortKey, LucideIcon> = {
  priority: ChevronsUp,
  due: CalendarClock,
  status: ListFilter,
  energy: Zap,
  updated: Clock,
  created: Pencil,
  title: Type,
};

export function TaskSortMenu({
  value,
  onChange,
  className,
}: {
  value: TaskSortKey[];
  onChange: (next: TaskSortKey[]) => void;
  className?: string;
}) {
  const { t } = useI18n();
  const selected = new Set(value);
  const activeLabels = value
    .map((key) => TASK_SORT_OPTIONS.find((option) => option.key === key))
    .filter((option): option is (typeof TASK_SORT_OPTIONS)[number] => !!option)
    .map((option) => t(option.labelKey));

  function toggle(key: TaskSortKey) {
    if (selected.has(key)) {
      onChange(value.filter((item) => item !== key));
      return;
    }
    onChange([...value, key]);
  }

  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            className={cn(
              "inline-flex h-10 items-center gap-1.5 rounded-xl border border-border bg-card px-2.5 text-[13px] font-medium text-foreground @max-[64rem]/task-page:px-2 @max-[64rem]/task-page:text-xs transition hover:bg-accent/40 aria-expanded:bg-accent/40",
              className,
            )}
          />
        }
      >
        <ArrowUpDown className="h-3.5 w-3.5 text-muted-foreground" />
        <span>{t("task.sort.label")}</span>
        {value.length > 0 && (
          <Badge variant="secondary" className="h-4 px-1 text-[10px]">
            {value.length}
          </Badge>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-2">
        <div className="flex items-center justify-between gap-2 px-1 py-1">
          <div>
            <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t("task.sort.label")}
            </div>
            <div className="mt-0.5 truncate text-xs text-muted-foreground">
              {activeLabels.length > 0
                ? activeLabels.join(" -> ")
                : t("task.sort.manual")}
            </div>
          </div>
          {value.length > 0 && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-accent/40 hover:text-foreground"
            >
              <X className="h-3 w-3" />
              {t("task.sort.clear")}
            </button>
          )}
        </div>
        <div className="mt-1 flex flex-col gap-0.5">
          {TASK_SORT_OPTIONS.map((option) => {
            const checked = selected.has(option.key);
            const Icon = SORT_ICON[option.key];
            return (
              <div
                key={option.key}
                role="button"
                tabIndex={0}
                onClick={() => toggle(option.key)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    toggle(option.key);
                  }
                }}
                className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent/40 focus-visible:bg-accent/40"
              >
                <Checkbox
                  checked={checked}
                  onCheckedChange={() => toggle(option.key)}
                  onClick={(event) => event.stopPropagation()}
                  onKeyDown={(event) => event.stopPropagation()}
                  aria-label={t(option.labelKey)}
                />
                <Icon
                  className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 truncate">
                  {t(option.labelKey)}
                </span>
                {checked && (
                  <span className="text-[10px] tabular-nums text-muted-foreground">
                    {value.indexOf(option.key) + 1}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
