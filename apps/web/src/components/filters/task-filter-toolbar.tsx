import type { TaskStatus } from "@liaoran/shared";
import {
  LoaderCircle,
  Archive,
  AtSign,
  BookOpen,
  CheckCircle2,
  Circle,
  Folder,
  FolderX,
  Moon,
  Pause,
  Play,
  Search,
  Tag,
  X,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/lib/i18n";
import { PRIORITY_DISPLAY } from "@/lib/task-meta-display";
import {
  type FilterAxis,
  type Priority,
  type UserFilterState,
} from "@/lib/task-filters";
import { DEFAULT_OPEN_STATUSES } from "@/hooks/use-task-filters";
import type { TranslationKey } from "@/locales/schema";
import { cn } from "@/lib/utils";
import {
  MultiCheckFilter,
  type MultiCheckOption,
} from "./multi-check-filter";
import {
  hasSameItems,
  summarizeSelection,
  toggleSelected,
} from "./multi-check-filter.helpers";

const STATUS_OPTIONS: TaskStatus[] = [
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

const PRIORITY_OPTIONS: Priority[] = ["urgent", "high", "medium", "low"];

const STATUS_ICON: Record<TaskStatus, LucideIcon> = {
  inbox: Circle,
  next: Play,
  in_progress: LoaderCircle,
  waiting: Pause,
  blocked: XCircle,
  someday: Moon,
  reference: BookOpen,
  done: CheckCircle2,
  archived: Archive,
};

export interface TaskFilterToolbarProps {
  user: UserFilterState;
  setSearch: (s: string) => void;
  setStatuses: (s: TaskStatus[]) => void;
  setPriorities: (p: Priority[]) => void;
  setProjectIds: (p: string[]) => void;
  setLabels?: (labels: string[]) => void;
  setContexts?: (contexts: string[]) => void;
  isFiltered: boolean;
  onClearAll: () => void;
  hiddenAxes?: FilterAxis[];
  projects: Array<{ id: string; name: string }>;
  /** Available label options for the multi-check. Empty = control hidden. */
  labelOptions?: Array<{ name: string }>;
  /** Available context options for the multi-check. Empty = control hidden. */
  contextOptions?: Array<{ name: string }>;
  /**
   * Statuses considered the page's "Default" set — used both for the
   * summary label (shows "Default" when user.statuses matches this) and
   * as the target the "Default" action button restores to. Pages with
   * a non-standard default (e.g. project view includes "done") pass
   * their own set; everything else uses the open-only default.
   */
  defaultStatuses?: TaskStatus[];
  searchAccessory?: ReactNode;
  className?: string;
}

export function TaskFilterToolbar({
  user,
  setSearch,
  setStatuses,
  setPriorities,
  setProjectIds,
  setLabels,
  setContexts,
  isFiltered,
  onClearAll,
  hiddenAxes,
  projects,
  labelOptions,
  contextOptions,
  defaultStatuses = DEFAULT_OPEN_STATUSES,
  searchAccessory,
  className,
}: TaskFilterToolbarProps) {
  const { t } = useI18n();
  const hidden = new Set(hiddenAxes ?? []);

  const isDefaultStatusFilter = hasSameItems(user.statuses, defaultStatuses);
  const isAnyStatusFilter = user.statuses.length === 0;
  const statusSummary = useMemo(() => {
    if (isDefaultStatusFilter) return t("filters.statusDefault");
    return summarizeSelection(
      t("filters.statusAll"),
      user.statuses.map((s) => t(`task.status.${s}` as TranslationKey)),
    );
  }, [isDefaultStatusFilter, user.statuses, t]);
  const prioritySummary = useMemo(
    () =>
      summarizeSelection(
        t("filters.priorityAll"),
        user.priorities.map((p) => t(`task.priority.${p}` as TranslationKey)),
      ),
    [user.priorities, t],
  );
  const projectsById = useMemo(() => {
    const m = new Map<string, { id: string; name: string }>();
    for (const p of projects) m.set(p.id, p);
    return m;
  }, [projects]);
  const projectSummary = useMemo(
    () =>
      summarizeSelection(
        t("filters.projectAll"),
        user.projectIds.map((id) =>
          id === "none" ? t("filters.projectNone") : projectsById.get(id)?.name ?? id,
        ),
      ),
    [user.projectIds, projectsById, t],
  );

  const statusOptions = useMemo<MultiCheckOption<TaskStatus>[]>(
    () =>
      STATUS_OPTIONS.map((s) => ({
        value: s,
        label: t(`task.status.${s}` as TranslationKey),
        icon: STATUS_ICON[s],
      })),
    [t],
  );
  const priorityOptions = useMemo<MultiCheckOption<Priority>[]>(
    () =>
      PRIORITY_OPTIONS.map((p) => ({
        value: p,
        label: t(`task.priority.${p}` as TranslationKey),
        icon: PRIORITY_DISPLAY[p].Icon,
        iconClassName: PRIORITY_DISPLAY[p].tone,
      })),
    [t],
  );
  const projectOptions = useMemo<MultiCheckOption<string>[]>(
    () => [
      {
        value: "none",
        label: t("filters.projectNone"),
        icon: FolderX,
        muted: true,
      },
      ...projects.map((p) => ({ value: p.id, label: p.name, icon: Folder })),
    ],
    [projects, t],
  );

  const labelMultiOptions = useMemo<MultiCheckOption<string>[]>(
    () =>
      (labelOptions ?? []).map((l) => ({
        value: l.name,
        label: l.name,
        icon: Tag,
      })),
    [labelOptions],
  );
  const contextMultiOptions = useMemo<MultiCheckOption<string>[]>(
    () =>
      (contextOptions ?? []).map((c) => ({
        value: c.name,
        label: c.name.replace(/^@+/, ""),
        icon: AtSign,
      })),
    [contextOptions],
  );

  const labelSummary = summarizeSelection(t("filters.allLabels"), user.labels);
  const contextSummary = summarizeSelection(
    t("filters.allContexts"),
    user.contexts.map((c) => c.replace(/^@+/, "")),
  );

  const showLabels = !hidden.has("label") && labelMultiOptions.length > 0 && !!setLabels;
  const showContexts =
    !hidden.has("context") && contextMultiOptions.length > 0 && !!setContexts;

  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-2 border-b border-border px-6 py-2",
        className,
      )}
    >
      {!hidden.has("search") && (
        <div className="relative min-w-52 max-w-md flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={user.search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("filters.searchPlaceholder")}
            className="h-8 pl-8 text-sm"
          />
        </div>
      )}
      {searchAccessory}
      {!hidden.has("status") && (
        <MultiCheckFilter
          title={t("task.detail.status")}
          summary={statusSummary}
          actions={[
            {
              label: isAnyStatusFilter
                ? t("filters.statusDefault")
                : t("filters.statusAll"),
              onClick: () =>
                setStatuses(isAnyStatusFilter ? defaultStatuses : []),
            },
          ]}
          options={statusOptions}
          selected={user.statuses}
          onToggle={(v) => setStatuses(toggleSelected(user.statuses, v))}
        />
      )}
      {!hidden.has("priority") && (
        <MultiCheckFilter
          title={t("task.detail.priority")}
          summary={prioritySummary}
          emptyLabel={t("filters.priorityAll")}
          options={priorityOptions}
          selected={user.priorities}
          onToggle={(v) => setPriorities(toggleSelected(user.priorities, v))}
          onClear={() => setPriorities([])}
        />
      )}
      {!hidden.has("project") && (
        <MultiCheckFilter
          title={t("task.detail.project")}
          summary={projectSummary}
          emptyLabel={t("filters.projectAll")}
          options={projectOptions}
          selected={user.projectIds}
          onToggle={(v) => setProjectIds(toggleSelected(user.projectIds, v))}
          onClear={() => setProjectIds([])}
        />
      )}
      {showLabels && (
        <MultiCheckFilter
          title={t("filters.section.labels")}
          summary={labelSummary}
          emptyLabel={t("filters.allLabels")}
          options={labelMultiOptions}
          selected={user.labels}
          onToggle={(v) => setLabels!(toggleSelected(user.labels, v))}
          onClear={() => setLabels!([])}
        />
      )}
      {showContexts && (
        <MultiCheckFilter
          title={t("filters.section.contexts")}
          summary={contextSummary}
          emptyLabel={t("filters.allContexts")}
          options={contextMultiOptions}
          selected={user.contexts}
          onToggle={(v) => setContexts!(toggleSelected(user.contexts, v))}
          onClear={() => setContexts!([])}
        />
      )}
      {isFiltered && (
        <button
          type="button"
          onClick={onClearAll}
          className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <X className="h-3 w-3" />
          {t("filters.clearAll")}
        </button>
      )}
    </div>
  );
}
