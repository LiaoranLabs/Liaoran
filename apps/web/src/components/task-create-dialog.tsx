import {
  decodeTaskExport,
  prepareTaskImport,
  TASK_IMPORT_ERROR_KEYS,
  TASK_IMPORT_WARNING_KEYS,
  TaskImportExportError,
  unresolvedImportWarnings,
  type Task,
  type TaskExportPayload,
  type TaskImportWarning,
  type TaskPriority,
  type TaskRecurrence,
} from "@liaoran/shared";
import {
  findSecretaryAgent,
  getAgentDisplayName,
} from "@liaoran/shared/agent/display-name";
import { parseTaskInput } from "@liaoran/shared/task-input/parse-task-input";
import { Bot, FileText, Paperclip, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ParsedTokenChips } from "@/components/parsed-token-chips";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { MetaChipStrip } from "@/components/task/meta-chip-strip";
import { useProjects } from "@/hooks/use-projects";
import { useAgents } from "@/hooks/use-agents";
import { useCreateTask, useUploadTaskAttachments } from "@/hooks/use-tasks";
import { useCaptureContext } from "@/lib/use-capture-context";
import { useI18n } from "@/lib/i18n";
import { showQuotaAwareErrorToast } from "@/lib/billing-errors";
import { cn } from "@/lib/utils";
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

function TaskAssigneeChip({
  assigned,
  disabled,
  name,
  onToggle,
}: {
  assigned: boolean;
  disabled: boolean;
  name: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={assigned}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm transition disabled:cursor-not-allowed disabled:opacity-50",
        assigned
          ? "border-primary/40 bg-primary/10 font-medium text-primary hover:bg-primary/20"
          : "border-dashed border-border bg-transparent text-muted-foreground hover:bg-accent/30",
      )}
    >
      <Bot className="size-4" />
      <span>{name}</span>
      {assigned && <X aria-hidden="true" className="size-3.5" />}
    </button>
  );
}

/**
 * Add-task dialog. The title input runs the shared NL parser; parsed
 * tokens are mirrored into the form state below so the pickers stay in
 * lockstep with the title. An initially absent project/date token does
 * not erase context inherited from the current route, matching Mobile
 * capture. After the title settles, manual picker changes stick until
 * the corresponding token changes again.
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
  // One local-db subscription (this dialog stays mounted app-wide):
  // the parser resolves names against every project, archived included;
  // the picker list derives the active subset from the same data.
  const { data: parserProjects = [] } = useProjects(true);
  const projects = useMemo(
    () => parserProjects.filter((project) => project.status !== "archived"),
    [parserProjects],
  );
  const agentsQuery = useAgents();
  const secretary = useMemo(
    () => findSecretaryAgent(agentsQuery.data ?? []),
    [agentsQuery.data],
  );
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastParsedProjectKeyRef = useRef<string | null>(null);
  const submittingRef = useRef(false);
  const importingRef = useRef(false);
  const importGenerationRef = useRef(0);
  const importedRef = useRef(false);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [assigneeId, setAssigneeId] = useState<string | null>(null);
  const [dueDate, setDueDate] = useState<Date | null>(null);
  const [recurrence, setRecurrence] = useState<TaskRecurrence | null>(null);
  const [priority, setPriority] = useState<TaskPriority | null>(null);
  const [energyLevel, setEnergyLevel] = useState<EnergyLevel | null>(null);
  // Project and section are one placement value: the two-step picker only
  // commits after both choices are known, so a section can never leak into
  // a different project while the second step is still open.
  const [placement, setPlacement] = useState<{
    projectId: string | null;
    sectionId: string | null;
  }>({ projectId: null, sectionId: null });
  const { projectId, sectionId } = placement;
  const [labelNames, setLabelNames] = useState<string[]>([]);
  const [contexts, setContexts] = useState<string[]>([]);
  // Files staged via the picker; the upload endpoint requires a taskId,
  // so we hold them until after `create.mutateAsync` returns.
  const [attachments, setAttachments] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Rendered saving state; spans create + attachment upload, so the
  // mutations' isPending flags (which dip between the two awaits) can't
  // replace it. submittingRef is its synchronous same-tick guard.
  const [saving, setSaving] = useState(false);
  const [taskImport, setTaskImport] = useState<{
    importing: boolean;
    imported: {
      owner: TaskExportPayload["owner"];
      status: Task["status"];
      warnings: TaskImportWarning[];
      sourceHadSchedule: boolean;
    } | null;
  }>({ importing: false, imported: null });
  const { importing, imported } = taskImport;

  const knownProjectNames = useMemo(
    () => parserProjects.map((project) => project.name),
    [parserProjects],
  );
  const projectIdByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of parserProjects) {
      if (p?.name) map.set(p.name.toLowerCase(), p.id);
    }
    return map;
  }, [parserProjects]);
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
  const parsedProjectKey = parsed.projectName?.toLowerCase() ?? null;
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
    if (importedRef.current) return;
    if (
      parsedProjectKey === null &&
      lastParsedProjectKeyRef.current === null
    ) {
      return;
    }
    lastParsedProjectKeyRef.current = parsedProjectKey;
    // Preserve a route-inherited section when the parsed token names the
    // same project. A real project change commits the pair with no section.
    setPlacement((current) =>
      current.projectId === parsedProjectId
        ? current
        : { projectId: parsedProjectId, sectionId: null },
    );
  }, [parsedProjectKey, parsedProjectId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: dueMs is the stable signature for parsed.dueDate
  useEffect(() => {
    if (importedRef.current) return;
    if (parsed.dueDate) setDueDate(parsed.dueDate);
  }, [parsedDueMs]);
  useEffect(() => {
    if (importedRef.current) return;
    setPriority(parsed.priority);
  }, [parsed.priority]);
  useEffect(() => {
    if (importedRef.current) return;
    setRecurrence(
      parsed.recurrence
        ? { rule: parsed.recurrence, strategy: "fluid" }
        : null,
    );
  }, [parsed.recurrence]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: parsedLabelKey is the stable signature for parsed.labelNames
  useEffect(() => {
    if (importedRef.current) return;
    setLabelNames([...parsed.labelNames]);
  }, [parsedLabelKey]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: parsedContextKey is the stable signature for parsed.contextNames
  useEffect(() => {
    if (importedRef.current) return;
    setContexts([...parsed.contextNames]);
  }, [parsedContextKey]);

  // Reset on close; on open seed projectId/sectionId/dueDate from the
  // current route so capture inherits the page's scope (project page,
  // section deep-link, /today).
  // biome-ignore lint/correctness/useExhaustiveDependencies: captureContext is read fresh per open, not as a dep
  useEffect(() => {
    if (open) {
      setPlacement({
        projectId: captureContext.projectId,
        sectionId: captureContext.sectionId,
      });
      setDueDate(captureContext.dueDate);
      return;
    }
    setTitle("");
    setDescription("");
    setAssigneeId(null);
    setDueDate(null);
    setRecurrence(null);
    setPriority(null);
    setEnergyLevel(null);
    setPlacement({ projectId: null, sectionId: null });
    setLabelNames([]);
    setContexts([]);
    setAttachments([]);
    setError(null);
    lastParsedProjectKeyRef.current = null;
    submittingRef.current = false;
    importedRef.current = false;
    importingRef.current = false;
    importGenerationRef.current += 1;
    setSaving(false);
    setTaskImport({ importing: false, imported: null });
  }, [open]);

  const submitting = saving || importing;
  const savedTitle = imported ? title.trim() : parsed.title.trim();
  const importWarnings = imported?.owner === "liaoran"
    ? unresolvedImportWarnings(
        imported.warnings,
        imported.sourceHadSchedule,
        dueDate,
        recurrence,
      )
    : [];
  const canSubmit =
    savedTitle.length > 0 && importWarnings.length === 0 && !submitting;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (submittingRef.current || importingRef.current) return;
    setError(null);
    const cleanedTitle = savedTitle;
    if (!cleanedTitle) return;
    if (imported?.owner === "liaoran") {
      const warnings = unresolvedImportWarnings(
        imported.warnings,
        imported.sourceHadSchedule,
        dueDate,
        recurrence,
        new Date(),
      );
      if (warnings.length > 0) {
        setError(t(TASK_IMPORT_WARNING_KEYS[warnings[0]]));
        return;
      }
    }
    submittingRef.current = true;
    setSaving(true);

    try {
      const task = await create.mutateAsync({
        title: cleanedTitle,
        status: imported?.status ?? "inbox",
        description: description.trim() ? description.trim() : null,
        priority,
        energyLevel,
        dueDate,
        projectId,
        sectionId,
        recurrence,
        contexts: contexts.length > 0 ? contexts : undefined,
        labelNames: labelNames.length > 0 ? labelNames : undefined,
        ...(assigneeId ? { assigneeId } : {}),
      });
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
        requestTaskListFocus(task.id);
      }
      close();
    } catch (err) {
      submittingRef.current = false;
      setSaving(false);
      setError(err instanceof Error ? err.message : t("quickAdd.error"));
    }
  }

  function handleFilesChosen(list: FileList | null) {
    if (!list || list.length === 0) return;
    setAttachments((prev) => [...prev, ...Array.from(list)]);
  }

  function handleTitleChange(nextTitle: string) {
    const generation = importGenerationRef.current + 1;
    importGenerationRef.current = generation;

    let taskFile: TaskExportPayload;
    try {
      taskFile = decodeTaskExport(nextTitle);
    } catch {
      importingRef.current = false;
      setTaskImport((current) =>
        current.importing ? { ...current, importing: false } : current,
      );
      setTitle(nextTitle);
      setError(null);
      return;
    }

    importingRef.current = true;
    setError(null);
    setTaskImport((current) => ({ ...current, importing: true }));
    void applyTaskImport(taskFile, generation);
  }

  async function applyTaskImport(
    taskFile: TaskExportPayload,
    generation: number,
  ) {
    try {
      let importAgent = secretary;
      if (
        taskFile.owner === "liaoran" &&
        (agentsQuery.data === undefined || !importAgent)
      ) {
        try {
          const refreshed = await agentsQuery.refetch();
          importAgent = findSecretaryAgent(refreshed.data ?? []);
        } catch {
          importAgent = undefined;
        }
      }
      if (generation !== importGenerationRef.current) return;
      if (taskFile.owner === "liaoran" && !importAgent) {
        setError(t("task.automation.noAgent"));
        return;
      }
      const prepared = prepareTaskImport(taskFile, {
        liaoranAgentId: importAgent?.id,
      });
      const input = prepared.input;
      importingRef.current = false;
      importedRef.current = true;
      setTaskImport({
        importing: false,
        imported: {
          owner: taskFile.owner,
          status: input.status ?? "inbox",
          warnings: prepared.warnings,
          sourceHadSchedule: prepared.sourceHadSchedule,
        },
      });
      setTitle(input.title);
      setDescription(input.description ?? "");
      setAssigneeId(input.assigneeId ?? null);
      setDueDate(input.dueDate ?? null);
      setRecurrence(input.recurrence ?? null);
      setPriority(input.priority ?? null);
      setEnergyLevel(input.energyLevel ?? null);
      setPlacement({ projectId: null, sectionId: null });
      setLabelNames([]);
      setContexts([]);
      setAttachments([]);
    } catch (caught) {
      if (generation !== importGenerationRef.current) return;
      setError(
        t(
          caught instanceof TaskImportExportError
            ? TASK_IMPORT_ERROR_KEYS[caught.code]
            : TASK_IMPORT_ERROR_KEYS.invalid,
        ),
      );
    } finally {
      if (generation === importGenerationRef.current) {
        importingRef.current = false;
        setTaskImport((current) => ({ ...current, importing: false }));
      }
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => !v && !submittingRef.current && close()}
    >
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("quickAdd.title")}</DialogTitle>
        </DialogHeader>

        <form onSubmit={submit} className="flex flex-col gap-5">
          <div className="flex flex-col gap-1.5">
            <Input
              autoFocus
              value={title}
              onChange={(e) => handleTitleChange(e.target.value)}
              placeholder={t("quickAdd.titlePlaceholder")}
              disabled={saving}
              className="h-11 text-base"
              required
            />
            {!imported && (
              <ParsedTokenChips
                tokens={parsed.tokens}
                knownProjectsLower={knownProjectsLower}
              />
            )}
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
            disabled={submitting}
            className="hidden"
            onChange={(e) => {
              handleFilesChosen(e.target.files);
              // Reset so re-picking the same file fires onChange.
              e.target.value = "";
            }}
          />
          <fieldset disabled={submitting} className="m-0 min-w-0 border-0 p-0">
            <MetaChipStrip
              projects={projects}
              dueDate={dueDate}
              onDueDateChange={setDueDate}
              recurrence={recurrence}
              onRecurrenceChange={setRecurrence}
              projectId={projectId}
              sectionId={sectionId}
              onPlacementChange={setPlacement}
              priority={priority}
              onPriorityChange={setPriority}
              energyLevel={energyLevel}
              onEnergyChange={setEnergyLevel}
              labelNames={labelNames}
              onLabelNamesChange={setLabelNames}
              contexts={contexts}
              onContextsChange={setContexts}
              extraChips={
                !imported && secretary ? (
                  <TaskAssigneeChip
                    assigned={assigneeId != null}
                    disabled={submitting}
                    name={getAgentDisplayName(
                      secretary,
                      t("brand.agentName"),
                    )}
                    onToggle={() =>
                      setAssigneeId((current) =>
                        current == null ? secretary.id : null,
                      )
                    }
                  />
                ) : undefined
              }
            />
          </fieldset>

          <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
            <AttachTaskChip
              disabled={submitting}
              onClick={() => fileInputRef.current?.click()}
            />
          </div>

          {imported?.owner === "liaoran" && (
            <div
              role="status"
              className="rounded-md border border-success-border bg-success px-3 py-2 text-sm text-success-foreground"
            >
              <div className="flex items-center gap-2">
                <Bot className="size-4" />
                {t("task.automation.assignedToLiaoran")}
              </div>
              {importWarnings.map((warning) => (
                <p key={warning} className="mt-1 text-xs">
                  {t(TASK_IMPORT_WARNING_KEYS[warning])}
                </p>
              ))}
            </div>
          )}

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
                      disabled={submitting}
                      onClick={() =>
                        setAttachments((prev) =>
                          prev.filter((_, idx) => idx !== i),
                        )
                      }
                      className="text-muted-foreground hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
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
              onClick={() => !submittingRef.current && close()}
              disabled={saving}
            >
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {t("quickAdd.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
