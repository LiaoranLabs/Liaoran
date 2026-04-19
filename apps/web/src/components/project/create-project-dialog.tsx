import { AgentTemplatePicker, type TemplateOverride } from "@/components/agent/agent-template-picker";
import { WorkspacePathField } from "@/components/project/workspace-path-field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCreateProject } from "@/hooks/use-projects";
import { useI18n } from "@/lib/i18n";
import { useState } from "react";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  idPrefix?: string;
}

export function CreateProjectDialog({
  open,
  onOpenChange,
  idPrefix = "create-project",
}: Props) {
  const { t } = useI18n();
  const createProject = useCreateProject();
  const [name, setName] = useState("");
  const [workspacePath, setWorkspacePath] = useState("");
  const [selectedTemplateIds, setSelectedTemplateIds] = useState<string[]>([]);
  const [templateOverrides, setTemplateOverrides] = useState<Record<string, TemplateOverride>>({});

  function resetForm() {
    setName("");
    setWorkspacePath("");
    setSelectedTemplateIds([]);
    setTemplateOverrides({});
  }

  function handleOpenChange(next: boolean) {
    if (!next) resetForm();
    onOpenChange(next);
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim() || !workspacePath.trim()) return;
    const agentTemplateIds = selectedTemplateIds.length > 0
      ? selectedTemplateIds.map((id) => ({ id, ...templateOverrides[id] }))
      : undefined;
    await createProject.mutateAsync({
      name: name.trim(),
      workspacePath: workspacePath.trim(),
      agentTemplateIds,
    });
    resetForm();
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("sidebar.createProject")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${idPrefix}-name`}>{t("sidebar.projectName")}</Label>
            <Input
              id={`${idPrefix}-name`}
              placeholder={t("sidebar.projectNamePlaceholder")}
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </div>
          <WorkspacePathField
            id={`${idPrefix}-path`}
            value={workspacePath}
            onChange={setWorkspacePath}
          />
          <AgentTemplatePicker
            selectedIds={selectedTemplateIds}
            onToggle={(id) =>
              setSelectedTemplateIds((prev) =>
                prev.includes(id) ? prev.filter((k) => k !== id) : [...prev, id]
              )
            }
            overrides={templateOverrides}
            onOverrideChange={(id, o) =>
              setTemplateOverrides((prev) => ({ ...prev, [id]: o }))
            }
          />
          <Button
            type="submit"
            disabled={
              createProject.isPending || !name.trim() || !workspacePath.trim()
            }
          >
            {t("sidebar.createProject")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
