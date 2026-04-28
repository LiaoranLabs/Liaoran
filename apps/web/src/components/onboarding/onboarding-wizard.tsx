import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { WorkspacePathField } from "@/components/project/workspace-path-field";
import { PersonaPicker } from "@/components/project/persona-picker";
import { ProviderModelSelector } from "@/components/agent/provider-model-selector";
import { useCreateProject } from "@/hooks/use-projects";
import { useI18n } from "@/lib/i18n";
import { Rocket } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";

export function OnboardingWizard({ onOpenCreateTemplate: _ignored }: { onOpenCreateTemplate?: () => void }) {
  const navigate = useNavigate();
  const { t } = useI18n();
  const createProject = useCreateProject();
  const [projectName, setProjectName] = useState("");
  const [workspacePath, setWorkspacePath] = useState("");
  const [personas, setPersonas] = useState<string[] | null>(null);
  const [provider, setProvider] = useState("ollama");
  const [model, setModel] = useState("");

  async function handleCreate() {
    if (!projectName.trim() || !workspacePath.trim()) return;
    const project = await createProject.mutateAsync({
      name: projectName.trim(),
      workspacePath: workspacePath.trim(),
      provider,
      model: model.trim() || undefined,
      personas: personas ?? undefined,
    });
    navigate(`/projects/${project.id}`);
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6 p-6">
      <div>
        <h2 className="text-2xl font-semibold">{t("onboarding.projectTitle")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("onboarding.projectDescription")}</p>
      </div>

      <div className="flex flex-col gap-2">
        <Label>{t("onboarding.projectName")}</Label>
        <Input
          value={projectName}
          onChange={(e) => setProjectName(e.target.value)}
          placeholder={t("onboarding.projectNamePlaceholder")}
          autoFocus
        />
      </div>

      <WorkspacePathField value={workspacePath} onChange={setWorkspacePath} />

      <div className="flex flex-col gap-2">
        <Label>{t("onboarding.starterTeam")}</Label>
        <p className="text-xs text-muted-foreground">{t("onboarding.starterTeamDescription")}</p>
        <PersonaPicker selected={personas} onChange={setPersonas} />
      </div>

      <ProviderModelSelector
        provider={provider}
        onProviderChange={(p) => { setProvider(p); setModel(""); }}
        model={model}
        onModelChange={setModel}
      />

      <Button
        onClick={handleCreate}
        disabled={createProject.isPending || !projectName.trim() || !workspacePath.trim()}
      >
        <Rocket className="mr-2 h-4 w-4" />
        {createProject.isPending ? t("onboarding.creatingProject") : t("onboarding.create")}
      </Button>
    </div>
  );
}
