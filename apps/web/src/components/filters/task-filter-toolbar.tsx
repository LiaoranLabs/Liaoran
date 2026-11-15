import { LiaoranIcon } from "@/components/logo-mark";
import {
  FILTER_NONE_ID,
  ownerFilterForSpace,
  TaskOwnerFilter as TaskOwnerFilterSchema,
  type TaskOwnerFilter,
  type TaskStatus,
} from "@liaoran/shared";
import {
  Archive,
  AtSign,
  BookOpen,
  CheckCircle2,
  ChevronsUp,
  Circle,
  CircleDashed,
  Folder,
  FolderX,
  LoaderCircle,
  ListFilter,
  Moon,
  Pause,
  Play,
  Search,
  Tag,
  User,
  Users,
  X,
  XCircle,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { Fragment, type ReactNode, useMemo } from "react";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useI18n } from "@/lib/i18n";
import { useCurrentSpace } from "@/hooks/use-spaces";
import { useTaskOwnerMembers } from "@/hooks/use-task-owners";
import { useProtectedSession } from "@/lib/session-context";
import {
  taskOwnerFilterOptions,
  type OwnerFilterOption,
} from "@/lib/task-owner-filter";
import { PRIORITY_DISPLAY } from "@/lib/task-meta-display";
import {
  type FilterAxis,
  type Priority,
  type TaskFilterState,
} from "@/lib/task-filters";

import type { TranslationKey } from "@/locales/schema";
import { cn } from "@/lib/utils";
import { MultiCheckFilter, type MultiCheckOption } from "./multi-check-filter";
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

const ENERGY_OPTIONS: TaskFilterState["energyLevels"] = [
  "high",
  "medium",
  "low",
];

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

const OWNER_ICON: Record<OwnerFilterOption["icon"], LucideIcon> = {
  all: Users,
  unassigned: CircleDashed,
  person: User,
  agent: LiaoranIcon,
};

function TaskOwnerSelect({
  value,
  active,
  onChange,
}: {
  value: TaskOwnerFilter;
  active: boolean;
  onChange: (value: TaskOwnerFilter) => void;
}) {
  const { t } = useI18n();
  const { isOrganization } = useCurrentSpace();
  const { user } = useProtectedSession();
  const members = useTaskOwnerMembers();
  const { options, selected } = taskOwnerFilterOptions({
    organization: isOrganization,
    owner: value,
    members: members.data ?? [],
    currentUserId: user.id,
    currentUserName:
      user.name || user.email || t("task.owner.membersUnavailable"),
    translate: t,
    loading: members.isPending,
  });
  const SelectedIcon = OWNER_ICON[selected.icon];

  return (
    <Select
      value={selected.value}
      onValueChange={(next) => {
        const parsed = TaskOwnerFilterSchema.safeParse(next);
        if (parsed.success)
          onChange(ownerFilterForSpace(parsed.data, isOrganization));
      }}
      onOpenChange={(open) => {
        if (open && isOrganization) void members.refetch();
      }}
    >
      <SelectTrigger
        aria-label={t("filters.owner.title")}
        className={cn(
          "h-8 max-w-48 rounded-md px-2.5 text-xs",
          active &&
            selected.value !== "all" &&
            "border-primary/40 bg-primary/10 text-foreground",
        )}
      >
        <SelectValue>
          <span className="flex items-center gap-1.5 truncate">
            <SelectedIcon className="size-3.5" />
            {selected.value === "all"
              ? t("filters.owner.title")
              : selected.label}
          </span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent align="start">
        {options.map((option) => {
          const Icon = OWNER_ICON[option.icon];
          return (
            <Fragment key={option.value}>
              {option.value === "liaoran" ||
              (isOrganization && option.value === "mine") ? (
                <SelectSeparator />
              ) : null}
              <SelectItem value={option.value} disabled={option.disabled}>
                <Icon className="size-3.5 text-muted-foreground" />
                {option.label}
              </SelectItem>
            </Fragment>
          );
        })}
        {isOrganization && members.isError ? (
          <p role="alert" className="px-2 py-1 text-xs text-muted-foreground">
            {t("spaces.loadFailed")}
          </p>
        ) : null}
      </SelectContent>
    </Select>
  );
}

export interface TaskFilterController {
  user: TaskFilterState;
  defaults: TaskFilterState;
  setSearch: (s: string) => void;
  setStatuses: (s: TaskStatus[]) => void;
  setPriorities: (p: Priority[]) => void;
  setProjectIds: (p: string[]) => void;
  setOwner: (owner: TaskOwnerFilter) => void;
  setEnergyLevels: (e: TaskFilterState["energyLevels"]) => void;
  setLabels: (labels: string[]) => void;
  setContexts: (contexts: string[]) => void;
  isFiltered: boolean;
  clearAll: () => void;
}

export interface TaskFilterToolbarProps {
  filters: TaskFilterController;
  hiddenAxes?: FilterAxis[];
  projects: Array<{ id: string; name: string }>;

  labelOptions?: Array<{ name: string }>;

  contextOptions?: Array<{ name: string }>;
  searchAccessory?: ReactNode;
  className?: string;
}

export function TaskFilterToolbar({
  filters,
  hiddenAxes,
  projects,
  labelOptions,
  contextOptions,
  searchAccessory,
  className,
}: TaskFilterToolbarProps) {
  const { t } = useI18n();
  const {
    user,
    setSearch,
    setStatuses,
    setPriorities,
    setProjectIds,
    setOwner,
    setEnergyLevels,
    setLabels,
    setContexts,
    isFiltered,
    clearAll,
  } = filters;
  const hidden = new Set(hiddenAxes ?? []);
  const defaultStatuses = filters.defaults.statuses;

  const isDefaultStatusFilter = hasSameItems(user.statuses, defaultStatuses);
  const isAnyStatusFilter = user.statuses.length === 0;
  const statusSummary = useMemo(() => {
    if (isDefaultStatusFilter) return t("task.detail.status");
    return summarizeSelection(
      t("task.detail.status"),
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
          id === FILTER_NONE_ID
            ? t("filters.projectNone")
            : (projectsById.get(id)?.name ?? id),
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
  const energySummary = useMemo(
    () =>
      summarizeSelection(
        t("filters.energyAll"),
        user.energyLevels.map((e) => t(`task.energy.${e}` as TranslationKey)),
      ),
    [user.energyLevels, t],
  );
  const energyOptions = useMemo<
    MultiCheckOption<TaskFilterState["energyLevels"][number]>[]
  >(
    () =>
      ENERGY_OPTIONS.map((e) => ({
        value: e,
        label: t(`task.energy.${e}` as TranslationKey),
        icon: Zap,
      })),
    [t],
  );

  const projectOptions = useMemo<MultiCheckOption<string>[]>(
    () => [
      {
        value: FILTER_NONE_ID,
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

  const showLabels = !hidden.has("label") && labelMultiOptions.length > 0;
  const showContexts = !hidden.has("context") && contextMultiOptions.length > 0;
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
      {!hidden.has("project") && (
        <MultiCheckFilter
          title={t("task.detail.project")}
          icon={Folder}
          summary={projectSummary}
          emptyLabel={t("filters.projectAll")}
          options={projectOptions}
          selected={user.projectIds}
          onToggle={(v) => setProjectIds(toggleSelected(user.projectIds, v))}
          onClear={() => setProjectIds([])}
        />
      )}
      {!hidden.has("status") && (
        <MultiCheckFilter
          title={t("task.detail.status")}
          icon={ListFilter}
          summary={statusSummary}
          actions={
            defaultStatuses.length > 0
              ? [
                  {
                    label: isAnyStatusFilter
                      ? t("filters.statusDefault")
                      : t("filters.statusAll"),
                    onClick: () =>
                      setStatuses(isAnyStatusFilter ? defaultStatuses : []),
                  },
                ]
              : undefined
          }
          options={statusOptions}
          selected={user.statuses}
          active={!isDefaultStatusFilter}
          onToggle={(v) => setStatuses(toggleSelected(user.statuses, v))}
        />
      )}
      {showLabels && (
        <MultiCheckFilter
          title={t("filters.section.labels")}
          icon={Tag}
          summary={labelSummary}
          emptyLabel={t("filters.allLabels")}
          options={labelMultiOptions}
          selected={user.labels}
          onToggle={(v) => setLabels(toggleSelected(user.labels, v))}
          onClear={() => setLabels([])}
        />
      )}
      {showContexts && (
        <MultiCheckFilter
          title={t("filters.section.contexts")}
          icon={AtSign}
          summary={contextSummary}
          emptyLabel={t("filters.allContexts")}
          options={contextMultiOptions}
          selected={user.contexts}
          onToggle={(v) => setContexts(toggleSelected(user.contexts, v))}
          onClear={() => setContexts([])}
        />
      )}
      {!hidden.has("priority") && (
        <MultiCheckFilter
          title={t("task.detail.priority")}
          icon={ChevronsUp}
          summary={prioritySummary}
          emptyLabel={t("filters.priorityAll")}
          options={priorityOptions}
          selected={user.priorities}
          onToggle={(v) => setPriorities(toggleSelected(user.priorities, v))}
          onClear={() => setPriorities([])}
        />
      )}
      {!hidden.has("energy") && (
        <MultiCheckFilter
          title={t("task.detail.energy")}
          icon={Zap}
          summary={energySummary}
          emptyLabel={t("filters.energyAll")}
          options={energyOptions}
          selected={user.energyLevels}
          onToggle={(v) =>
            setEnergyLevels(toggleSelected(user.energyLevels, v))
          }
          onClear={() => setEnergyLevels([])}
        />
      )}
      {!hidden.has("owner") && (
        <TaskOwnerSelect
          value={user.owner}
          active={user.owner !== "all"}
          onChange={setOwner}
        />
      )}
      {isFiltered && (
        <button
          type="button"
          onClick={clearAll}
          className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <X className="h-3 w-3" />
          {t("filters.clearAll")}
        </button>
      )}
    </div>
  );
}
