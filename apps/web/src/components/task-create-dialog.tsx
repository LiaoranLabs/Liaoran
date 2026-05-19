import type { TaskPriority } from "@liaoran/shared";
import { parseTaskInput } from "@liaoran/shared/task-input/parse-task-input";
import { useLiveQuery } from "@tanstack/react-db";
import { Loader2, Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { labelsCollection } from "@/collections/labels";
import { projectsCollection } from "@/collections/projects";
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
import { TaskLabelsEditor } from "@/components/task-labels-editor";
import {
  DateField,
  MetaSelect,
} from "@/components/task/meta-field";
import { useAddTaskLabel } from "@/hooks/use-labels";
import { useProjects } from "@/hooks/use-projects";
import { useCreateTask } from "@/hooks/use-tasks";
import { ensureLabel } from "@/lib/task-labels";
import { useI18n } from "@/lib/i18n";
import type { TranslationKey } from "@/locales/schema";
import { useUiStore } from "@/stores/ui";

const PRIORITY_VALUES: TaskPriority[] = ["urgent", "high", "medium", "low"];

function lowerKey(names: readonly string[]): string {
  return [...names].map((n) => n.toLowerCase()).sort().join("\n");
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

  const { data: allLabels = [] } = useLiveQuery((q) =>
    q.from({ label: labelsCollection }),
  );
  const { data: allProjects = [] } = useLiveQuery((q) =>
    q.from({ project: projectsCollection }),
  );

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
  const existingByKind = useMemo(() => {
    const labels = new Set<string>();
    const contextSet = new Set<string>();
    for (const l of allLabels) {
      if (!l?.name) continue;
      (l.kind === "context" ? contextSet : labels).add(l.name.toLowerCase());
    }
    return { labels, contexts: contextSet };
  }, [allLabels]);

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
  const canSubmit = parsed.title.trim().length > 0 && !submitting;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const cleanedTitle = parsed.title.trim();
    if (!cleanedTitle) return;

    try {
      // Auto-create label/context rows in parallel (server-idempotent).
      await Promise.all([
        ...labelNames
          .filter((n) => !existingByKind.labels.has(n.toLowerCase()))
          .map((n) => ensureLabel(n, "label")),
        ...contexts
          .filter((n) => !existingByKind.contexts.has(n.toLowerCase()))
          .map((n) => ensureLabel(n, "context")),
      ]);

      const task = await create.mutateAsync({
        title: cleanedTitle,
        description: description.trim() ? description.trim() : null,
        priority,
        dueDate,
        projectId,
        recurrence:
          recurrence === null ? null : { rule: recurrence, strategy: "fluid" },
        contexts: contexts.length > 0 ? contexts : undefined,
      });
      // CreateTaskInput doesn't carry labels; attach after the task lands.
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
