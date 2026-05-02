import { FolderOpen } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useCreateProject } from "@/hooks/use-projects";
import { chooseDirectory, hasDesktopDirectoryPicker } from "@/lib/desktop";
import { useI18n } from "@/lib/i18n";

export function ProjectCreateDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (projectId: string) => void;
}) {
  const { t } = useI18n();
  const create = useCreateProject();

  const [name, setName] = useState("");
  const [workspacePath, setWorkspacePath] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const desktopPicker = hasDesktopDirectoryPicker();

  useEffect(() => {
    if (!open) {
      setName("");
      setWorkspacePath("");
      setDescription("");
      setError(null);
    }
  }, [open]);

  async function pickDir() {
    const picked = await chooseDirectory({ title: t("project.create.workspacePath") });
    if (picked) setWorkspacePath(picked);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!name.trim() || !workspacePath.trim()) return;

    create.mutate(
      {
        name: name.trim(),
        workspacePath: workspacePath.trim(),
        description: description.trim() ? description.trim() : null,
      },
      {
        onSuccess: (proj) => {
          onOpenChange(false);
          onCreated?.(proj.id);
        },
        onError: (err) => setError(err instanceof Error ? err.message : String(err)),
      },
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("project.create.title")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="project-name">{t("project.create.name")}</Label>
            <Input
              id="project-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("project.create.namePlaceholder")}
              required
              autoFocus
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="project-workspace">{t("project.create.workspacePath")}</Label>
            <div className="flex gap-2">
              <Input
                id="project-workspace"
                value={workspacePath}
                onChange={(e) => setWorkspacePath(e.target.value)}
                placeholder="/Users/you/work/project"
                required
                className="flex-1"
              />
              {desktopPicker && (
                <Button type="button" variant="outline" size="sm" onClick={pickDir}>
                  <FolderOpen className="h-4 w-4" />
                  {t("project.create.browse")}
                </Button>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground">
              {t("project.create.workspaceHint")}
            </p>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="project-description">{t("project.create.description")}</Label>
            <Textarea
              id="project-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
            />
          </div>

          {error && <p className="text-xs text-destructive">{error}</p>}

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={!name.trim() || !workspacePath.trim() || create.isPending}
            >
              {create.isPending ? t("common.saving") : t("project.create.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
