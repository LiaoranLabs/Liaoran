import { AgentTeamList } from "@/components/project/agent-team-list";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useProject, useUpdateProject } from "@/hooks/use-projects";
import { ArrowLeft, FolderCog, Save } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";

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
  const { projectId } = useParams();
  const { data: project, isLoading } = useProject(projectId ?? "");
  const updateProject = useUpdateProject();
  const [name, setName] = useState("");
  const [backgroundUrl, setBackgroundUrl] = useState("");
  const [workspacePath, setWorkspacePath] = useState("");

  useEffect(() => {
    setName(project?.name ?? "");
    setBackgroundUrl(project?.backgroundUrl ?? "");
    setWorkspacePath((project as { workspacePath?: string })?.workspacePath ?? "");
  }, [project?.name, project?.backgroundUrl, (project as { workspacePath?: string })?.workspacePath]);

  if (!projectId) return null;
  if (isLoading || !project) return <SettingsLoading />;

  const dirty =
    name.trim() !== project.name ||
    (backgroundUrl.trim() || "") !== (project.backgroundUrl ?? "") ||
    (workspacePath.trim() || "") !== ((project as { workspacePath?: string })?.workspacePath ?? "");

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
            <Label htmlFor="project-workspace">Agent Workspace Path</Label>
            <Input
              id="project-workspace"
              value={workspacePath}
              onChange={(e) => setWorkspacePath(e.target.value)}
              placeholder="/home/user/projects/my-app"
              className="font-mono text-sm"
            />
            <p className="text-xs text-muted-foreground">
              Absolute path to the directory where AI agents will work (read/write files, run commands).
              If empty, agents use a default workspace under the server's workspaces directory.
            </p>
          </div>
          <div className="flex justify-end">
            <Button
              disabled={!dirty || updateProject.isPending}
              onClick={() =>
                updateProject.mutate({
                  projectId,
                  name: name.trim(),
                  backgroundUrl: backgroundUrl.trim() ? backgroundUrl.trim() : null,
                  workspacePath: workspacePath.trim() ? workspacePath.trim() : null,
                })
              }
            >
              <Save className="mr-2 h-4 w-4" />
              Save Changes
            </Button>
          </div>
        </CardContent>
      </Card>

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
    </div>
  );
}
