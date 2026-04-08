import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useCreateProject, useProjects } from "@/hooks/use-projects";
import { AgentTemplatePicker, type TemplateOverride } from "@/components/agent/agent-template-picker";
import { Badge } from "@/components/ui/badge";
import { Archive, FolderKanban, Plus } from "lucide-react";
// Bot icon removed — now inside AgentTemplatePicker
import { useState } from "react";
import { Link } from "react-router";

function ProjectsLoading() {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: 3 }).map((_, i) => (
        <Card key={i}>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Skeleton className="h-5 w-5 rounded" />
              <Skeleton className="h-5 w-32" />
            </div>
          </CardHeader>
        </Card>
      ))}
    </div>
  );
}

export default function ProjectsPage() {
  const [showArchived, setShowArchived] = useState(false);
  const { data: projects, isLoading } = useProjects(showArchived);
  const createProject = useCreateProject();
  const [name, setName] = useState("");
  const [selectedTemplateIds, setSelectedTemplateIds] = useState<string[]>([]);
  const [templateOverrides, setTemplateOverrides] = useState<Record<string, TemplateOverride>>({});
  const [dialogOpen, setDialogOpen] = useState(false);

  function toggleTemplate(id: string) {
    setSelectedTemplateIds((prev) =>
      prev.includes(id) ? prev.filter((k) => k !== id) : [...prev, id]
    );
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const agentTemplateIds = selectedTemplateIds.length > 0
      ? selectedTemplateIds.map((id) => ({
          id,
          ...(templateOverrides[id]?.provider ? { provider: templateOverrides[id].provider } : {}),
          ...(templateOverrides[id]?.model ? { model: templateOverrides[id].model } : {}),
        }))
      : undefined;
    await createProject.mutateAsync({ name: name.trim(), agentTemplateIds });
    setName("");
    setSelectedTemplateIds([]);
    setTemplateOverrides({});
    setDialogOpen(false);
  }

  return (
    <div className="p-6">
      <div className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <h2 className="text-2xl font-bold">Projects</h2>
          <Button
            variant={showArchived ? "secondary" : "ghost"}
            size="sm"
            onClick={() => setShowArchived(!showArchived)}
          >
            <Archive className="mr-2 h-4 w-4" />
            {showArchived ? "Hide Archived" : "Show Archived"}
          </Button>
        </div>
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger asChild>
            <Button>
              <Plus className="mr-2 h-4 w-4" />
              New Project
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Create Project</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleCreate} className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <Label htmlFor="project-name">Project name</Label>
                <Input
                  id="project-name"
                  placeholder="My project"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoFocus
                />
              </div>
              <AgentTemplatePicker
                selectedIds={selectedTemplateIds}
                onToggle={toggleTemplate}
                overrides={templateOverrides}
                onOverrideChange={(id, o) => setTemplateOverrides((prev) => ({ ...prev, [id]: o }))}
              />
              <Button type="submit" disabled={createProject.isPending}>
                Create
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      {isLoading ? (
        <ProjectsLoading />
      ) : projects?.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border py-12">
          <FolderKanban className="mb-4 h-10 w-10 text-muted-foreground" />
          <p className="mb-2 text-lg font-medium">No projects yet</p>
          <p className="mb-4 text-sm text-muted-foreground">
            Create your first project to get started.
          </p>
          <Button onClick={() => setDialogOpen(true)}>
            <Plus className="mr-2 h-4 w-4" />
            New Project
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {projects?.map((project) => (
            <Link key={project.id} to={`/projects/${project.id}`} className="cursor-pointer">
              <Card className={`group rounded-[8px] border border-[rgba(255,255,255,0.08)] bg-[rgba(255,255,255,0.02)] transition-all duration-200 hover:bg-[rgba(255,255,255,0.05)] hover:border-[rgba(255,255,255,0.14)] hover:shadow-lg hover:shadow-black/20 ${project.archivedAt ? "opacity-50" : ""}`}>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-[#f7f8f8]">
                    <FolderKanban className="h-5 w-5 text-[#7170ff]/70" />
                    {project.name}
                    {project.archivedAt && (
                      <Badge variant="outline" className="text-xs opacity-70">Archived</Badge>
                    )}
                  </CardTitle>
                  {project.description && (
                    <p className="text-sm text-[#8a8f98] line-clamp-2">{project.description}</p>
                  )}
                </CardHeader>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
