import type { Task, TaskStatus } from "@liaoran/shared";
import { AtSign, ChevronDown, Pencil, Search, Tag, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { LabelRenamePopover } from "./label-rename-popover";
import { TaskDetailDialog } from "./task-detail-dialog";
import { FILTERS, type FilterKey } from "./filters";
import { parseContexts } from "./task-detail.helpers";
import { TaskItem } from "./task-item";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  useLabelTasks,
  useLabelsWithCounts,
} from "@/hooks/use-labels";
import { useProjects } from "@/hooks/use-projects";
import { useTasks } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { sortTasksByDueOrCreatedDesc } from "@/lib/task-order";
import { resolveChipHex } from "@/lib/chip-color";
import { cn } from "@/lib/utils";
import type { TranslationKey } from "@/locales/schema";

type PriorityOption = NonNullable<Task["priority"]>;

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

const DEFAULT_STATUS_FILTER: TaskStatus[] = STATUS_OPTIONS.filter(
  (status) => status !== "done" && status !== "archived",
);

const PRIORITY_OPTIONS: PriorityOption[] = [
  "urgent",
  "high",
  "medium",
  "low",
];

function chipIconColorStyle(
  color: string | null | undefined,
): { color: string } | undefined {
  const hex = resolveChipHex(color);
  if (!hex) return undefined;
  // Soften saturated 500-tone hexes on dark surfaces by appending alpha.
  return { color: hex.length === 7 ? `${hex}cc` : hex };
}

type MultiCheckOption<T extends string> = {
  value: T;
  label: string;
  muted?: boolean;
};

type MultiCheckAction = {
  label: string;
  onClick: () => void;
  active?: boolean;
};

function toggleSelected<T extends string>(values: T[], value: T): T[] {
  return values.includes(value)
    ? values.filter((item) => item !== value)
    : [...values, value];
}

function summarizeSelection(emptyLabel: string, labels: string[]): string {
  if (labels.length === 0) return emptyLabel;
  if (labels.length <= 2) return labels.join(", ");
  return `${labels.slice(0, 2).join(", ")} +${labels.length - 2}`;
}

function hasSameItems<T extends string>(left: T[], right: T[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((item) => right.includes(item));
}

function MultiCheckFilter<T extends string>({
  title,
  summary,
  emptyLabel,
  actions,
  options,
  selected,
  onToggle,
  onClear,
}: {
  title: string;
  summary: string;
  emptyLabel?: string;
  actions?: MultiCheckAction[];
  options: MultiCheckOption<T>[];
  selected: T[];
  onToggle: (value: T) => void;
  onClear?: () => void;
}) {
  const headerActions =
    actions ??
    (selected.length > 0 && emptyLabel && onClear
      ? [{ label: emptyLabel, onClick: onClear }]
      : []);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={cn(
            "h-8 max-w-56 justify-between gap-2 px-2.5 text-xs",
            selected.length > 0 && "border-primary/40 bg-primary/10 text-foreground",
          )}
        >
          <span className="truncate">{summary}</span>
          <ChevronDown className="h-3 w-3 text-muted-foreground" />
        </Button>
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
                  onChange={() => onToggle(option.value)}
                  size="sm"
                  aria-label={option.label}
                />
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

export function FiltersPage() {
  const { t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialFilterParam = searchParams.get("filter");
  const initialFilterKey = FILTERS.find((f) => f.key === initialFilterParam)
    ? (initialFilterParam as FilterKey)
    : null;

  const [search, setSearch] = useState("");
  // When deep-linked to coach-review, drop the default open-statuses guard so
  // archived/done tasks the coach touched are visible too.
  const [statuses, setStatuses] = useState<TaskStatus[]>(() =>
    initialFilterKey === "coach-review" ? [] : [...DEFAULT_STATUS_FILTER],
  );
  const [priorities, setPriorities] = useState<PriorityOption[]>([]);
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [filterKey, setFilterKey] = useState<FilterKey | null>(initialFilterKey);

  // Strip the URL param after picking it up so refreshes / back-navigation
  // don't keep re-imposing the deeplinked filter.
  useEffect(() => {
    if (initialFilterParam) {
      const next = new URLSearchParams(searchParams);
      next.delete("filter");
      setSearchParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [labelName, setLabelName] = useState<string | null>(null);
  const [contextName, setContextName] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<{
    name: string;
    kind: "label" | "context";
  } | null>(null);

  // Server hides archived by default. Picking status=archived, or clearing the
  // status filter to "any", opts them in.
  const { data: allTasks = [], isLoading: tasksLoading } = useTasks({
    includeArchived: statuses.length === 0 || statuses.includes("archived"),
  });
  const { data: labelTasks = [], isLoading: labelTasksLoading } = useLabelTasks(
    labelName,
  );
  const { data: contextTasks = [], isLoading: contextTasksLoading } =
    useLabelTasks(contextName);
  const { data: labels = [] } = useLabelsWithCounts(undefined);
  const { data: contextLabels = [] } = useLabelsWithCounts(undefined, "context");
  const { data: projects = [] } = useProjects();

  const baseTasks: Task[] = labelName
    ? labelTasks
    : contextName
      ? contextTasks
      : allTasks;
  const contextTaskIds = useMemo(
    () => new Set(contextTasks.map((task) => task.id)),
    [contextTasks],
  );
  const projectsById = useMemo(() => {
    const m = new Map<string, { id: string; name: string }>();
    for (const p of projects) m.set(p.id, { id: p.id, name: p.name });
    return m;
  }, [projects]);
  const statusOptions = useMemo<MultiCheckOption<TaskStatus>[]>(
    () =>
      STATUS_OPTIONS.map((status) => ({
        value: status,
        label: t(`task.status.${status}` as TranslationKey),
      })),
    [t],
  );
  const priorityOptions = useMemo<MultiCheckOption<PriorityOption>[]>(
    () =>
      PRIORITY_OPTIONS.map((priority) => ({
        value: priority,
        label: t(`task.priority.${priority}` as TranslationKey),
      })),
    [t],
  );
  const projectOptions = useMemo<MultiCheckOption<string>[]>(
    () => [
      { value: "none", label: t("filters.projectNone"), muted: true },
      ...projects.map((project) => ({
        value: project.id,
        label: project.name,
      })),
    ],
    [projects, t],
  );
  const isDefaultStatusFilter = hasSameItems(statuses, DEFAULT_STATUS_FILTER);
  const isAnyStatusFilter = statuses.length === 0;
  const statusSummary = useMemo(
    () => {
      if (isDefaultStatusFilter) {
        return t("filters.statusDefault");
      }
      return summarizeSelection(
        t("filters.statusAll"),
        statuses.map((status) => t(`task.status.${status}` as TranslationKey)),
      );
    },
    [isDefaultStatusFilter, statuses, t],
  );
  const prioritySummary = useMemo(
    () =>
      summarizeSelection(
        t("filters.priorityAll"),
        priorities.map((priority) =>
          t(`task.priority.${priority}` as TranslationKey),
        ),
      ),
    [priorities, t],
  );
  const projectSummary = useMemo(
    () =>
      summarizeSelection(
        t("filters.projectAll"),
        projectIds.map((projectId) =>
          projectId === "none"
            ? t("filters.projectNone")
            : projectsById.get(projectId)?.name ?? projectId,
        ),
      ),
    [projectIds, projectsById, t],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filterDef = filterKey
      ? FILTERS.find((f) => f.key === filterKey)
      : null;
    const matches = baseTasks.filter((task) => {
      if (labelName && contextName && !contextTaskIds.has(task.id)) {
        return false;
      }
      if (statuses.length > 0 && !statuses.includes(task.status)) return false;
      if (
        priorities.length > 0 &&
        (!task.priority || !priorities.includes(task.priority))
      ) {
        return false;
      }
      if (projectIds.length > 0) {
        const matchesProject =
          (task.projectId && projectIds.includes(task.projectId)) ||
          (!task.projectId && projectIds.includes("none"));
        if (!matchesProject) return false;
      }
      if (filterDef && !filterDef.match(task)) return false;
      if (q) {
        // Search matches title, project name, contexts, or label names.
        const titleHit = task.title.toLowerCase().includes(q);
        const proj = task.projectId
          ? projectsById.get(task.projectId)?.name.toLowerCase()
          : null;
        const projectHit = proj ? proj.includes(q) : false;
        const contextHit = parseContexts(task.contexts).some((c) =>
          c.toLowerCase().includes(q),
        );
        const labelHit = (task.labels ?? []).some((l) =>
          l.name.toLowerCase().includes(q),
        );
        if (!titleHit && !projectHit && !contextHit && !labelHit) return false;
      }
      return true;
    });
    return sortTasksByDueOrCreatedDesc(matches);
  }, [
    baseTasks,
    search,
    statuses,
    priorities,
    projectIds,
    filterKey,
    projectsById,
    labelName,
    contextName,
    contextTaskIds,
  ]);

  const builtInCounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const f of FILTERS) {
      out[f.key] = baseTasks.filter(f.match).length;
    }
    return out;
  }, [baseTasks]);

  const isFiltered =
    search.trim() !== "" ||
    !hasSameItems(statuses, DEFAULT_STATUS_FILTER) ||
    priorities.length > 0 ||
    projectIds.length > 0 ||
    filterKey !== null ||
    labelName !== null ||
    contextName !== null;

  function clearAll() {
    setSearch("");
    setStatuses([...DEFAULT_STATUS_FILTER]);
    setPriorities([]);
    setProjectIds([]);
    setFilterKey(null);
    setLabelName(null);
    setContextName(null);
  }

  const isLoading =
    tasksLoading ||
    (labelName && labelTasksLoading) ||
    (contextName && contextTasksLoading);

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-border px-6 py-4">
        <h1 className="text-xl font-semibold">{t("filters.title")}</h1>
      </div>

      {/* Filter controls */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-6 py-2">
        <div className="relative min-w-52 max-w-md flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("filters.searchPlaceholder")}
            className="h-8 pl-8 text-sm"
          />
        </div>
        <MultiCheckFilter
          title={t("task.detail.status")}
          summary={statusSummary}
          actions={[
            {
              label: isAnyStatusFilter
                ? t("filters.statusDefault")
                : t("filters.statusAll"),
              onClick: () =>
                setStatuses(
                  isAnyStatusFilter ? [...DEFAULT_STATUS_FILTER] : [],
                ),
            },
          ]}
          options={statusOptions}
          selected={statuses}
          onToggle={(value) => setStatuses((current) => toggleSelected(current, value))}
        />
        <MultiCheckFilter
          title={t("task.detail.priority")}
          summary={prioritySummary}
          emptyLabel={t("filters.priorityAll")}
          options={priorityOptions}
          selected={priorities}
          onToggle={(value) => setPriorities((current) => toggleSelected(current, value))}
          onClear={() => setPriorities([])}
        />
        <MultiCheckFilter
          title={t("task.detail.project")}
          summary={projectSummary}
          emptyLabel={t("filters.projectAll")}
          options={projectOptions}
          selected={projectIds}
          onToggle={(value) => setProjectIds((current) => toggleSelected(current, value))}
          onClear={() => setProjectIds([])}
        />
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

      {/* Built-in filter chips */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-6 py-2">
        <span className="mr-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {t("filters.section.builtIn")}
        </span>
        {FILTERS.map((f) => {
          const Icon = f.icon;
          const active = filterKey === f.key;
          const count = builtInCounts[f.key] ?? 0;
          return (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilterKey(active ? null : f.key)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition",
                active
                  ? "border-primary/40 bg-primary/10 text-foreground"
                  : "border-border text-muted-foreground hover:bg-accent/40 hover:text-foreground",
              )}
            >
              <Icon className="h-3 w-3" />
              <span>{t(f.labelKey)}</span>
              <span className="text-muted-foreground/70">{count}</span>
            </button>
          );
        })}
      </div>

      {/* Label chips */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-6 py-2">
        <span className="mr-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {t("filters.section.labels")}
        </span>
        <button
          type="button"
          onClick={() => setLabelName(null)}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition",
            labelName === null
              ? "border-primary/40 bg-primary/10 text-foreground"
              : "border-border text-muted-foreground hover:bg-accent/40 hover:text-foreground",
          )}
        >
          {t("filters.allLabels")}
        </button>
        {labels.map((label) => {
          const active = labelName === label.name;
          return (
            <div key={label.name} className="group relative inline-flex items-center">
              <button
                type="button"
                onClick={() => setLabelName(active ? null : label.name)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 pr-6 text-xs transition",
                  active
                    ? "border-primary/40 bg-primary/10 text-foreground"
                    : "border-border text-muted-foreground hover:bg-accent/40 hover:text-foreground",
                )}
              >
                <Tag className="h-3 w-3" style={chipIconColorStyle(label.color)} />
                <span>{label.name}</span>
                <span className="text-muted-foreground/70">{label.taskCount}</span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setRenameTarget({ name: label.name, kind: "label" });
                }}
                aria-label={t("labels.rename.action")}
                className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground opacity-0 transition group-hover:opacity-100 hover:text-foreground"
              >
                <Pencil className="h-3 w-3" />
              </button>
            </div>
          );
        })}
      </div>

      {/* Context chips */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-6 py-2">
        <span className="mr-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {t("filters.section.contexts")}
        </span>
        <button
          type="button"
          onClick={() => setContextName(null)}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition",
            contextName === null
              ? "border-primary/40 bg-primary/10 text-foreground"
              : "border-border text-muted-foreground hover:bg-accent/40 hover:text-foreground",
          )}
        >
          {t("filters.allContexts")}
        </button>
        {contextLabels.length === 0 ? (
          <span className="text-xs text-muted-foreground">
            {t("filters.contextsEmpty")}
          </span>
        ) : (
          contextLabels.map((context) => {
            const active = contextName === context.name;
            return (
              <div key={context.name} className="group relative inline-flex items-center">
                <button
                  type="button"
                  onClick={() => setContextName(active ? null : context.name)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 pr-6 text-xs transition",
                    active
                      ? "border-primary/40 bg-primary/10 text-foreground"
                      : "border-border text-muted-foreground hover:bg-accent/40 hover:text-foreground",
                  )}
                >
                  <AtSign
                    className="h-3 w-3"
                    style={chipIconColorStyle(context.color)}
                  />
                  <span>{context.name.replace(/^@+/, "")}</span>
                  <span className="text-muted-foreground/70">
                    {context.taskCount}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setRenameTarget({ name: context.name, kind: "context" });
                  }}
                  aria-label={t("labels.rename.action")}
                  className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground opacity-0 transition group-hover:opacity-100 hover:text-foreground"
                >
                  <Pencil className="h-3 w-3" />
                </button>
              </div>
            );
          })
        )}
      </div>

      {/* Task list */}
      <div className="flex-1 overflow-y-auto px-6 py-4">
        <div className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {t("filters.section.tasks")}
          <Badge variant="secondary">{filtered.length}</Badge>
        </div>
        {isLoading ? (
          <div className="text-sm text-muted-foreground">{t("common.loading")}</div>
        ) : filtered.length === 0 ? (
          <div className="rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
            {t("filters.empty")}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {filtered.map((task) => (
              <TaskItem key={task.id} task={task} />
            ))}
          </div>
        )}
      </div>

      {renameTarget && (
        <LabelRenamePopover
          label={renameTarget}
          open={true}
          onOpenChange={(open) => {
            if (!open) setRenameTarget(null);
          }}
          onRenamed={(oldName, newName) => {
            if (renameTarget.kind === "label" && labelName === oldName) {
              setLabelName(newName);
            }
            if (renameTarget.kind === "context" && contextName === oldName) {
              setContextName(newName);
            }
          }}
          onDeleted={(name) => {
            if (renameTarget.kind === "label" && labelName === name) {
              setLabelName(null);
            }
            if (renameTarget.kind === "context" && contextName === name) {
              setContextName(null);
            }
          }}
        >
          <span className="sr-only" />
        </LabelRenamePopover>
      )}
      <TaskDetailDialog />
    </div>
  );
}
