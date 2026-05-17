import { getPositionBetween, type Project } from "@liaoran/shared";
import {
  DragDropProvider,
  type DragEndEvent,
} from "@dnd-kit/react";
import { useSortable } from "@dnd-kit/react/sortable";
import { Folder, GripVertical, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { ProjectCreateDialog } from "@/components/projects/project-create-dialog";
import { SORTABLE_PLUGINS } from "@/components/projects/dnd";
import { Button } from "@/components/ui/button";
import { useProjects, useUpdateProject } from "@/hooks/use-projects";
import { useI18n } from "@/lib/i18n";

const PROJECT_DND_GROUP = "projects-page";

function ProjectRow({
  project,
  index,
}: {
  project: Project;
  index: number;
}) {
  const { ref, isDragging } = useSortable({
    id: project.id,
    index,
    type: "project",
    accept: "project",
    group: PROJECT_DND_GROUP,
    data: { type: "project", project },
    plugins: SORTABLE_PLUGINS,
  });

  return (
    <div
      ref={ref}
      className={`group relative flex items-start gap-3 rounded-md border border-border bg-background px-4 py-3 transition hover:bg-accent/30 ${
        isDragging ? "opacity-60" : ""
      }`}
    >
      {/* Drag handle in the left gutter; hover-revealed so the resting
          row is uncluttered. */}
      <button
        type="button"
        aria-label="Drag to reorder"
        className="absolute left-1 top-1/2 flex h-6 w-4 -translate-y-1/2 cursor-grab items-center justify-center opacity-0 transition group-hover:opacity-100 focus:opacity-100"
      >
        <GripVertical className="h-3.5 w-3.5 text-muted-foreground" />
      </button>
      <Link
        to={`/projects/${project.id}`}
        // Wrap the row body in a Link so click-anywhere navigates;
        // drag is on the gutter handle only so a starting drag won't
        // misfire as a click.
        onClick={(e) => {
          // useSortable suppresses synthetic clicks during drag, but
          // double-check for the rare case it leaks through.
          if (isDragging) e.preventDefault();
        }}
        className="flex flex-1 items-start gap-3 pl-3"
      >
        <Folder className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium">{project.name}</div>
          {project.description && (
            <div className="mt-0.5 text-xs text-muted-foreground line-clamp-2">
              {project.description}
            </div>
          )}
        </div>
        <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
          {project.status}
        </span>
      </Link>
    </div>
  );
}

export default function ProjectsPage() {
  const { t } = useI18n();
  const { data: projects = [], isLoading } = useProjects();
  const updateProject = useUpdateProject();
  const [createOpen, setCreateOpen] = useState(false);

  // Sort by user-chosen orderNum (set via drag-and-drop below). null
  // sorts last with createdAt as the tiebreaker — matches the cloud's
  // server-side ordering and the mobile Manage projects screen.
  const sortedProjects = useMemo(() => {
    return [...projects].sort((a, b) => {
      const ao = a.orderNum ?? Number.POSITIVE_INFINITY;
      const bo = b.orderNum ?? Number.POSITIVE_INFINITY;
      if (ao !== bo) return ao - bo;
      const aCreated = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const bCreated = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return aCreated - bCreated;
    });
  }, [projects]);

  function handleDragEnd(event: DragEndEvent) {
    const sourceData = event.operation.source?.data as
      | { type?: string; project?: Project }
      | undefined;
    const project = sourceData?.project;
    if (event.canceled || !project) return;
    const targetIdx = (event.operation.target?.data as
      | { sortable?: { index?: number } }
      | undefined)?.sortable?.index;
    if (typeof targetIdx !== "number") return;
    const without = sortedProjects.filter((p) => p.id !== project.id);
    const before = without[targetIdx - 1]?.orderNum ?? null;
    const after = without[targetIdx]?.orderNum ?? null;
    const newOrderNum = getPositionBetween(before, after);
    updateProject.mutate({ projectId: project.id, orderNum: newOrderNum });
  }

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
          <DragDropProvider onDragEnd={handleDragEnd}>
            <div className="flex flex-col gap-2">
              {sortedProjects.map((project, index) => (
                <ProjectRow
                  key={project.id}
                  project={project}
                  index={index}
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
