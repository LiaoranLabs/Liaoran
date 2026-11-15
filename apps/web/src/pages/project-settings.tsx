import { ArrowLeft, FolderCog, Save, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  useDeleteProject,
  useProject,
  useUpdateProject,
} from "@/hooks/use-projects";
import { useI18n } from "@/lib/i18n";
import { useCurrentSpace } from "@/hooks/use-spaces";

function SettingsLoading() {
  return (
    <div className="space-y-6 p-6">
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

export default function ProjectSettingsPage() {
  const { canWrite } = useCurrentSpace();
  const { projectId } = useParams<{ projectId: string }>();
  const { t } = useI18n();
  const { data: project, isLoading } = useProject(projectId ?? "");
  const updateProject = useUpdateProject();
  const deleteProject = useDeleteProject();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");

  useEffect(() => {
    setName(project?.name ?? "");
    setDescription(project?.description ?? "");
  }, [project?.name, project?.description]);

  if (!projectId) return null;
  if (isLoading || !project) return <SettingsLoading />;

  const dirty =
    name.trim() !== project.name ||
    (description.trim() || "") !== (project.description ?? "");

  return (
    <div className="space-y-6 p-6">
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-2">
          <Link
            to={`/projects/${projectId}`}
            className="inline-flex items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
            {t("projectSettings.backToProject")}
          </Link>
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <FolderCog className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">
                {t("projectSettings.title")}
              </h1>
              <p className="text-sm text-muted-foreground">
                {t("projectSettings.subtitle")}
              </p>
            </div>
          </div>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t("projectSettings.general")}</CardTitle>
          <CardDescription>
            {t("projectSettings.generalDescription")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="project-name">
              {t("projectSettings.projectName")}
            </Label>
            <Input
              id="project-name"
              disabled={!canWrite}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("projectSettings.projectNamePlaceholder")}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="project-description">
              {t("projectSettings.description")}
            </Label>
            <Textarea
              id="project-description"
              disabled={!canWrite}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t("projectSettings.descriptionPlaceholder")}
              rows={4}
            />
          </div>
          <div className="flex justify-end">
            <Button
              disabled={!canWrite || !dirty || updateProject.isPending}
              onClick={() =>
                updateProject.mutate({
                  projectId,
                  name: name.trim(),
                  description: description.trim() || null,
                })
              }
            >
              <Save className="h-4 w-4" />
              {t("projectSettings.saveChanges")}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="border-destructive/30">
        <CardHeader>
          <CardTitle className="text-destructive">
            {t("projectSettings.dangerZone")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-between rounded-lg border border-border p-4">
            <div>
              <p className="text-sm font-medium">
                {t("projectSettings.deleteProject")}
              </p>
              <p className="text-xs text-muted-foreground">
                {t("projectSettings.deleteDescription")}
              </p>
            </div>
            <Button
              variant="destructive"
              size="sm"
              disabled={deleteProject.isPending || !canWrite}
              onClick={() => {
                if (
                  !window.confirm(
                    t("projectSettings.deleteProjectConfirm").replace(
                      "{name}",
                      project.name,
                    ),
                  )
                )
                  return;
                deleteProject.mutate(projectId, {
                  onSuccess: () => navigate("/projects"),
                });
              }}
            >
              <Trash2 className="h-4 w-4" />
              {deleteProject.isPending
                ? t("common.deleting")
                : t("projectSettings.deleteProjectAction")}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
