import type { TaskPriority } from "@liaoran/shared";
import { Loader2, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { RecurrenceRule } from "@/components/ui/inline-calendar";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { TaskLabelsEditor } from "@/components/task-labels-editor";
import {
  DateField,
  MetaSelect,
} from "@/components/task/meta-field";
import { useAddTaskLabel } from "@/hooks/use-labels";
import { useProjects } from "@/hooks/use-projects";
import { useCreateTask } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import type { TranslationKey } from "@/locales/schema";
import { useUiStore } from "@/stores/ui";

const PRIORITY_VALUES: TaskPriority[] = ["urgent", "high", "medium", "low"];

/**
 * Quick-add dialog for new tasks. Uses the same MetaSelect / DateField /
 * TaskLabelsEditor surfaces that the task detail dialog renders so the
 * two read as the same control set — only difference is that this
 * dialog persists labels/contexts after the task is created (the
 * editors run in their controlled "draft" mode).
 */
export function TaskCreateDialog() {
  const { t } = useI18n();
  const open = useUiStore((s) => s.quickAddOpen);
  const close = useUiStore((s) => s.closeQuickAdd);

  const create = useCreateTask();
  const addLabel = useAddTaskLabel();
  const { data: projects = [] } = useProjects();

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [dueDate, setDueDate] = useState<Date | null>(null);
  const [recurrence, setRecurrence] = useState<RecurrenceRule | null>(null);
  const [priority, setPriority] = useState<TaskPriority | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [labelNames, setLabelNames] = useState<string[]>([]);
  const [contexts, setContexts] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Reset the form when the dialog closes so the next open is a clean
  // slate. Done on the close edge (not open) so the user's in-progress
  // draft survives an accidental Esc + re-open.
  useEffect(() => {
    if (open) return;
    setTitle("");
    setDescription("");
    setDueDate(null);
    setRecurrence(null);
    setPriority(null);
    setProjectId(null);
    setLabelNames([]);
    setContexts([]);
    setError(null);
  }, [open]);

  const submitting = create.isPending || addLabel.isPending;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const trimmed = title.trim();
    if (!trimmed) return;

    try {
      const task = await create.mutateAsync({
        title: trimmed,
        description: description.trim() ? description.trim() : null,
        priority,
        dueDate,
        projectId,
        recurrence:
          recurrence === null ? null : { rule: recurrence, strategy: "fluid" },
        contexts: contexts.length > 0 ? contexts : undefined,
      });
      // CreateTaskInput doesn't carry labels yet; attach each in
      // parallel after the task lands. Best-effort — the task exists
      // even if one attach fails.
      if (labelNames.length > 0 && task?.id) {
        await Promise.all(
          labelNames.map((name) =>
            addLabel.mutateAsync({ labelName: name, taskId: task.id }),
          ),
        );
      }
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("quickAdd.error"));
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && close()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("quickAdd.title")}</DialogTitle>
        </DialogHeader>

        <form onSubmit={submit} className="flex flex-col gap-5">
          <Input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t("quickAdd.titlePlaceholder")}
            disabled={submitting}
            className="h-11 text-base"
            required
          />

          <Textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t("quickAdd.descriptionPlaceholder")}
            rows={3}
            disabled={submitting}
          />

          <div className="grid grid-cols-2 gap-x-3 gap-y-3">
            <MetaSelect
              labelKey="quickAdd.priority"
              value={priority}
              onChange={(v) => setPriority(v as TaskPriority | null)}
              options={PRIORITY_VALUES.map((p) => ({
                value: p,
                labelKey: `task.priority.${p}` as TranslationKey,
              }))}
              nullable
              disabled={submitting}
            />
            <MetaSelect
              labelKey="quickAdd.project"
              value={projectId}
              onChange={setProjectId}
              options={projects.map((p) => ({ value: p.id, label: p.name }))}
              nullable
              disabled={submitting}
            />
            <div className="col-span-2">
              <DateField
                labelKey="quickAdd.dueDate"
                value={dueDate}
                onChange={setDueDate}
                recurrence={recurrence}
                onRecurrenceChange={setRecurrence}
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t("quickAdd.contexts")}
            </span>
            <TaskLabelsEditor
              kind="context"
              projectId={projectId}
              hideTitle
              selectedNames={contexts}
              onChange={setContexts}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t("quickAdd.labels")}
            </span>
            <TaskLabelsEditor
              kind="label"
              projectId={projectId}
              hideTitle
              selectedNames={labelNames}
              onChange={setLabelNames}
            />
          </div>

          {error && <p className="text-xs text-destructive">{error}</p>}

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={close}
              disabled={submitting}
            >
              {t("common.cancel")}
            </Button>
            <Button type="submit" size="sm" disabled={submitting || !title.trim()}>
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
              {t("quickAdd.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
