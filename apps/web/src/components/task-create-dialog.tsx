import { LiaoranIcon } from "@/components/logo-mark";
import { useTaskScheduleDraft } from "@liaoran/shared/hooks/use-task-schedule-draft";
import { objectKey } from "@liaoran/shared/util/object-key";
import {
  decodeTaskExport,
  prepareTaskImport,
  refreshLocalData,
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
  isLiaoranOwned,
} from "@liaoran/shared/agent/display-name";
import { parseTaskInput } from "@liaoran/shared/task-input/parse-task-input";
import { FileText, Paperclip, X } from "lucide-react";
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
import { useAgents, useRunAgent } from "@/hooks/use-agents";
import { useCreateTask, useUploadTaskAttachments } from "@/hooks/use-tasks";
import { useCaptureContext } from "@/lib/use-capture-context";
import { useI18n } from "@/lib/i18n";
import { showQuotaAwareErrorToast } from "@/lib/billing-errors";
import { localFirstClient } from "@/lib/local-first";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";
import { useCurrentSpace } from "@/hooks/use-spaces";
import { useProtectedSession } from "@/lib/session-context";
import { OrganizationOwnerChip } from "@/components/task/organization-owner-picker";

type EnergyLevel = NonNullable<Task["energyLevel"]>;

function lowerKey(names: readonly string[]): string {
  return [...names]
    .map((n) => n.toLowerCase())
    .sort()
    .join("\n");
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
      <LiaoranIcon className="size-4" />
      <span>{name}</span>
      {assigned && <X aria-hidden="true" className="size-3.5" />}
    </button>
  );
}

export function TaskCreateDialog() {
  const { canWrite, isOrganization } = useCurrentSpace();
  const { user } = useProtectedSession();
  const { t } = useI18n();
  const open = useUiStore((s) => s.quickAddOpen);
  const close = useUiStore((s) => s.closeQuickAdd);
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);
  const requestTaskListFocus = useUiStore((s) => s.requestTaskListFocus);
  const captureContext = useCaptureContext();

  const create = useCreateTask();
  const runAgent = useRunAgent();
  const uploadAttachments = useUploadTaskAttachments();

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
  const [assigneeId, setAssigneeId] = useState<string | null>(() =>
    isOrganization ? user.id : null,
  );
  const { schedule, setSchedule, dueDate, setDueDate, runNow, selectRunNow } =
    useTaskScheduleDraft(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [draftRecurrence, setRecurrence] = useState<TaskRecurrence | null>(null);
  const recurrence = runNow ? null : draftRecurrence;
  const [priority, setPriority] = useState<TaskPriority | null>(null);
  const [energyLevel, setEnergyLevel] = useState<EnergyLevel | null>(null);

  const [placement, setPlacement] = useState<{
    projectId: string | null;
    sectionId: string | null;
  }>({ projectId: null, sectionId: null });
  const { projectId, sectionId } = placement;
  const [labelNames, setLabelNames] = useState<string[]>([]);
  const [contexts, setContexts] = useState<string[]>([]);

  const [attachments, setAttachments] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);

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

  useEffect(() => {
    if (importedRef.current) return;
    if (parsedProjectKey === null && lastParsedProjectKeyRef.current === null) {
      return;
    }
    lastParsedProjectKeyRef.current = parsedProjectKey;

    setPlacement((current) =>
      current.projectId === parsedProjectId
        ? current
        : { projectId: parsedProjectId, sectionId: null },
    );
  }, [parsedProjectKey, parsedProjectId]);

  useEffect(() => {
    if (importedRef.current) return;
    if (parsedDueMs !== null) setDueDate(new Date(parsedDueMs));
  }, [parsedDueMs, setDueDate]);
  useEffect(() => {
    if (importedRef.current) return;
    setPriority(parsed.priority);
  }, [parsed.priority]);
  useEffect(() => {
    if (importedRef.current) return;
    setRecurrence(
      parsed.recurrence ? { rule: parsed.recurrence, strategy: "fluid" } : null,
    );
  }, [parsed.recurrence]);

  useEffect(() => {
    if (importedRef.current) return;
    setLabelNames([...parsed.labelNames]);
  }, [parsedLabelKey]);

  useEffect(() => {
    if (importedRef.current) return;
    setContexts([...parsed.contextNames]);
  }, [parsedContextKey]);

  useEffect(() => {
    if (open) {
      const context = captureContext;
      setPlacement({
        projectId: context.projectId,
        sectionId: context.sectionId,
      });
      setDueDate(context.dueDate);
      return;
    }
    setTitle("");
    setDescription("");
    setAssigneeId(isOrganization ? user.id : null);
    setScheduleOpen(false);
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
  }, [open, setDueDate, captureContext, isOrganization, user.id]);

  const submitting = saving || importing;
  const savedTitle = imported ? title.trim() : parsed.title.trim();
  const importWarnings =
    imported?.owner === "liaoran"
      ? unresolvedImportWarnings(
          imported.warnings,
          imported.sourceHadSchedule,
          dueDate,
          recurrence,
          new Date(),
          schedule,
        )
      : [];
  const canSubmit =
    savedTitle.length > 0 && importWarnings.length === 0 && !submitting;
  const assignee = agentsQuery.data?.find(
    (agent) => agent.id === assigneeId && agent.botConfig != null,
  );
  const runNowOption = assignee && !imported
    ? {
        label: t("task.trigger.now").replace("{name}", () =>
          getAgentDisplayName(assignee, t("brand.agentName")),
        ),
        selected: runNow,
        onSelect: () => {
          selectRunNow();
          setRecurrence(null);
          setScheduleOpen(false);
        },
      }
    : undefined;

  function changeAssignee(id: string | null) {
    setAssigneeId(id);
    if (!isLiaoranOwned(id, agentsQuery.data ?? [])) {
      setSchedule((current) => ({ ...current, trigger: null }));
      setScheduleOpen(false);
    }
  }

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
        schedule,
      );
      if (warnings.length > 0) {
        setError(t(TASK_IMPORT_WARNING_KEYS[warnings[0]]));
        return;
      }
    }
    submittingRef.current = true;
    setSaving(true);
    setScheduleOpen(false);
    const agentIdToRun = runNowOption?.selected ? assignee?.id : undefined;

    let task: Task;
    try {
      task = await create.mutateAsync({
        title: cleanedTitle,
        status: imported?.status ?? "inbox",
        description: description.trim() ? description.trim() : null,
        priority,
        energyLevel,
        ...schedule,
        projectId,
        sectionId,
        recurrence,
        contexts: contexts.length > 0 ? contexts : undefined,
        labelNames: labelNames.length > 0 ? labelNames : undefined,
        ...(isOrganization || assigneeId ? { assigneeId } : {}),
      });
    } catch (err) {
      submittingRef.current = false;
      setSaving(false);
      setError(err instanceof Error ? err.message : t("quickAdd.error"));
      return;
    }

    try {
      if (attachments.length > 0) {
        await refreshLocalData(localFirstClient);
        await uploadAttachments.mutateAsync({
          taskId: task.id,
          files: attachments,
        });
      }
    } catch (err) {
      showQuotaAwareErrorToast(
        t,
        err,
        t("task.detail.attachments.uploadError").replace(
          "{error}",
          err instanceof Error ? err.message : String(err),
        ),
      );
      return;
    } finally {
      requestTaskListFocus(task.id);
      close();
    }
    if (!agentIdToRun) return;
    try {
      if (attachments.length === 0) await refreshLocalData(localFirstClient);
      const run = await runAgent.mutateAsync({
        agentId: agentIdToRun,
        taskId: task.id,
      });
      openAgentTerminal(run.id);
    } catch (err) {
      showQuotaAwareErrorToast(t, err, t("terminal.failed"));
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
      setAssigneeId(input.assigneeId ?? (isOrganization ? user.id : null));
      setScheduleOpen(false);
      setSchedule({
        dueDate: input.dueDate ?? null,
        trigger: input.trigger ?? null,
        time: input.time ?? null,
        timezone: input.timezone ?? null,
      });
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
      open={open && canWrite}
      onOpenChange={(v) => !v && !submittingRef.current && close()}
      disablePointerDismissal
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

              e.target.value = "";
            }}
          />
          <fieldset disabled={submitting} className="m-0 min-w-0 border-0 p-0">
            <MetaChipStrip
              projects={projects}
              dueDate={dueDate}
              schedule={schedule}
              scheduleOpen={scheduleOpen}
              onScheduleOpenChange={setScheduleOpen}
              runNow={runNowOption}
              onScheduleChange={(next) => {
                setSchedule(next);
                setRecurrence(next.recurrence);
              }}
              recurrence={recurrence}
              supportsTaskEvents={Boolean(assignee)}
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
                !imported && isOrganization ? (
                  <OrganizationOwnerChip
                    assigneeId={assigneeId}
                    agents={agentsQuery.data ?? []}
                    disabled={submitting || !canWrite}
                    onChange={changeAssignee}
                    onSelectionComplete={(id) => {
                      if (
                        !submittingRef.current &&
                        isLiaoranOwned(id, agentsQuery.data ?? [])
                      ) {
                        setScheduleOpen(true);
                      }
                    }}
                  />
                ) : !imported && secretary ? (
                  <TaskAssigneeChip
                    assigned={assigneeId != null}
                    disabled={submitting}
                    name={getAgentDisplayName(secretary, t("brand.agentName"))}
                    onToggle={() => {
                      const id = assigneeId == null ? secretary.id : null;
                      changeAssignee(id);
                      if (id) setScheduleOpen(true);
                    }}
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
                <LiaoranIcon className="size-4" />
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
                {attachments.map((file) => (
                  <li
                    key={objectKey(file)}
                    className="flex items-center gap-2 rounded-md border border-border/60 bg-background/40 px-2 py-1 text-xs"
                  >
                    <FileText className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="flex-1 truncate">{file.name}</span>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() =>
                        setAttachments((prev) =>
                          prev.filter((item) => item !== file),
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
              {t(
                runNowOption?.selected ? "quickAdd.submitAndRun" : "quickAdd.submit",
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
