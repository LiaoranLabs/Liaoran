import { AgentTeamList } from "@/components/project/agent-team-list";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { useProject, useUpdateProject } from "@/hooks/use-projects";
import { chooseDirectory, hasDesktopDirectoryPicker } from "@/lib/desktop";
import {
  useProjectWorkspaces,
  useCreateWorkspace,
  useUpdateWorkspace,
  useDeleteWorkspace,
  useOpenWorkspaceDir,
} from "@/hooks/use-workspaces";
import { useI18n } from "@/lib/i18n";
import { Archive, ArrowLeft, FolderCog, FolderOpen, Plus, Save, Settings2, ShieldAlert, Star, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

function SettingsLoading() {
  return (
    <div className="space-y-6 p-6">
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

function WorkspacesSection({ projectId, currentRole }: { projectId: string; currentRole: string }) {
  const { t } = useI18n();
  const { data: workspaces = [] } = useProjectWorkspaces(projectId);
  const createWorkspace = useCreateWorkspace(projectId);
  const updateWorkspace = useUpdateWorkspace(projectId);
  const deleteWorkspace = useDeleteWorkspace(projectId);
  const openWorkspaceDir = useOpenWorkspaceDir(projectId);
  const [newName, setNewName] = useState("");
  const [newPath, setNewPath] = useState("");
  const [pickerError, setPickerError] = useState<string | null>(null);
  const isAdmin = currentRole === "admin" || currentRole === "editor";
  const canBrowseForDirectory = hasDesktopDirectoryPicker();

  async function handleOpenWorkspace(workspaceId: string) {
    try {
      await openWorkspaceDir.mutateAsync(workspaceId);
    } catch {
      alert(t("projectSettings.openWorkspaceError"));
    }
  }

  async function handleAdd() {
    if (!newName.trim() || !newPath.trim()) return;
    await createWorkspace.mutateAsync({
      name: newName.trim(),
      path: newPath.trim(),
      isDefault: workspaces.length === 0, // First workspace is default
    });
    setNewName("");
    setNewPath("");
    setPickerError(null);
  }

  async function handleBrowseForWorkspace() {
    try {
      setPickerError(null);
      const selectedPath = await chooseDirectory({
        title: t("projectSettings.workspacePickerTitle"),
        defaultPath: newPath.trim() || undefined,
      });
      if (selectedPath) {
        setNewPath(selectedPath);
      }
    } catch (error) {
      console.error("Failed to choose workspace folder", error);
      setPickerError(t("projectSettings.workspacePickerError"));
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FolderOpen className="h-5 w-5" />
          {t("projectSettings.workspaces")}
        </CardTitle>
        <CardDescription>
          {t("projectSettings.workspacesDescription")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {workspaces.map((ws) => (
          <div
            key={ws.id}
            className="flex items-center gap-3 rounded-lg border border-border px-3 py-2"
          >
            <FolderOpen className="h-4 w-4 shrink-0 text-muted-foreground" />
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium">{ws.name}</span>
                {ws.isDefault === 1 && (
                  <Badge variant="secondary" className="text-[10px] gap-1">
                    <Star className="h-2.5 w-2.5" />
                    {t("projectSettings.default")}
                  </Badge>
                )}
              </div>
              <p className="truncate font-mono text-xs text-muted-foreground">{ws.path}</p>
            </div>
            <div className="flex items-center gap-1">
              {isAdmin && ws.isDefault !== 1 && (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  title={t("projectSettings.setAsDefault")}
                  onClick={() =>
                    updateWorkspace.mutate({ workspaceId: ws.id, isDefault: true })
                  }
                >
                  <Star className="h-3 w-3" />
                </Button>
              )}
              <Badge
                variant="outline"
                role="button"
                tabIndex={0}
                title={t("projectSettings.openWorkspace")}
                aria-label={t("projectSettings.openWorkspace")}
                className="cursor-pointer p-1 hover:bg-accent hover:text-accent-foreground"
                onClick={() => handleOpenWorkspace(ws.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    handleOpenWorkspace(ws.id);
                  }
                }}
              >
                <FolderOpen className="h-3 w-3" />
              </Badge>
              {isAdmin && (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="text-destructive hover:text-destructive"
                  onClick={() => {
                    if (confirm(`${t("projectSettings.removeWorkspaceConfirmPrefix")}${ws.name}${t("projectSettings.removeWorkspaceConfirmMiddle")}${t("projectSettings.removeWorkspaceConfirmSuffix")}`)) {
                      deleteWorkspace.mutate(ws.id);
                    }
                  }}
                >
                  <Trash2 className="h-3 w-3" />
                </Button>
              )}
            </div>
          </div>
        ))}

        {workspaces.length === 0 && (
          <p className="py-4 text-center text-sm text-muted-foreground">
            {t("projectSettings.noWorkspaces")}
          </p>
        )}

        {isAdmin && (
          <div className="rounded-lg border border-dashed border-border p-4">
            <div className="mb-3 flex items-center gap-2">
              <Plus className="h-4 w-4 text-muted-foreground" />
              <h4 className="text-sm font-medium">{t("projectSettings.addWorkspace")}</h4>
            </div>
            <div
              className={
                canBrowseForDirectory
                  ? "grid gap-3 md:grid-cols-[1fr_2fr_auto_auto]"
                  : "grid gap-3 md:grid-cols-[1fr_2fr_auto]"
              }
            >
              <Input
                placeholder={t("projectSettings.workspaceNamePlaceholder")}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="h-9"
              />
              <Input
                placeholder={canBrowseForDirectory ? t("projectSettings.workspacePathPlaceholderDesktop") : t("projectSettings.workspacePathPlaceholderManual")}
                value={newPath}
                onChange={(e) => setNewPath(e.target.value)}
                className="h-9 font-mono text-sm"
              />
              {canBrowseForDirectory && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-9"
                  onClick={handleBrowseForWorkspace}
                >
                  {t("projectSettings.browse")}
                </Button>
              )}
              <Button
                type="button"
                className="h-9"
                disabled={!newName.trim() || !newPath.trim() || createWorkspace.isPending}
                onClick={handleAdd}
              >
                {t("projectSettings.add")}
              </Button>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {canBrowseForDirectory
                ? t("projectSettings.desktopBrowseHint")
                : t("projectSettings.manualPathHint")}
            </p>
            {pickerError && (
              <p className="mt-1 text-xs text-destructive">{pickerError}</p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function ProjectSettingsPage() {
  const { projectId } = useParams();
  const { t } = useI18n();
  const { data: project, isLoading } = useProject(projectId ?? "");
  const updateProject = useUpdateProject();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [backgroundUrl, setBackgroundUrl] = useState("");

  useEffect(() => {
    setName(project?.name ?? "");
    setDescription(project?.description ?? "");
    setBackgroundUrl(project?.backgroundUrl ?? "");
  }, [project?.name, project?.description, project?.backgroundUrl]);

  if (!projectId) return null;
  if (isLoading || !project) return <SettingsLoading />;

  const dirty =
    name.trim() !== project.name ||
    (description.trim() || "") !== (project.description ?? "") ||
    (backgroundUrl.trim() || "") !== (project.backgroundUrl ?? "");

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
              <h1 className="text-2xl font-semibold tracking-tight">{t("projectSettings.title")}</h1>
              <p className="text-sm text-muted-foreground">{t("projectSettings.subtitle")}</p>
            </div>
          </div>
        </div>
        <Badge variant="outline">{project.role}</Badge>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t("projectSettings.general")}</CardTitle>
          <CardDescription>{t("projectSettings.generalDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="project-name">{t("projectSettings.projectName")}</Label>
              <Input
                id="project-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("projectSettings.projectNamePlaceholder")}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="project-background">{t("projectSettings.backgroundUrl")}</Label>
              <Input
                id="project-background"
                value={backgroundUrl}
                onChange={(e) => setBackgroundUrl(e.target.value)}
                placeholder="https://..."
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="project-description">{t("projectSettings.description")}</Label>
            <Textarea
              id="project-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t("projectSettings.descriptionPlaceholder")}
              rows={4}
            />
            <p className="text-xs text-muted-foreground">
              {t("projectSettings.descriptionHelp")}
            </p>
          </div>
          <div className="flex justify-end">
            <Button
              disabled={!dirty || updateProject.isPending}
              onClick={() =>
                updateProject.mutate({
                  projectId,
                  name: name.trim(),
                  description: description.trim() || null,
                  backgroundUrl: backgroundUrl.trim() || null,
                })
              }
            >
              <Save className="mr-2 h-4 w-4" />
              {t("projectSettings.saveChanges")}
            </Button>
          </div>
        </CardContent>
      </Card>

      <WorkspacesSection projectId={projectId} currentRole={project.role} />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-destructive" />
            {t("projectSettings.sandboxNoticeTitle")}
          </CardTitle>
          <CardDescription>{t("projectSettings.sandboxNoticeDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 rounded-lg border border-destructive/20 bg-destructive/5 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium text-foreground">{t("projectSettings.openGlobalSettings")}</p>
            <p className="text-sm text-muted-foreground">{t("settings.disableSandboxHelp")}</p>
          </div>
          <Button variant="outline" size="sm" asChild>
            <Link to="/settings">
              <Settings2 className="mr-2 h-4 w-4" />
              {t("projectSettings.openGlobalSettings")}
            </Link>
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("projectSettings.team")}</CardTitle>
          <CardDescription>{t("projectSettings.teamDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <AgentTeamList
            projectId={projectId}
            currentRole={project.role}
            pmAgentId={project.pmAgentId}
            onPmChange={(pmAgentId) =>
              updateProject.mutate({
                projectId,
                pmAgentId,
              })
            }
          />
        </CardContent>
      </Card>

      <Card className="border-destructive/30">
        <CardHeader>
          <CardTitle className="text-destructive">{t("projectSettings.dangerZone")}</CardTitle>
        </CardHeader>
        <CardContent>
          {project.archivedAt ? (
            <div className="flex items-center justify-between rounded-lg border border-border p-4">
              <div>
                <p className="text-sm font-medium">{t("projectSettings.unarchiveProject")}</p>
                <p className="text-xs text-muted-foreground">{t("projectSettings.unarchiveDescription")}</p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => updateProject.mutate({ projectId: projectId!, archived: false })}
              >
                <Archive className="mr-2 h-4 w-4" />
                {t("projectSettings.unarchive")}
              </Button>
            </div>
          ) : (
            <div className="flex items-center justify-between rounded-lg border border-border p-4">
              <div>
                <p className="text-sm font-medium">{t("projectSettings.archiveProject")}</p>
                <p className="text-xs text-muted-foreground">{t("projectSettings.archiveDescription")}</p>
              </div>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  if (!confirm(`${t("projectSettings.archiveProjectConfirmPrefix")}${project.name}${t("projectSettings.archiveProjectConfirmMiddle")}${t("projectSettings.archiveProjectConfirmSuffix")}`)) return;
                  updateProject.mutate({ projectId: projectId!, archived: true });
                  navigate("/projects");
                }}
              >
                <Archive className="mr-2 h-4 w-4" />
                {t("projectSettings.archiveProjectAction")}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
