import { ArrowLeft, Box, FolderCog, Save, Trash2 } from "lucide-react";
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
import { Badge } from "@/components/ui/badge";
import {
  useDeleteProject,
  useProject,
  useUpdateProject,
} from "@/hooks/use-projects";
import {
  sandboxStatusChip,
  useProjectSandbox,
  useSandboxCreate,
  useSandboxPurge,
  useSandboxStop,
} from "@/hooks/use-sandbox";
import { UpgradeDialog } from "@/components/billing/upgrade-dialog";
import { getApiQuotaError, formatQuotaError } from "@/lib/billing-errors";
import { useI18n } from "@/lib/i18n";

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
  const { projectId } = useParams<{ projectId: string }>();
  const { t } = useI18n();
  const { data: project, isLoading } = useProject(projectId ?? "");
  const updateProject = useUpdateProject();
  const deleteProject = useDeleteProject();
  const sandbox = useProjectSandbox(projectId);
  const createSandbox = useSandboxCreate();
  const purgeSandbox = useSandboxPurge();
  const stopSandbox = useSandboxStop({ projectId: projectId ?? "" });
  const [sandboxError, setSandboxError] = useState<string | null>(null);
  const [upgradePrompt, setUpgradePrompt] = useState<string | null>(null);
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
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t("projectSettings.descriptionPlaceholder")}
              rows={4}
            />
          </div>
          <div className="flex justify-end">
            <Button
              disabled={!dirty || updateProject.isPending}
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

      <Card>
        <CardHeader>
          <CardTitle>{t("projectSettings.sandbox")}</CardTitle>
          <CardDescription>
            {t("projectSettings.sandboxDescription")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {sandbox.entry ? (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-4">
              <Box className="h-4 w-4 shrink-0 text-muted-foreground" />
              <Badge variant={sandboxStatusChip(sandbox.entry.status, t).tone}>
                {sandboxStatusChip(sandbox.entry.status, t).label}
              </Badge>
              <span className="text-xs text-muted-foreground">
                {t("sandbox.settings.lastUsed")}{" "}
                {new Date(sandbox.entry.lastUsedAt).toLocaleString()}
              </span>
              <div className="ml-auto flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  render={<Link to={`/projects/${projectId}/sandbox`} />}
                >
                  {t("projectSettings.sandboxOpen")}
                </Button>
                {sandbox.entry.status === "running" && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={stopSandbox.isPending}
                    onClick={() => stopSandbox.mutate()}
                  >
                    {t("sandbox.panel.stop")}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive"
                  // A running container must be stopped first — deleting it
                  // live could leave the container running against the
                  // instance cap after its registry row is gone.
                  disabled={
                    purgeSandbox.isPending ||
                    sandbox.entry.status === "running"
                  }
                  title={
                    sandbox.entry.status === "running"
                      ? t("sandbox.settings.stopBeforeDelete")
                      : undefined
                  }
                  onClick={() => {
                    if (window.confirm(t("sandbox.settings.purgeConfirm"))) {
                      purgeSandbox.mutate(sandbox.entry!.sandboxKey);
                    }
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                  {t("sandbox.settings.purge")}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-border p-4">
              <p className="text-xs text-muted-foreground">
                {t("sandbox.project.notCreatedTitle")}
              </p>
              <Button
                size="sm"
                disabled={createSandbox.isPending || sandbox.isLoading}
                onClick={() => {
                  if (!window.confirm(t("projectSettings.sandboxCreateConfirm"))) {
                    return;
                  }
                  setSandboxError(null);
                  createSandbox.mutate(projectId, {
                    onError: (e) => {
                      // A billing-limit failure (e.g. sandbox not in the
                      // current plan) opens the upgrade dialog instead of
                      // showing a dead-end inline error.
                      const quotaError = getApiQuotaError(e);
                      if (quotaError) {
                        setUpgradePrompt(
                          formatQuotaError(t, e) ?? quotaError.error,
                        );
                        return;
                      }
                      setSandboxError(
                        t("projectSettings.sandboxCreateFailed").replace(
                          "{error}",
                          e instanceof Error ? e.message : String(e),
                        ),
                      );
                    },
                  });
                }}
              >
                <Box className="h-4 w-4" />
                {createSandbox.isPending
                  ? t("common.loading")
                  : t("projectSettings.sandboxCreate")}
              </Button>
              {sandboxError && (
                <p className="w-full text-xs text-destructive">{sandboxError}</p>
              )}
            </div>
          )}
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
              disabled={deleteProject.isPending}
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

      <UpgradeDialog
        open={upgradePrompt !== null}
        onOpenChange={(open) => {
          if (!open) setUpgradePrompt(null);
        }}
        description={upgradePrompt ?? ""}
      />
    </div>
  );
}
