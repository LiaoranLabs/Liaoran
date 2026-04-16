import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  useAgentTemplates,
} from "@/hooks/use-agent-templates";
import { useCreateProject } from "@/hooks/use-projects";
import {
  Bot, CheckCircle2, ChevronRight, FolderKanban, Plus, Rocket,
} from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";

type Step = "template" | "project";

const STEPS: { id: Step; label: string; icon: React.ReactNode }[] = [
  { id: "template", label: "Create Agent", icon: <Bot className="h-4 w-4" /> },
  { id: "project", label: "Start Project", icon: <FolderKanban className="h-4 w-4" /> },
];

// ─── Step 1: Agent Template ─────────────────────────────
// Reuses TemplateFormDialog from the agents page via render prop

function TemplateStep({ onNext, onOpenCreate }: { onNext: () => void; onOpenCreate: () => void }) {
  const { data: templates = [] } = useAgentTemplates();
  const hasTemplate = templates.length > 0;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h3 className="text-lg font-semibold">Create Your First Agent</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Agent templates define what your AI team members can do. Create one to get started.
        </p>
      </div>

      {hasTemplate && (
        <div className="flex flex-col gap-3 rounded-lg border border-green-500/30 bg-green-500/5 p-4">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-green-500" />
            <span className="text-sm text-green-400">
              {templates.length} template{templates.length > 1 ? "s" : ""} ready
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {templates.map((t) => (
              <Badge key={t.id} variant="secondary" className="gap-1">
                <Bot className="h-3 w-3" />
                {t.name}
              </Badge>
            ))}
          </div>
        </div>
      )}

      <div className="flex gap-2">
        <Button variant="outline" onClick={onOpenCreate}>
          <Plus className="mr-2 h-4 w-4" />
          {hasTemplate ? "Add Another" : "Create Template"}
        </Button>
        {hasTemplate && (
          <Button onClick={onNext}>Continue</Button>
        )}
      </div>
    </div>
  );
}

// ─── Step 2: Project ────────────────────────────────────

function ProjectStep() {
  const navigate = useNavigate();
  const { data: templates = [] } = useAgentTemplates();
  const createProject = useCreateProject();
  const [projectName, setProjectName] = useState("");
  const [selectedTemplates, setSelectedTemplates] = useState<string[] | null>(null);

  // Default select all templates on first render
  const effectiveSelected = selectedTemplates ?? templates.map((t) => t.id);

  async function handleCreate() {
    if (!projectName.trim()) return;
    const agentTemplateIds = effectiveSelected.length > 0
      ? effectiveSelected.map((id) => ({ id }))
      : undefined;
    const project = await createProject.mutateAsync({
      name: projectName.trim(),
      agentTemplateIds,
    });
    navigate(`/projects/${project.id}`);
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h3 className="text-lg font-semibold">Create Your First Project</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          A project has a kanban board and a team of AI agents. Pick which agents to add.
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <Label>Project Name</Label>
        <Input
          value={projectName}
          onChange={(e) => setProjectName(e.target.value)}
          placeholder="e.g. My App, Backend API"
          autoFocus
        />
      </div>

      {templates.length > 0 && (
        <div className="flex flex-col gap-2">
          <Label>Add agents to the team</Label>
          <div className="flex flex-wrap gap-2">
            {templates.map((t) => {
              const selected = effectiveSelected.includes(t.id);
              return (
                <Button
                  key={t.id}
                  variant={selected ? "secondary" : "outline"}
                  size="sm"
                  onClick={() =>
                    setSelectedTemplates(
                      selected ? effectiveSelected.filter((id) => id !== t.id) : [...effectiveSelected, t.id]
                    )
                  }
                >
                  <Bot className="mr-1 h-3 w-3" />
                  {t.name}
                  {selected && <CheckCircle2 className="ml-1 h-3 w-3 text-green-500" />}
                </Button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">
            Click to select which agents join the project team.
          </p>
        </div>
      )}

      <Button
        onClick={handleCreate}
        disabled={!projectName.trim() || createProject.isPending}
      >
        {createProject.isPending ? "Creating..." : (
          <>
            <Rocket className="mr-2 h-4 w-4" />
            Create Project & Go
          </>
        )}
      </Button>
    </div>
  );
}

// ─── Wizard ─────────────────────────────────────────────

export function OnboardingWizard({ onOpenCreateTemplate }: { onOpenCreateTemplate: () => void }) {
  const [currentStep, setCurrentStep] = useState<Step>("template");

  const stepIndex = STEPS.findIndex((s) => s.id === currentStep);

  return (
    <div className="flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-lg">
        {/* Logo */}
        <div className="mb-8 flex flex-col items-center">
          <img src="/logo.svg" alt="Liaoran" className="mb-4 h-10 w-10" />
          <h2 className="text-xl font-semibold">Set up your workspace</h2>
          <p className="mt-1 text-sm text-muted-foreground">2 quick steps to get your AI team running</p>
        </div>

        {/* Progress */}
        <div className="mb-8 flex items-center justify-center gap-2">
          {STEPS.map((step, i) => {
            const done = i < stepIndex;
            const active = i === stepIndex;
            return (
              <div key={step.id} className="flex items-center gap-2">
                {i > 0 && <ChevronRight className="h-3 w-3 text-muted-foreground" />}
                <Badge
                  variant={done ? "default" : active ? "secondary" : "outline"}
                  className={`gap-1.5 ${done ? "bg-green-500/20 text-green-400 border-green-500/30" : ""}`}
                >
                  {done ? <CheckCircle2 className="h-3 w-3" /> : step.icon}
                  {step.label}
                </Badge>
              </div>
            );
          })}
        </div>

        {/* Step content */}
        <div className="rounded-lg border border-border bg-card p-6">
          {currentStep === "template" && (
            <TemplateStep
              onNext={() => setCurrentStep("project")}
              onOpenCreate={onOpenCreateTemplate}
            />
          )}
          {currentStep === "project" && (
            <ProjectStep />
          )}
        </div>
      </div>
    </div>
  );
}
