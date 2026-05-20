import {
  getPositionBetween,
  sortProjectsByOrder,
  type Project,
} from "@liaoran/shared";
import {
  DragDropProvider,
  type DragEndEvent,
  type DragOverEvent,
} from "@dnd-kit/react";
import { move } from "@dnd-kit/helpers";
import { useSortable } from "@dnd-kit/react/sortable";
import { Folder, GripVertical, Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { ProjectCreateDialog } from "@/components/projects/project-create-dialog";
import {
  PROJECTS_GROUP,
  SORTABLE_PLUGINS,
} from "@/components/projects/dnd";
import { Button } from "@/components/ui/button";
import { NoNextActionDot } from "@/components/no-next-action-dot";
import { useProjects, useUpdateProject } from "@/hooks/use-projects";
import { useTasks } from "@/hooks/use-tasks";
import { isStalledProject } from "@/lib/diagnostics";
import { useI18n } from "@/lib/i18n";

/**
 * dnd-kit handlers for the project list — mirrors useTaskDragHandlers
 * in filtered-task-list-view.tsx.
 *
 *  - `onDragOver` calls `move()` to re-derive the visible array as the
 *    user drags; this makes the unmoved siblings visually shift, which
 *    is the affordance that drag-to-reorder is actually working.
 *  - `preview` holds that in-flight order; `effective = preview ?? initial`
 *    is what we render, so the dragged row doesn't snap back when
 *    released before the optimistic mutation lands in `initial`.
 *  - `pendingRef` keeps the preview alive across that one-frame gap.
 *    Once `initial` reflects the new orderNum we wrote, we clear it.
 *  - Neighbors are read from `effective` so the new orderNum lands the
 *    project where the user actually saw it, not where the un-moved
 *    server list says it is.
 */
function useProjectDragHandlers(initial: Project[]) {
  const updateProject = useUpdateProject();
  const [preview, setPreview] = useState<Project[] | null>(null);
  const pendingRef = useRef<{ projectId: string; orderNum: number } | null>(
    null,
  );
  const effective = preview ?? initial;

  useEffect(() => {
    const pending = pendingRef.current;
    if (!pending) return;
    const p = initial.find((x) => x.id === pending.projectId);
    // Clear when the optimistic write landed OR when the row vanished
    // from the live query (deleted/archived mid-drag) — without the
    // latter, `preview` would freeze the stale order forever.
    if (!p || p.orderNum === pending.orderNum) {
      pendingRef.current = null;
      setPreview(null);
    }
  }, [initial]);

  function handleDragOver(event: DragOverEvent) {
    const sd = event.operation.source?.data as
      | { type?: string; project?: Project }
      | undefined;
    if (sd?.type !== "project" || !sd.project) return;
    const next = move(effective, event) as Project[];
    setPreview(next);
  }

  function handleDragEnd(event: DragEndEvent) {
    const sd = event.operation.source?.data as
      | { type?: string; project?: Project }
      | undefined;
    const source = sd?.project;
    if (event.canceled || !source) {
      setPreview(null);
      return;
    }
    const idx = effective.findIndex((p) => p.id === source.id);
    if (idx === -1) {
      setPreview(null);
      return;
    }
    const before = effective[idx - 1];
    const after = effective[idx + 1];
    const beforeOrder = before?.orderNum ?? null;
    const afterOrder = after?.orderNum ?? null;
    const newOrderNum = getPositionBetween(beforeOrder, afterOrder);
    if (newOrderNum === source.orderNum) {
      setPreview(null);
      return;
    }
    pendingRef.current = { projectId: source.id, orderNum: newOrderNum };
    updateProject.mutate({ projectId: source.id, orderNum: newOrderNum });
  }

  return { effective, handleDragOver, handleDragEnd };
}

function ProjectRow({
  project,
  index,
  isStalled,
}: {
  project: Project;
  index: number;
  isStalled: boolean;
}) {
  const navigate = useNavigate();
  const { ref, isDragging } = useSortable({
    id: project.id,
    index,
    type: "project",
    accept: "project",
    group: PROJECTS_GROUP,
    data: { type: "project", project },
    plugins: SORTABLE_PLUGINS,
  });

  // Row shape mirrors SortableTaskItem / KanbanCard: a div with
  // ref={ref} + role="button" + onClick that navigates programmatically.
  // No <Link> — anchors capture pointer events for native drag-image
  // before dnd-kit's PointerSensor can activate, which is why the
  // earlier "wrap in <Link>" attempt couldn't drag at all.
  return (
    <div
      ref={ref}
      role="button"
      tabIndex={0}
      onClick={() => navigate(`/projects/${project.id}`)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          navigate(`/projects/${project.id}`);
        }
      }}
      className={`group relative flex cursor-pointer items-start gap-3 rounded-md border border-border bg-background px-4 py-3 pl-7 transition hover:bg-accent/30 ${
        isDragging ? "opacity-60" : ""
      }`}
    >
      <button
        type="button"
        aria-label="Drag to reorder"
        // stopPropagation so clicking the handle doesn't navigate.
        onClick={(e) => e.stopPropagation()}
        className="absolute left-1 top-1/2 z-10 flex h-6 w-4 -translate-y-1/2 cursor-grab items-center justify-center opacity-0 transition group-hover:opacity-100 focus:opacity-100"
      >
        <GripVertical className="h-3.5 w-3.5 text-muted-foreground" />
      </button>
      <Folder className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <span className="min-w-0 truncate">{project.name}</span>
          {isStalled && <NoNextActionDot />}
        </div>
        {project.description && (
          <div className="mt-0.5 text-xs text-muted-foreground line-clamp-2">
            {project.description}
          </div>
        )}
      </div>
      <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
        {project.status}
      </span>
    </div>
  );
}

export default function ProjectsPage() {
  const { t } = useI18n();
  const { data: projects = [], isLoading } = useProjects();
  const { data: tasks = [] } = useTasks({ includeArchived: false });
  const stalledIds = useMemo(() => {
    const set = new Set<string>();
    for (const project of projects) {
      if (project.status !== "active") continue;
      if (isStalledProject(project.id, tasks)) set.add(project.id);
    }
    return set;
  }, [projects, tasks]);
  const [createOpen, setCreateOpen] = useState(false);

  const sortedProjects = useMemo(() => sortProjectsByOrder(projects), [projects]);

  const dnd = useProjectDragHandlers(sortedProjects);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-border px-6 py-4">
        <h1 className="text-xl font-semibold">{t("projects.title")}</h1>
        <Button size="sm" onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" />
          {t("projects.add")}
        </Button>
      </div>
      <div className="flex-1 overflow-y-auto px-6 py-4">
        {isLoading ? (
          <div className="text-sm text-muted-foreground">
            {t("common.loading")}
          </div>
        ) : sortedProjects.length === 0 ? (
          <div className="rounded-md border border-dashed border-border px-4 py-12 text-center text-sm text-muted-foreground">
            {t("projects.empty")}
          </div>
        ) : (
          <DragDropProvider
            onDragOver={dnd.handleDragOver}
            onDragEnd={dnd.handleDragEnd}
          >
            <div className="flex flex-col gap-2">
              {dnd.effective.map((project, index) => (
                <ProjectRow
                  key={project.id}
                  project={project}
                  index={index}
                  isStalled={stalledIds.has(project.id)}
                />
              ))}
            </div>
          </DragDropProvider>
        )}
      </div>
      <ProjectCreateDialog open={createOpen} onOpenChange={setCreateOpen} />
    </div>
  );
}
