import { useMemo, useState } from "react";
import {
  ArrowLeft,
  Box,
  KanbanSquare,
  List,
  Settings,
  X,
} from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { KanbanBoard } from "@/components/projects/kanban-board";
import { TaskSortMenu } from "@/components/task-sort-menu";
import { useSections } from "@/hooks/use-sections";
import { LabelRenamePopover } from "@/components/label-rename-popover";
import {
  taskFacetLabelsToChipOptions,
  useTaskFilterChipRows,
  type FilterChipEditTarget,
} from "@/components/filters/task-filter-chip-rows";
import { TaskFilterPanel } from "@/components/filters/task-filter-panel";
import { FilteredTaskListBody } from "@/components/filters/filtered-task-list-view";
import { TaskDetailDialog } from "@/components/task-detail-dialog";
import { useProject, useProjects } from "@/hooks/use-projects";
import { useProjectSandbox } from "@/hooks/use-sandbox";
import { useTaskFilters } from "@/hooks/use-task-filters";
import { useTaskQuery, useTasks } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { useUiStore } from "@/stores/ui";
import { taskOrderScopeForFilters } from "@/lib/task-order-scopes";
import { FILTER_NONE_ID, OPEN_TASK_STATUSES } from "@liaoran/shared";
import type { TaskSortKey } from "@/lib/task-sort";
import { cn } from "@/lib/utils";
import type { FilterAxis } from "@/lib/task-filters";

type ProjectView = "kanban" | "list";

// Project axis is always hidden — this page is scoped. Labels and contexts are
// rendered as full-width chip rows below the toolbar.
const HIDDEN_FILTER_AXES: FilterAxis[] = ["project", "label", "context"];

/**
 * Effective view, one deterministic rule:
 *   1. explicit ?view= (only written by the toggles, this session)
 *   2. a section deep-link implies list DISPLAY (not a preference)
 *   3. the remembered per-project preference (UI store)
 */
function resolveProjectView(
  searchParams: URLSearchParams,
  storedView: ProjectView,
): ProjectView {
  const explicit = searchParams.get("view");
  if (explicit === "list" || explicit === "kanban") return explicit;
  if (searchParams.get("section")) return "list";
  return storedView;
}

export default function ProjectDetailPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const storedView = useUiStore((s) =>
    projectId ? s.projectViews[projectId] ?? "kanban" : "kanban",
  );
  const view = resolveProjectView(searchParams, storedView);
  const [taskSortKeys, setTaskSortKeys] = useState<TaskSortKey[]>([]);
  const setProjectView = useUiStore((s) => s.setProjectView);

  const { data: project, isLoading } = useProject(projectId ?? "");
  const { data: projects = [] } = useProjects();
  // Sandbox entry only when the workbench exists (created in settings).
  const hasSandbox = !!useProjectSandbox(projectId ?? null).entry;
  const { data: tasks = [] } = useTasks({
    projectId: projectId ?? undefined,
    includeArchived: true,
  });
  // Sidebar deep-links a section as ?section=<id> (or "unsorted" for
  // tasks with no section). Filter both views so the user sees only
  // that section's tasks until they clear the chip.
  const sectionFilter = searchParams.get("section");
  // Include archived sections in the local lookup so the section chip
  // can still resolve a title when the user deep-links to one (and so
  // the kanban can render them when the Archived status filter is on).
  const { data: sectionDefs = [] } = useSections(projectId ?? null, {
    includeArchived: true,
  });
  const sectionTitle =
    sectionFilter === "unsorted"
      ? t("kanban.unsorted")
      : sectionDefs.find((s) => s.id === sectionFilter)?.title ?? null;
  function clearSectionFilter() {
    const next = new URLSearchParams(searchParams);
    next.delete("section");
    setSearchParams(next, { replace: true });
  }
  // Kanban shows the full lifecycle by default — `done` plus the open
  // set — because its Done column would otherwise sit empty. List view
  // passes no override and falls back to the open-only default shared
  // with the Filters page. Statuses the user picks explicitly live in
  // the URL, so they survive a board/list switch.
  const kanbanDefaults = useMemo(
    () => ({ statuses: [...OPEN_TASK_STATUSES, "done" as const] }),
    [],
  );
  const filterDefaults = view === "kanban" ? kanbanDefaults : undefined;

  const filters = useTaskFilters({
    tasks,
    projects,
    lockedScope: projectId ? { projectId } : undefined,
    hiddenAxes: HIDDEN_FILTER_AXES,
    defaults: filterDefaults,
  });

  // Facets drive the label/context chip rows only; keep them outside
  // the current label/context selection so those rows stay stable while
  // slow task-result updates settle locally.
  const facetQueryInput = useMemo(
    () => ({
      search: filters.user.search || undefined,
      projectIds: projectId ? [projectId] : [],
      statuses: filters.user.statuses,
      priorities: filters.user.priorities,
      builtInFilterKey: filters.user.builtInFilterKey,
      includeArchived: true,
      includeFacets: true,
      sort: "due-desc" as const,
      limit: 0,
    }),
    [
      filters.user.search,
      filters.user.statuses,
      filters.user.priorities,
      filters.user.builtInFilterKey,
      projectId,
    ],
  );
  const facetQuery = useTaskQuery(facetQueryInput, { enabled: !!projectId });
  const projectLabels = useMemo(
    () => taskFacetLabelsToChipOptions(facetQuery.data?.facets?.labels),
    [facetQuery.data?.facets?.labels],
  );
  const projectContexts = useMemo(
    () => taskFacetLabelsToChipOptions(facetQuery.data?.facets?.contexts),
    [facetQuery.data?.facets?.contexts],
  );
  // Apply the section filter on top of whatever filters.filtered / the
  // server query produced. unsorted matches tasks with sectionId === null.
  const sectionFilteredTasks = useMemo(() => {
    if (!sectionFilter) return filters.filtered;
    if (sectionFilter === "unsorted") {
      return filters.filtered.filter((t) => !t.sectionId);
    }
    return filters.filtered.filter((t) => t.sectionId === sectionFilter);
  }, [filters.filtered, sectionFilter]);

  const [renameTarget, setRenameTarget] = useState<
    (FilterChipEditTarget & { anchor: HTMLElement }) | null
  >(null);
  const chipRows = useTaskFilterChipRows({
    filters,
    labels: projectLabels,
    contextLabels: projectContexts,
    onEdit: setRenameTarget,
  });

  if (!projectId) {
    return null;
  }

  // Share the section's kanban-column order (or the project list order) with the
  // board and mobile via the one resolver. The `?section=` URL sentinel
  // "unsorted" maps to the filter's FILTER_NONE_ID (the unsorted column).
  const listOrderScope = taskOrderScopeForFilters(
    [projectId],
    sectionFilter
      ? [sectionFilter === "unsorted" ? FILTER_NONE_ID : sectionFilter]
      : [],
  );

  function setView(next: ProjectView) {
    // Explicit toggle: write the preference AND pin the choice in the
    // URL for this session (so it beats the section-implies-list rule).
    const merged = new URLSearchParams(searchParams);
    merged.set("view", next);
    setSearchParams(merged, { replace: true });
    if (projectId) setProjectView(projectId, next);
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b border-border px-6 py-3">
        <Link
          to="/projects"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          {t("projects.title")}
        </Link>
        <span className="text-muted-foreground">/</span>
        <h1 className="min-w-0 flex-1 truncate text-lg font-semibold">
          {isLoading ? t("common.loading") : project?.name ?? "—"}
        </h1>
        <div className="inline-flex rounded-md border border-border bg-background">
          <button
            type="button"
            onClick={() => setView("kanban")}
            className={cn(
              "inline-flex items-center gap-1.5 px-2.5 py-1 text-xs",
              view === "kanban"
                ? "bg-accent/40 text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
            aria-pressed={view === "kanban"}
          >
            <KanbanSquare className="h-3.5 w-3.5" />
            {t("project.view.kanban")}
          </button>
          <button
            type="button"
            onClick={() => setView("list")}
            className={cn(
              "inline-flex items-center gap-1.5 px-2.5 py-1 text-xs",
              view === "list"
                ? "bg-accent/40 text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
            aria-pressed={view === "list"}
          >
            <List className="h-3.5 w-3.5" />
            {t("project.view.list")}
          </button>
        </div>
        {hasSandbox && (
          <Button
            variant="ghost"
            size="sm"
            render={<Link to={`/projects/${projectId}/sandbox`} />}
          >
            <Box className="h-4 w-4" />
            {t("sandbox.project.open")}
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          render={<Link to={`/projects/${projectId}/settings`} />}
        >
          <Settings className="h-4 w-4" />
          {t("projectSettings.title")}
        </Button>
      </div>
      <TaskFilterPanel
        user={filters.user}
        setSearch={filters.setSearch}
        setStatuses={filters.setStatuses}
        setPriorities={filters.setPriorities}
        setProjectIds={filters.setProjectIds}
        setLabels={filters.setLabels}
        setContexts={filters.setContexts}
        isFiltered={filters.isFiltered}
        onClearAll={filters.clearAll}
        hiddenAxes={HIDDEN_FILTER_AXES}
        projects={projects}
        chipRows={chipRows}
        defaultStatuses={filterDefaults?.statuses}
        searchAccessory={
          <TaskSortMenu value={taskSortKeys} onChange={setTaskSortKeys} />
        }
      />
      {sectionFilter && (
        <div className="flex items-center gap-2 border-b border-border bg-muted/20 px-6 py-2 text-xs">
          <span className="text-muted-foreground">{t("sidebar.sections")}:</span>
          <span className="inline-flex items-center gap-1 rounded-full bg-accent px-2 py-0.5 font-medium text-accent-foreground">
            {sectionTitle ?? sectionFilter}
            <button
              type="button"
              onClick={clearSectionFilter}
              className="rounded-full p-0.5 text-muted-foreground hover:text-foreground"
              aria-label={t("filters.clearAll")}
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        </div>
      )}
      <div className="min-h-0 flex-1">
        {view === "kanban" ? (
          <KanbanBoard
            projectId={projectId}
            tasks={sectionFilteredTasks}
            includeArchivedSections={filters.user.statuses.includes("archived")}
            sortKeys={taskSortKeys}
          />
        ) : (
          <div className="h-full overflow-y-auto px-6 py-4">
            <FilteredTaskListBody
              filtered={sectionFilteredTasks}
              emptyMessage={t("project.list.empty")}
              orderScope={listOrderScope}
              sortKeys={taskSortKeys}
            />
          </div>
        )}
      </div>
      <TaskDetailDialog />
      {renameTarget && (
        <LabelRenamePopover
          label={renameTarget}
          anchor={renameTarget.anchor}
          open={true}
          onOpenChange={(open) => {
            if (!open) setRenameTarget(null);
          }}
          onRenamed={(oldName, newName) => {
            if (renameTarget.kind === "label") {
              if (filters.user.labels.includes(oldName)) {
                filters.setLabels(
                  filters.user.labels.map((label) =>
                    label === oldName ? newName : label,
                  ),
                );
              } else if (filters.user.labelName === oldName) {
                filters.setLabelName(newName);
              }
            }
            if (renameTarget.kind === "context") {
              if (filters.user.contexts.includes(oldName)) {
                filters.setContexts(
                  filters.user.contexts.map((context) =>
                    context === oldName ? newName : context,
                  ),
                );
              } else if (filters.user.contextName === oldName) {
                filters.setContextName(newName);
              }
            }
          }}
          onDeleted={(name) => {
            if (renameTarget.kind === "label") {
              const nextLabels = filters.user.labels.filter((label) => label !== name);
              if (nextLabels.length !== filters.user.labels.length) {
                filters.setLabels(nextLabels);
              } else if (filters.user.labelName === name) {
                filters.setLabelName(null);
              }
            }
            if (renameTarget.kind === "context") {
              const nextContexts = filters.user.contexts.filter(
                (context) => context !== name,
              );
              if (nextContexts.length !== filters.user.contexts.length) {
                filters.setContexts(nextContexts);
              } else if (filters.user.contextName === name) {
                filters.setContextName(null);
              }
            }
          }}
        >
          <span className="sr-only" />
        </LabelRenamePopover>
      )}
    </div>
  );
}
