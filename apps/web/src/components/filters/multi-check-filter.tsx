import { ChevronDown } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export interface MultiCheckOption<T extends string> {
  value: T;
  label: string;
  icon?: LucideIcon;
  iconClassName?: string;
  muted?: boolean;
}

export interface MultiCheckAction {
  label: string;
  onClick: () => void;
  active?: boolean;
}

export function toggleSelected<T extends string>(values: T[], value: T): T[] {
  return values.includes(value)
    ? values.filter((item) => item !== value)
    : [...values, value];
}

export function summarizeSelection(emptyLabel: string, labels: string[]): string {
  if (labels.length === 0) return emptyLabel;
  if (labels.length <= 2) return labels.join(", ");
  return `${labels.slice(0, 2).join(", ")} +${labels.length - 2}`;
}

export function hasSameItems<T extends string>(left: T[], right: T[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((item) => right.includes(item));
}

export function MultiCheckFilter<T extends string>(props: {
  title: string;
  summary: string;
  emptyLabel?: string;
  actions?: MultiCheckAction[];
  options: MultiCheckOption<T>[];
  selected: T[];
  onToggle: (value: T) => void;
  onClear?: () => void;
}) {
  const { title, summary, emptyLabel, actions, options, selected, onToggle, onClear } =
    props;
  const headerActions =
    actions ??
    (selected.length > 0 && emptyLabel && onClear
      ? [{ label: emptyLabel, onClick: onClear }]
      : []);

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={cn(
              "h-8 max-w-56 justify-between gap-2 px-2.5 text-xs",
              selected.length > 0 && "border-primary/40 bg-primary/10 text-foreground",
            )}
          />
        }
      >
        <span className="truncate">{summary}</span>
        <ChevronDown className="h-3 w-3 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-2">
        <div className="mb-1 flex items-center justify-between gap-2 px-1">
          <div className="text-xs font-medium text-muted-foreground">{title}</div>
          {headerActions.length > 0 ? (
            <div className="flex items-center gap-2">
              {headerActions.map((action) => (
                <button
                  key={action.label}
                  type="button"
                  aria-pressed={action.active}
                  onClick={action.onClick}
                  className={cn(
                    "text-xs text-muted-foreground hover:text-foreground",
                    action.active && "font-medium text-foreground",
                  )}
                >
                  {action.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="max-h-72 overflow-y-auto">
          {options.map((option) => {
            const checked = selected.includes(option.value);
            const Icon = option.icon;
            return (
              <div
                key={option.value}
                role="button"
                tabIndex={0}
                onClick={() => onToggle(option.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onToggle(option.value);
                  }
                }}
                className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm outline-none hover:bg-accent/40 focus-visible:bg-accent/40"
              >
                <Checkbox
                  checked={checked}
                  onCheckedChange={() => onToggle(option.value)}
                  aria-label={option.label}
                />
                {Icon && (
                  <Icon
                    className={cn(
                      "h-3.5 w-3.5 shrink-0 text-muted-foreground",
                      option.iconClassName,
                    )}
                    aria-hidden="true"
                  />
                )}
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate",
                    option.muted && "text-muted-foreground",
                  )}
                >
                  {option.label}
                </span>
              </div>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
