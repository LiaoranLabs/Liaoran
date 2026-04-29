import { Folder, Plus } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { ProjectCreateDialog } from "@/components/projects/project-create-dialog";
import { Button } from "@/components/ui/button";
import { useProjects } from "@/hooks/use-projects";
import { useI18n } from "@/lib/i18n";

export default function ProjectsPage() {
  const { t } = useI18n();
  const { data: projects = [], isLoading } = useProjects();
  const [createOpen, setCreateOpen] = useState(false);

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
          <div className="text-sm text-muted-foreground">{t("common.loading")}</div>
        ) : projects.length === 0 ? (
          <div className="rounded-md border border-dashed border-border px-4 py-12 text-center text-sm text-muted-foreground">
            {t("projects.empty")}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {projects.map((project) => (
              <Link
                key={project.id}
                to={`/projects/${project.id}`}
                className="flex items-start gap-3 rounded-md border border-border bg-background px-4 py-3 hover:bg-accent/30"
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
                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                  {project.status}
                </span>
              </Link>
            ))}
          </div>
        )}
      </div>
      <ProjectCreateDialog open={createOpen} onOpenChange={setCreateOpen} />
    </div>
  );
}
