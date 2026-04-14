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
} from "@/hooks/use-workspaces";
import { Archive, ArrowLeft, FolderCog, FolderOpen, Plus, Save, Star, Trash2 } from "lucide-react";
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
  const { data: workspaces = [] } = useProjectWorkspaces(projectId);
  const createWorkspace = useCreateWorkspace(projectId);
  const updateWorkspace = useUpdateWorkspace(projectId);
  const deleteWorkspace = useDeleteWorkspace(projectId);
  const [newName, setNewName] = useState("");
  const [newPath, setNewPath] = useState("");
  const [pickerError, setPickerError] = useState<string | null>(null);
  const isAdmin = currentRole === "admin" || currentRole === "editor";
  const canBrowseForDirectory = hasDesktopDirectoryPicker();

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
        title: "Choose a workspace folder",
        defaultPath: newPath.trim() || undefined,
      });
      if (selectedPath) {
        setNewPath(selectedPath);
      }
    } catch (error) {
      console.error("Failed to choose workspace folder", error);
      setPickerError("Could not open the desktop folder picker. You can still paste the path manually.");
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FolderOpen className="h-5 w-5" />
          Workspaces
        </CardTitle>
        <CardDescription>
          Directories where AI agents read/write files and run commands. The default workspace is used for new agent tasks.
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
                    Default
                  </Badge>
                )}
              </div>
              <p className="truncate font-mono text-xs text-muted-foreground">{ws.path}</p>
            </div>
            {isAdmin && (
              <div className="flex items-center gap-1">
                {ws.isDefault !== 1 && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    title="Set as default"
                    onClick={() =>
                      updateWorkspace.mutate({ workspaceId: ws.id, isDefault: true })
                    }
                  >
                    <Star className="h-3 w-3" />
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="text-destructive hover:text-destructive"
                  onClick={() => {
                    if (confirm(`Remove workspace "${ws.name}"?`)) {
                      deleteWorkspace.mutate(ws.id);
                    }
                  }}
                >
                  <Trash2 className="h-3 w-3" />
                </Button>
              </div>
            )}
          </div>
        ))}

        {workspaces.length === 0 && (
          <p className="py-4 text-center text-sm text-muted-foreground">
            No workspaces configured. Agents will use a default directory.
          </p>
        )}

        {isAdmin && (
          <div className="rounded-lg border border-dashed border-border p-4">
            <div className="mb-3 flex items-center gap-2">
              <Plus className="h-4 w-4 text-muted-foreground" />
              <h4 className="text-sm font-medium">Add Workspace</h4>
            </div>
            <div
              className={
                canBrowseForDirectory
                  ? "grid gap-3 md:grid-cols-[1fr_2fr_auto_auto]"
                  : "grid gap-3 md:grid-cols-[1fr_2fr_auto]"
              }
            >
              <Input
                placeholder="Name (e.g. Frontend)"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="h-9"
              />
              <Input
                placeholder={canBrowseForDirectory ? "Choose a folder or paste a path" : "/absolute/path/to/project"}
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
                  Browse…
                </Button>
              )}
              <Button
                type="button"
                className="h-9"
                disabled={!newName.trim() || !newPath.trim() || createWorkspace.isPending}
                onClick={handleAdd}
              >
                Add
              </Button>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {canBrowseForDirectory
                ? "Desktop app: use Browse to pick a local folder, or paste a path manually."
                : "Enter the absolute path to the project folder."}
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
            Back to project
          </Link>
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <FolderCog className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">Project Settings</h1>
              <p className="text-sm text-muted-foreground">
                Manage project properties and the AI agent team assigned to this project.
              </p>
            </div>
          </div>
        </div>
        <Badge variant="outline">{project.role}</Badge>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>General</CardTitle>
          <CardDescription>
            Update the project name and background URL.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="project-name">Project Name</Label>
              <Input
                id="project-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Project name"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="project-background">Background URL</Label>
              <Input
                id="project-background"
                value={backgroundUrl}
                onChange={(e) => setBackgroundUrl(e.target.value)}
                placeholder="https://..."
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="project-description">Description</Label>
            <Textarea
              id="project-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe the project goals, tech stack, and context so AI agents understand what they're working on..."
              rows={4}
            />
            <p className="text-xs text-muted-foreground">
              This description is shown to AI agents when they view the project, helping them understand the codebase and goals.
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
              Save Changes
            </Button>
          </div>
        </CardContent>
      </Card>

      <WorkspacesSection projectId={projectId} currentRole={project.role} />

      <Card>
        <CardHeader>
          <CardTitle>Team</CardTitle>
          <CardDescription>
            Each project has its own AI team and one PM agent.
          </CardDescription>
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
          <CardTitle className="text-destructive">Danger Zone</CardTitle>
          <CardDescription>
            Irreversible actions that affect the entire project.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {project.archivedAt ? (
            <div className="flex items-center justify-between rounded-lg border border-border p-4">
              <div>
                <p className="text-sm font-medium">Unarchive project</p>
                <p className="text-xs text-muted-foreground">Restore this project and all its boards.</p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => updateProject.mutate({ projectId: projectId!, archived: false })}
              >
                <Archive className="mr-2 h-4 w-4" />
                Unarchive
              </Button>
            </div>
          ) : (
            <div className="flex items-center justify-between rounded-lg border border-border p-4">
              <div>
                <p className="text-sm font-medium">Archive project</p>
                <p className="text-xs text-muted-foreground">All boards, lists, and cards will be archived.</p>
              </div>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  if (!confirm(`Archive project "${project.name}"? All boards, lists, and cards will be archived.`)) return;
                  updateProject.mutate({ projectId: projectId!, archived: true });
                  navigate("/projects");
                }}
              >
                <Archive className="mr-2 h-4 w-4" />
                Archive Project
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
