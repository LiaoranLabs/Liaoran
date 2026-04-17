import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/layout/page-header";
import { useCreateProject, useProjects } from "@/hooks/use-projects";
import { AgentTemplatePicker, type TemplateOverride } from "@/components/agent/agent-template-picker";
import { Badge } from "@/components/ui/badge";
import { OnboardingWizard } from "@/components/onboarding/onboarding-wizard";
import { TemplateFormDialog } from "@/pages/agents";
import { useI18n } from "@/lib/i18n";
import { useUiStore } from "@/stores/ui";
import { Archive, FolderKanban, Plus } from "lucide-react";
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
  const { t } = useI18n();
  const showArchived = useUiStore((s) => s.showArchived);
  const toggleShowArchived = useUiStore((s) => s.toggleShowArchived);
  const { data: projects, isLoading } = useProjects(showArchived);
  const createProject = useCreateProject();
  const [name, setName] = useState("");
  const [selectedTemplateIds, setSelectedTemplateIds] = useState<string[]>([]);
  const [templateCreateOpen, setTemplateCreateOpen] = useState(false);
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
      ? selectedTemplateIds.map((id) => {
          const o = templateOverrides[id];
          return { id, ...o };
        })
      : undefined;
    await createProject.mutateAsync({ name: name.trim(), agentTemplateIds });
    setName("");
    setSelectedTemplateIds([]);
    setTemplateOverrides({});
    setDialogOpen(false);
  }

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={t("projects.title")}
        actions={
          <>
            <Button
              variant={showArchived ? "secondary" : "ghost"}
              size="sm"
              onClick={toggleShowArchived}
            >
              <Archive className="mr-2 h-4 w-4" />
              {showArchived ? t("projects.hideArchived") : t("projects.showArchived")}
            </Button>
          </>
        }
      />

      <div className="flex-1 overflow-auto p-6">
        {isLoading ? (
          <ProjectsLoading />
        ) : projects?.length === 0 ? (
          <>
            <OnboardingWizard onOpenCreateTemplate={() => setTemplateCreateOpen(true)} />
            <TemplateFormDialog open={templateCreateOpen} onOpenChange={setTemplateCreateOpen} />
          </>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {projects?.map((project) => (
              <Link key={project.id} to={`/projects/${project.id}`}>
                <Card className={`group transition-all duration-150 hover:border-primary/30 hover:shadow-md hover:shadow-primary/5 ${project.archivedAt ? "opacity-50" : ""}`}>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <FolderKanban className="h-5 w-5 text-primary/70" />
                      {project.name}
                      {project.archivedAt && (
                        <Badge variant="outline" className="text-xs opacity-70">{t("projects.archivedBadge")}</Badge>
                      )}
                    </CardTitle>
                    {project.description && (
                      <p className="text-sm text-muted-foreground line-clamp-2">{project.description}</p>
                    )}
                  </CardHeader>
                </Card>
              </Link>
            ))}
            <Card
              className="cursor-pointer border-dashed transition-all duration-150 hover:border-primary/30 hover:shadow-md hover:shadow-primary/5"
              onClick={() => setDialogOpen(true)}
            >
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-muted-foreground">
                  <Plus className="h-5 w-5" />
                  {t("projects.newProject")}
                </CardTitle>
              </CardHeader>
            </Card>
          </div>
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("projects.createProject")}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreate} className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="project-name">{t("projects.projectName")}</Label>
              <Input
                id="project-name"
                placeholder={t("projects.projectNamePlaceholder")}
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
              {t("projects.create")}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
