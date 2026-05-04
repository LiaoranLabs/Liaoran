import { useMemo, useState } from "react";
import { ArrowLeft, KanbanSquare, List, Settings } from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { KanbanBoard } from "@/components/projects/kanban-board";
import { LabelRenamePopover } from "@/components/label-rename-popover";
import {
  taskFacetBuiltInCounts,
  taskFacetLabelsToChipOptions,
  useTaskFilterChipRows,
  type FilterChipEditTarget,
} from "@/components/filters/task-filter-chip-rows";
import { TaskFilterPanel } from "@/components/filters/task-filter-panel";
import { FilteredTaskListBody } from "@/components/filters/filtered-task-list-view";
import { TaskDetailDialog } from "@/components/task-detail-dialog";
import { useProject, useProjects } from "@/hooks/use-projects";
import { useTaskFilters } from "@/hooks/use-task-filters";
import { useTaskQuery, useTasks } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { FilterAxis } from "@/lib/task-filters";

type ProjectView = "kanban" | "list";

function viewFromParams(searchParams: URLSearchParams): ProjectView {
  return searchParams.get("view") === "list" ? "list" : "kanban";
}

export default function ProjectDetailPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const view = viewFromParams(searchParams);

  const { data: project, isLoading } = useProject(projectId ?? "");
  const { data: projects = [] } = useProjects();
  const { data: tasks = [] } = useTasks({
    projectId: projectId ?? undefined,
    includeArchived: true,
  });
  // Project axis is always hidden — this page is scoped. Labels and
  // contexts are rendered as full-width chip rows below the toolbar.
  // Status remains visible and uses the same default open-status set as Filters.
  const hiddenAxes: FilterAxis[] = ["project", "label", "context"];

  const filters = useTaskFilters({
    tasks,
    projects,
    lockedScope: projectId ? { projectId } : undefined,
    hiddenAxes,
  });

  const serverTaskQueryInput = useMemo(
    () => ({
      search: filters.user.search || undefined,
      projectIds: projectId ? [projectId] : [],
      statuses: filters.user.statuses,
      priorities: filters.user.priorities,
      builtInFilterKey: filters.user.builtInFilterKey,
      labelName: filters.user.labelName,
      contextName: filters.user.contextName,
      labels: filters.user.labels,
      contexts: filters.user.contexts,
      includeArchived: true,
      includeFacets: true,
      sort: view === "kanban" ? ("order" as const) : ("due-desc" as const),
      limit: view === "kanban" ? 0 : undefined,
    }),
    [filters.user, projectId, view],
  );
  const serverTaskQuery = useTaskQuery(serverTaskQueryInput, { enabled: !!projectId });
  const projectLabels = useMemo(
    () => taskFacetLabelsToChipOptions(serverTaskQuery.data?.facets?.labels),
    [serverTaskQuery.data?.facets?.labels],
  );
  const projectContexts = useMemo(
    () => taskFacetLabelsToChipOptions(serverTaskQuery.data?.facets?.contexts),
    [serverTaskQuery.data?.facets?.contexts],
  );
  const builtInCounts = useMemo(
    () => taskFacetBuiltInCounts(serverTaskQuery.data?.facets),
    [serverTaskQuery.data?.facets],
  );

  const [renameTarget, setRenameTarget] = useState<FilterChipEditTarget | null>(null);
  const chipRows = useTaskFilterChipRows({
    tasks,
    filters,
    labels: projectLabels,
    contextLabels: projectContexts,
    builtInCounts,
    onEdit: setRenameTarget,
  });

  if (!projectId) {
    return null;
  }

  function setView(next: ProjectView) {
    const merged = new URLSearchParams(searchParams);
    if (next === "kanban") merged.delete("view");
    else merged.set("view", next);
    setSearchParams(merged, { replace: true });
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
        <Button variant="ghost" size="sm" asChild>
          <Link to={`/projects/${projectId}/settings`}>
            <Settings className="h-4 w-4" />
            {t("projectSettings.title")}
          </Link>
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
        hiddenAxes={hiddenAxes}
        projects={projects}
        chipRows={chipRows}
      />
      <div className="min-h-0 flex-1">
        {view === "kanban" ? (
          <KanbanBoard projectId={projectId} tasks={filters.filtered} />
        ) : (
          <div className="h-full overflow-y-auto px-6 py-4">
            <div className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t("filters.section.tasks")}
              <Badge variant="secondary">{serverTaskQuery.data?.total ?? 0}</Badge>
            </div>
            <FilteredTaskListBody
              filtered={serverTaskQuery.data?.tasks ?? []}
              isLoading={serverTaskQuery.isLoading}
              emptyMessage={t("project.list.empty")}
            />
          </div>
        )}
      </div>
      <TaskDetailDialog />
      {renameTarget && (
        <LabelRenamePopover
          label={renameTarget}
          open={true}
          onOpenChange={(open) => {
            if (!open) setRenameTarget(null);
          }}
          onRenamed={(oldName, newName) => {
            if (renameTarget.kind === "label" && filters.user.labelName === oldName) {
              filters.setLabelName(newName);
            }
            if (renameTarget.kind === "context" && filters.user.contextName === oldName) {
              filters.setContextName(newName);
            }
          }}
          onDeleted={(name) => {
            if (renameTarget.kind === "label" && filters.user.labelName === name) {
              filters.setLabelName(null);
            }
            if (renameTarget.kind === "context" && filters.user.contextName === name) {
              filters.setContextName(null);
            }
          }}
        >
          <span className="sr-only" />
        </LabelRenamePopover>
      )}
    </div>
  );
}
