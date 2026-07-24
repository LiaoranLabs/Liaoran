import type { ReactNode } from "react";
import { Pencil, X, type LucideIcon } from "lucide-react";
import { resolveChipHex } from "@/lib/chip-color";
import { cn } from "@/lib/utils";
import {
  TaskFilterToolbar,
  type TaskFilterToolbarProps,
} from "./task-filter-toolbar";

function chipIconColorStyle(color: string | null | undefined) {
  const hex = resolveChipHex(color);
  if (!hex) return undefined;
  return { color: hex.length === 7 ? `${hex}cc` : hex };
}

export interface TaskFilterChipItem {
  id: string;
  label: ReactNode;
  count?: number;
  active?: boolean;
  icon?: LucideIcon;
  iconColor?: string | null;
  onClick: () => void;
  editLabel?: string;
  onEdit?: (anchor: HTMLElement) => void;
}

export interface TaskFilterChipRowConfig {
  id: string;
  title: ReactNode;
  emptyLabel?: ReactNode;
  emptyActive?: boolean;
  onEmptyClick?: () => void;
  emptyMessage?: ReactNode;
  items: TaskFilterChipItem[];
}

function TaskFilterChip({ item }: { item: TaskFilterChipItem }) {
  const Icon = item.icon;
  const hasEdit = !!item.onEdit;
  return (
    <span className="group relative inline-flex items-center">
      <button
        type="button"
        onClick={item.onClick}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition",
          hasEdit && "pr-6",
          item.active
            ? "border-primary/40 bg-primary/10 text-foreground"
            : "border-border text-muted-foreground hover:bg-accent/40 hover:text-foreground",
        )}
      >
        {Icon && (
          <Icon
            className="h-3 w-3"
            style={chipIconColorStyle(item.iconColor)}
          />
        )}
        <span>{item.label}</span>
        {typeof item.count === "number" && (
          <span className="text-muted-foreground/70">{item.count}</span>
        )}
      </button>
      {item.onEdit && (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            // Anchor the edit popover to the whole chip (the pencil's parent),
            // not the bottom-of-page trigger, so it opens next to the badge.
            item.onEdit?.(event.currentTarget.parentElement ?? event.currentTarget);
          }}
          aria-label={item.editLabel}
          className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground opacity-0 transition group-hover:opacity-100 hover:text-foreground"
        >
          <Pencil className="h-3 w-3" />
        </button>
      )}
    </span>
  );
}

function TaskFilterChipRow({ row }: { row: TaskFilterChipRowConfig }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-6 py-2">
      <span className="mr-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {row.title}
      </span>
      {row.items.length > 0 ? (
        row.items.map((item) => <TaskFilterChip key={item.id} item={item} />)
      ) : row.emptyMessage ? (
        <span className="text-xs text-muted-foreground">{row.emptyMessage}</span>
      ) : null}
      {/* No standing "Any …" chip — the unfiltered state is the
          default. A trailing clear affordance appears only while a
          selection exists. */}
      {row.emptyLabel && row.onEmptyClick && !row.emptyActive && (
        <button
          type="button"
          onClick={row.onEmptyClick}
          className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <X className="h-3 w-3" />
          {row.emptyLabel}
        </button>
      )}
    </div>
  );
}

export interface TaskFilterPanelProps extends TaskFilterToolbarProps {
  chipRows?: TaskFilterChipRowConfig[];
}

export type { TaskFilterController } from "./task-filter-toolbar";

export function TaskFilterPanel({ chipRows, ...toolbarProps }: TaskFilterPanelProps) {
  return (
    <div className="flex flex-col">
      <TaskFilterToolbar {...toolbarProps} />
      {chipRows?.map((row) => <TaskFilterChipRow key={row.id} row={row} />)}
    </div>
  );
}
