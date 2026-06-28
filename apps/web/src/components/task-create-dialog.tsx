import type { Task, TaskPriority } from "@liaoran/shared";
import { parseTaskInput } from "@liaoran/shared/task-input/parse-task-input";
import { FileText, Loader2, Paperclip, Plus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AutoLiaoranBadge } from "@/components/auto-liaoran-badge";
import { ParsedTokenChips } from "@/components/parsed-token-chips";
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
import { MetaChipStrip } from "@/components/task/meta-chip-strip";
import { useAutoLiaoran } from "@/hooks/use-auto-liaoran";
import { syncTaskLabels } from "@/lib/task-labels";
import { useProjects } from "@/hooks/use-projects";
import { useCreateTask, useUploadTaskAttachments } from "@/hooks/use-tasks";
import { useCaptureContext } from "@/lib/use-capture-context";
import { useI18n } from "@/lib/i18n";
import { showQuotaAwareErrorToast } from "@/lib/billing-errors";
import { useUiStore } from "@/stores/ui";

type EnergyLevel = NonNullable<Task["energyLevel"]>;

function lowerKey(names: readonly string[]): string {
  return [...names].map((n) => n.toLowerCase()).sort().join("\n");
}

function AttachTaskChip({
  disabled,
  onClick,
}: {
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label="Attach"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-accent/20 px-3 text-sm text-foreground transition hover:bg-accent/40 disabled:cursor-not-allowed disabled:opacity-50"
    >
      <Paperclip className="size-4 text-muted-foreground" />
      <span>Attach</span>
    </button>
  );
}

/**
 * Add-task dialog. The title input runs the shared NL parser; every
 * parsed value is mirrored into the form state below so the pickers
 * stay in lockstep with the title. When `parsed.<field>` changes,
 * the corresponding form field is overwritten — so editing the title
 * is the most recent action and wins. After the title settles, the
 * user can still tweak any picker manually and that override sticks
 * until the relevant token in the title changes again.
 *
 * The saved title is `parsed.title` — markers (`#`, `@`, the date /
 * priority / recurrence spans, the `+` of `+project`) get stripped so
 * the title reads cleanly in the list view.
 */
export function TaskCreateDialog() {
  const { t } = useI18n();
  const open = useUiStore((s) => s.quickAddOpen);
  const close = useUiStore((s) => s.closeQuickAdd);
  const requestTaskListFocus = useUiStore((s) => s.requestTaskListFocus);
  const captureContext = useCaptureContext();

  const create = useCreateTask();
  const uploadAttachments = useUploadTaskAttachments();
  const autoLiaoranQueue = useAutoLiaoran();
  const { data: projects = [] } = useProjects();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [autoLiaoran, setAutoLiaoran] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [dueDate, setDueDate] = useState<Date | null>(null);
  const [recurrence, setRecurrence] = useState<RecurrenceRule | null>(null);
  const [priority, setPriority] = useState<TaskPriority | null>(null);
  const [energyLevel, setEnergyLevel] = useState<EnergyLevel | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  // Section is auto-derived from the current route — there's no picker
  // in the dialog, so we only need state to forward it to the create
  // mutation. Cleared when the user manually changes projectId so the
  // contextual section can't follow the user to a different project.
  const [sectionId, setSectionId] = useState<string | null>(null);
  const [labelNames, setLabelNames] = useState<string[]>([]);
  const [contexts, setContexts] = useState<string[]>([]);
  // Files staged via the picker; the upload endpoint requires a taskId,
  // so we hold them until after `create.mutateAsync` returns.
  const [attachments, setAttachments] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);

  const allProjects = projects;

  const knownProjectNames = useMemo(
    () => allProjects.map((p) => p.name).filter(Boolean),
    [allProjects],
  );
  const projectIdByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of allProjects) {
      if (p?.name) map.set(p.name.toLowerCase(), p.id);
    }
    return map;
  }, [allProjects]);
  const knownProjectsLower = useMemo(
    () => new Set(projectIdByName.keys()),
    [projectIdByName],
  );
  const parsed = useMemo(
    () => parseTaskInput(title, { knownProjects: knownProjectNames }),
    [title, knownProjectNames],
  );

  const parsedProjectId = parsed.projectName
    ? (projectIdByName.get(parsed.projectName.toLowerCase()) ?? null)
    : null;
  const parsedDueMs = parsed.dueDate ? parsed.dueDate.getTime() : null;
  const parsedLabelKey = lowerKey(parsed.labelNames);
  const parsedContextKey = lowerKey(parsed.contextNames);

  // Mirror parsed tokens into the form fields below. Each effect's
  // dependency is the parsed value itself (or a stable key for arrays /
  // dates) — so re-renders that don't change a token leave any manual
  // picker tweak alone, while editing the corresponding title token
  // re-asserts the parsed value.
  // biome-ignore lint/correctness/useExhaustiveDependencies: project map is read fresh from latest render
  useEffect(() => {
    setProjectId(parsedProjectId);
  }, [parsedProjectId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: dueMs is the stable signature for parsed.dueDate
  useEffect(() => {
    setDueDate(parsed.dueDate ?? null);
  }, [parsedDueMs]);
  useEffect(() => {
    setPriority(parsed.priority);
  }, [parsed.priority]);
  useEffect(() => {
    setRecurrence(parsed.recurrence);
  }, [parsed.recurrence]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: parsedLabelKey is the stable signature for parsed.labelNames
  useEffect(() => {
    setLabelNames([...parsed.labelNames]);
  }, [parsedLabelKey]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: parsedContextKey is the stable signature for parsed.contextNames
  useEffect(() => {
    setContexts([...parsed.contextNames]);
  }, [parsedContextKey]);

  // Reset on close; on open seed projectId/sectionId/dueDate from the
  // current route so capture inherits the page's scope (project page,
  // section deep-link, /today).
  // biome-ignore lint/correctness/useExhaustiveDependencies: captureContext is read fresh per open, not as a dep
  useEffect(() => {
    if (open) {
      setProjectId(captureContext.projectId);
      setSectionId(captureContext.sectionId);
      setDueDate(captureContext.dueDate);
      return;
    }
    setTitle("");
    setDescription("");
    setDueDate(null);
    setRecurrence(null);
    setPriority(null);
    setEnergyLevel(null);
    setProjectId(null);
    setSectionId(null);
    setLabelNames([]);
    setContexts([]);
    setAttachments([]);
    setAutoLiaoran(false);
    setError(null);
  }, [open]);

  const submitting =
    create.isPending ||
    uploadAttachments.isPending ||
    autoLiaoranQueue.isPending;
  const canSubmit = parsed.title.trim().length > 0 && !submitting;

  async function maybeQueueAutoLiaoran(taskId: string) {
    if (!autoLiaoran) return;
    try {
      await autoLiaoranQueue.mutateAsync(taskId);
    } catch {
      // Non-blocking: the hook already shows localized failure copy.
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const cleanedTitle = parsed.title.trim();
    if (!cleanedTitle) return;

    try {
      const task = await create.mutateAsync({
        title: cleanedTitle,
        description: description.trim() ? description.trim() : null,
        priority,
        energyLevel,
        dueDate,
        projectId,
        sectionId,
        recurrence:
          recurrence === null ? null : { rule: recurrence, strategy: "fluid" },
        contexts: contexts.length > 0 ? contexts : undefined,
      });
      if (task?.id) {
        await Promise.all([
          labelNames.length > 0
            ? syncTaskLabels(task.id, labelNames, "label")
            : Promise.resolve(),
          contexts.length > 0
            ? syncTaskLabels(task.id, contexts, "context")
            : Promise.resolve(),
        ]);
      }
      // Flush staged attachments after task creation. Projectless
      // tasks upload into the user workspace; project-bound tasks
      // upload into the project workspace.
      if (attachments.length > 0 && task?.id) {
        try {
          await uploadAttachments.mutateAsync({
            taskId: task.id,
            files: attachments,
          });
        } catch (err) {
          // Task is saved either way — surface a non-blocking warning.
          console.warn("attachment upload failed", err);
          showQuotaAwareErrorToast(
            t,
            err,
            t("task.detail.attachments.uploadError").replace(
              "{error}",
              err instanceof Error ? err.message : String(err),
            ),
          );
        }
      }
      if (task?.id) {
        await maybeQueueAutoLiaoran(task.id);
        requestTaskListFocus(task.id);
      }
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("quickAdd.error"));
    }
  }

  function handleFilesChosen(list: FileList | null) {
    if (!list || list.length === 0) return;
    setAttachments((prev) => [...prev, ...Array.from(list)]);
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && close()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("quickAdd.title")}</DialogTitle>
        </DialogHeader>

        <form onSubmit={submit} className="flex flex-col gap-5">
          <div className="flex flex-col gap-1.5">
            <Input
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t("quickAdd.titlePlaceholder")}
              disabled={submitting}
              className="h-11 text-base"
              required
            />
            <ParsedTokenChips
              tokens={parsed.tokens}
              knownProjectsLower={knownProjectsLower}
            />
          </div>

          <Textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t("quickAdd.descriptionPlaceholder")}
            rows={3}
            disabled={submitting}
          />

          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              handleFilesChosen(e.target.files);
              // Reset so re-picking the same file fires onChange.
              e.target.value = "";
            }}
          />
          <MetaChipStrip
            projects={projects}
            dueDate={dueDate}
            onDueDateChange={setDueDate}
            recurrence={recurrence}
            onRecurrenceChange={setRecurrence}
            projectId={projectId}
            onProjectChange={(next) => {
              // Switching projects invalidates the inherited section —
              // section ids are scoped per-project, and there's no UI
              // to pick a new one from this dialog.
              if (next !== projectId) setSectionId(null);
              setProjectId(next);
            }}
            priority={priority}
            onPriorityChange={setPriority}
            energyLevel={energyLevel}
            onEnergyChange={setEnergyLevel}
            labelNames={labelNames}
            onLabelNamesChange={setLabelNames}
            contexts={contexts}
            onContextsChange={setContexts}
          />

          <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
            <AttachTaskChip
              disabled={submitting}
              onClick={() => fileInputRef.current?.click()}
            />
            <AutoLiaoranBadge
              pressed={autoLiaoran}
              onPressedChange={setAutoLiaoran}
              disabled={submitting}
            />
          </div>

          {attachments.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {t("task.detail.attachments.title")}
              </span>
              <ul className="flex flex-col gap-1">
                {attachments.map((file, i) => (
                  <li
                    key={`${file.name}:${i}`}
                    className="flex items-center gap-2 rounded-md border border-border/60 bg-background/40 px-2 py-1 text-xs"
                  >
                    <FileText className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="flex-1 truncate">{file.name}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setAttachments((prev) =>
                          prev.filter((_, idx) => idx !== i),
                        )
                      }
                      className="text-muted-foreground hover:text-foreground"
                      aria-label="Remove"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {error && <p className="text-xs text-destructive">{error}</p>}

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={close}
              disabled={submitting}
            >
              {t("common.cancel")}
            </Button>
            <Button type="submit" size="sm" disabled={!canSubmit}>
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
