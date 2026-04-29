import { ArrowLeft, Settings } from "lucide-react";
import { Link, useParams } from "react-router";
import { KanbanBoard } from "@/components/projects/kanban-board";
import { ProjectTeamPanel } from "@/components/projects/project-team-panel";
import { Button } from "@/components/ui/button";
import { useProject } from "@/hooks/use-projects";
import { useI18n } from "@/lib/i18n";

export default function ProjectDetailPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { t } = useI18n();
  const { data: project, isLoading } = useProject(projectId ?? "");

  if (!projectId) {
    return null;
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
        <Button variant="ghost" size="sm" asChild>
          <Link to={`/projects/${projectId}/settings`}>
            <Settings className="h-4 w-4" />
            {t("projectSettings.title")}
          </Link>
        </Button>
      </div>
      <ProjectTeamPanel projectId={projectId} />
      <div className="min-h-0 flex-1">
        <KanbanBoard projectId={projectId} />
      </div>
    </div>
  );
}
