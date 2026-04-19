import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { WorkspacePathField } from "@/components/project/workspace-path-field";
import { useAgentTemplates } from "@/hooks/use-agent-templates";
import { useCreateProject } from "@/hooks/use-projects";
import { useI18n } from "@/lib/i18n";
import {
  Bot, CheckCircle2, ChevronRight, FolderKanban, Plus, Rocket,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router";

type Step = "template" | "project";

function TemplateStep({ onNext, onOpenCreate }: { onNext: () => void; onOpenCreate: () => void }) {
  const { t } = useI18n();
  const { data: templates = [] } = useAgentTemplates();
  const hasTemplate = templates.length > 0;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h3 className="text-lg font-semibold">{t("onboarding.templateTitle")}</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("onboarding.templateDescription")}
        </p>
      </div>

      {hasTemplate && (
        <div className="flex flex-col gap-3 rounded-lg border border-green-500/30 bg-green-500/5 p-4">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-green-500" />
            <span className="text-sm text-green-400">
              {templates.length} {t(templates.length === 1 ? "onboarding.templatesReadySingular" : "onboarding.templatesReadyPlural")}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {templates.map((template) => (
              <Badge key={template.id} variant="secondary" className="gap-1">
                <Bot className="h-3 w-3" />
                {template.name}
              </Badge>
            ))}
          </div>
        </div>
      )}

      <div className="flex gap-2">
        <Button variant="outline" onClick={onOpenCreate}>
          <Plus className="mr-2 h-4 w-4" />
          {hasTemplate ? t("onboarding.addAnother") : t("onboarding.createTemplate")}
        </Button>
        {hasTemplate && (
          <Button onClick={onNext}>{t("onboarding.continue")}</Button>
        )}
      </div>
    </div>
  );
}

function ProjectStep() {
  const navigate = useNavigate();
  const { t } = useI18n();
  const { data: templates = [] } = useAgentTemplates();
  const createProject = useCreateProject();
  const [projectName, setProjectName] = useState("");
  const [workspacePath, setWorkspacePath] = useState("");
  const [selectedTemplates, setSelectedTemplates] = useState<string[] | null>(null);

  const effectiveSelected = selectedTemplates ?? templates.map((template) => template.id);

  async function handleCreate() {
    if (!projectName.trim() || !workspacePath.trim()) return;
    const agentTemplateIds = effectiveSelected.length > 0
      ? effectiveSelected.map((id) => ({ id }))
      : undefined;
    const project = await createProject.mutateAsync({
      name: projectName.trim(),
      workspacePath: workspacePath.trim(),
      agentTemplateIds,
    });
    navigate(`/projects/${project.id}`);
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h3 className="text-lg font-semibold">{t("onboarding.projectTitle")}</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("onboarding.projectDescription")}
        </p>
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

      {templates.length > 0 && (
        <div className="flex flex-col gap-2">
          <Label>{t("onboarding.addAgents")}</Label>
          <div className="flex flex-wrap gap-2">
            {templates.map((template) => {
              const selected = effectiveSelected.includes(template.id);
              return (
                <Button
                  key={template.id}
                  variant={selected ? "secondary" : "outline"}
                  size="sm"
                  onClick={() =>
                    setSelectedTemplates(
                      selected
                        ? effectiveSelected.filter((id) => id !== template.id)
                        : [...effectiveSelected, template.id]
                    )
                  }
                >
                  <Bot className="mr-1 h-3 w-3" />
                  {template.name}
                  {selected && <CheckCircle2 className="ml-1 h-3 w-3 text-green-500" />}
                </Button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">
            {t("onboarding.selectAgentsHint")}
          </p>
        </div>
      )}

      <Button
        onClick={handleCreate}
        disabled={!projectName.trim() || !workspacePath.trim() || createProject.isPending}
      >
        {createProject.isPending ? t("onboarding.creatingProject") : (
          <>
            <Rocket className="mr-2 h-4 w-4" />
            {t("onboarding.createProjectAndGo")}
          </>
        )}
      </Button>
    </div>
  );
}

export function OnboardingWizard({ onOpenCreateTemplate }: { onOpenCreateTemplate: () => void }) {
  const { t } = useI18n();
  const [currentStep, setCurrentStep] = useState<Step>("template");

  const steps: { id: Step; label: string; icon: ReactNode }[] = [
    { id: "template", label: t("onboarding.stepCreateAgent"), icon: <Bot className="h-4 w-4" /> },
    { id: "project", label: t("onboarding.stepStartProject"), icon: <FolderKanban className="h-4 w-4" /> },
  ];

  const stepIndex = steps.findIndex((step) => step.id === currentStep);

  return (
    <div className="flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-lg">
        <div className="mb-8 flex flex-col items-center">
          <img src="/logo.svg" alt={t("onboarding.logoAlt")} className="mb-4 h-10 w-10" />
          <h2 className="text-xl font-semibold">{t("onboarding.title")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("onboarding.subtitle")}</p>
        </div>

        <div className="mb-8 flex items-center justify-center gap-2">
          {steps.map((step, index) => {
            const done = index < stepIndex;
            const active = index === stepIndex;
            return (
              <div key={step.id} className="flex items-center gap-2">
                {index > 0 && <ChevronRight className="h-3 w-3 text-muted-foreground" />}
                <Badge
                  variant={done ? "default" : active ? "secondary" : "outline"}
                  className={`gap-1.5 ${done ? "border-green-500/30 bg-green-500/20 text-green-400" : ""}`}
                >
                  {done ? <CheckCircle2 className="h-3 w-3" /> : step.icon}
                  {step.label}
                </Badge>
              </div>
            );
          })}
        </div>

        <div className="rounded-lg border border-border bg-card p-6">
          {currentStep === "template" && (
            <TemplateStep
              onNext={() => setCurrentStep("project")}
              onOpenCreate={onOpenCreateTemplate}
            />
          )}
          {currentStep === "project" && <ProjectStep />}
        </div>
      </div>
    </div>
  );
}
