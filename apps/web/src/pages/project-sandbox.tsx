import { Box } from "lucide-react";
import { Link, useParams } from "react-router";
import { WorkbenchPage } from "@/components/sandbox/workbench-page";
import { Button } from "@/components/ui/button";
import { useProject } from "@/hooks/use-projects";
import { useProjectSandbox } from "@/hooks/use-sandbox";
import { useI18n } from "@/lib/i18n";

export default function ProjectSandboxPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { t } = useI18n();
  const { data: project } = useProject(projectId ?? "");
  const sandbox = useProjectSandbox(projectId ?? null);
  if (!projectId) return null;
  // No workbench: don't mount the page (its reviving calls would 403);
  // point at the create flow in project settings instead.
  if (!sandbox.isLoading && !sandbox.entry) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <Box className="h-10 w-10 text-muted-foreground/60" />
        <p className="text-sm font-medium">
          {t("sandbox.project.notCreatedTitle")}
        </p>
        <p className="text-xs text-muted-foreground">
          {t("sandbox.project.notCreatedHint")}
        </p>
        <Button
          size="sm"
          variant="outline"
          render={<Link to={`/projects/${projectId}/settings`} />}
        >
          {t("projectSettings.title")}
        </Button>
      </div>
    );
  }
  return (
    <WorkbenchPage
      target={{ projectId }}
      title={t("sandbox.project.open")}
      backTo={`/projects/${projectId}`}
      backLabel={project?.name ?? t("projects.title")}
    />
  );
}
