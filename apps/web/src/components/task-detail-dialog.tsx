import type { Task, TaskStatus } from "@liaoran/shared";
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  Loader2,
  Play,
  Plus,
  Square,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { MarkdownViewer } from "@/components/ui/markdown-viewer";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar";
import { useAgents, useStopAgentTask } from "@/hooks/use-agents";
import { useAreas } from "@/hooks/use-areas";
import {
  useComments,
  useCreateComment,
  useDeleteComment,
} from "@/hooks/use-comments";
import { useProjects } from "@/hooks/use-projects";
import { useSections } from "@/hooks/use-sections";
import {
  useAskAI,
  useCoachRunsForTask,
  useDeleteTask,
  useTask,
  useUpdateTask,
  type CoachRunRow,
} from "@/hooks/use-tasks";
import { TaskDependencies } from "@/components/task-dependencies";
import { TaskLabelsEditor } from "@/components/task-labels-editor";
import { useI18n } from "@/lib/i18n";
import type { TranslationKey } from "@/locales/schema";
import { useUiStore } from "@/stores/ui";
import {
  applyChecklistItemEdit,
  cancelChecklistItemEdit,
  parseContexts,
  parseChecklist,
  startChecklistItemEdit,
  syncChecklistItemEdit,
  type ChecklistEditState,
  type ChecklistItem,
} from "./task-detail.helpers";

const STATUS_OPTIONS: TaskStatus[] = [
  "inbox",
  "next",
  "in_progress",
  "waiting",
  "blocked",
  "someday",
  "reference",
  "done",
  "archived",
];

const STATUS_LABEL_KEYS: Record<TaskStatus, TranslationKey> = {
  inbox: "task.status.inbox",
  next: "task.status.next",
  waiting: "task.status.waiting",
  in_progress: "task.status.in_progress",
  blocked: "task.status.blocked",
  someday: "task.status.someday",
  reference: "task.status.reference",
  done: "task.status.done",
  archived: "task.status.archived",
};

const STATUS_TONE: Record<TaskStatus, string> = {
  inbox: "border-slate-500/30 bg-slate-500/10 text-slate-300",
  next: "border-blue-500/30 bg-blue-500/10 text-blue-300",
  in_progress: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  waiting: "border-violet-500/30 bg-violet-500/10 text-violet-300",
  blocked: "border-red-500/30 bg-red-500/10 text-red-300",
  someday: "border-zinc-500/30 bg-zinc-500/10 text-zinc-300",
  reference: "border-slate-500/30 bg-slate-500/10 text-slate-300",
  done: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  archived: "border-zinc-700/40 bg-zinc-800/40 text-zinc-400",
};

const PRIORITY_OPTIONS = ["low", "medium", "high", "urgent"] as const;
const ENERGY_OPTIONS = ["low", "medium", "high"] as const;
const TIME_OPTIONS = [
  "5min",
  "15min",
  "30min",
  "1hr",
  "2hr",
  "4hr",
  "4hr+",
] as const;
const NONE = "__none__";

function toDateInput(value: Task["dueDate"]): string {
  if (!value) return "";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
}

function fromDateInput(value: string): Date | null {
  if (!value) return null;
  const d = new Date(`${value}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function getCommentAuthorInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const source = parts.length > 1 ? [parts[0], parts[parts.length - 1]] : parts;
  const initials = source
    .map((part) => Array.from(part)[0]?.toLocaleUpperCase())
    .join("");
  return initials || "?";
}

export function TaskDetailDialog() {
  const taskDetailId = useUiStore((s) => s.taskDetailId);
  const closeTaskDetail = useUiStore((s) => s.closeTaskDetail);

  return (
    <Dialog
      open={!!taskDetailId}
      onOpenChange={(open) => !open && closeTaskDetail()}
    >
      <DialogContent
        className="flex h-[88vh] max-h-[88vh] w-full max-w-[calc(100vw-2rem)] flex-col gap-0 overflow-hidden bg-[#151617] p-0 sm:max-w-6xl xl:max-w-7xl"
        aria-describedby={undefined}
      >
        {taskDetailId && (
          <TaskDetailBody taskId={taskDetailId} onClose={closeTaskDetail} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function TaskDetailBody({
  taskId,
  onClose,
}: {
  taskId: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { data: task, isLoading } = useTask(taskId, { live: true });
  const update = useUpdateTask();
  const del = useDeleteTask();

  if (isLoading || !task) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  function patch(body: Partial<Task>) {
    update.mutate({ taskId: task!.id, ...body });
  }

  function handleDelete() {
    del.mutate(task!.id);
    onClose();
  }

  const statusLabel = t(STATUS_LABEL_KEYS[task.status]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <DialogTitle className="sr-only">{task.title}</DialogTitle>
      <div className="border-b border-border bg-[#171819] px-6 py-5 pr-14">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-medium ${STATUS_TONE[task.status]}`}
          >
            {statusLabel}
          </span>
        </div>
        <TaskTitleField task={task} onSave={(title) => patch({ title })} />
      </div>

      {task.status === "blocked" && (
        <div className="mx-6 mt-4 flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-400">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="font-medium">{t("task.status.blocked")}</div>
            <BlockerReasonField
              task={task}
              onSave={(blockerReason) => patch({ blockerReason })}
            />
          </div>
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_360px]">
        <main className="min-h-0 overflow-y-auto px-6 py-5">
          <div className="mx-auto flex max-w-5xl flex-col gap-5">
            <TaskGtdClarityPanel task={task} />
            <TaskDescriptionField
              task={task}
              onSave={(description) => patch({ description })}
            />
            <TaskChecklistEditor
              task={task}
              onSave={(checklist) => patch({ checklist })}
            />
            <TaskDependencies task={task} />
            <TaskCommentsThread taskId={task.id} />
          </div>
        </main>

        <aside className="min-h-0 overflow-y-auto border-t border-border bg-[#141516]/80 px-5 py-5 lg:border-l lg:border-t-0">
          <div className="flex flex-col gap-5">
            <SidebarSection title={t("task.detail.organize")}>
              <TaskMetaGrid task={task} patch={patch} />
            </SidebarSection>
            <SidebarSection title={t("task.detail.contexts")}>
              <TaskLabelsEditor
                taskId={task.id}
                projectId={task.projectId ?? null}
                kind="context"
                hideTitle
              />
            </SidebarSection>
            <SidebarSection title={t("task.detail.labels")}>
              <TaskLabelsEditor
                taskId={task.id}
                projectId={task.projectId ?? null}
                hideTitle
              />
            </SidebarSection>
            <TaskAgentRunPanel task={task} />
            <div className="border-t border-border pt-4">
              <Button
                variant="ghost"
                size="sm"
                className="w-full justify-start text-muted-foreground hover:text-destructive"
                onClick={handleDelete}
                disabled={del.isPending}
              >
                <Trash2 className="h-4 w-4" />
                {t("task.delete")}
              </Button>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

function TaskGtdClarityPanel({ task }: { task: Task }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const { data: projects = [] } = useProjects();
  const { data: agents = [] } = useAgents();
  const contexts = useMemo(() => parseContexts(task.contexts), [task.contexts]);
  const projectName = projects.find((p) => p.id === task.projectId)?.name;
  const assigneeName = agents.find((a) => a.id === task.assigneeId)?.name;
  const hasOutcome = !!task.description?.trim();
  const hasContext = contexts.length > 0;
  const needsClarify = task.status === "inbox" || !hasOutcome || !hasContext;

  const items = [
    {
      key: "status",
      label: t("task.detail.clarity.status"),
      value: t(STATUS_LABEL_KEYS[task.status]),
      isReady: task.status !== "inbox",
    },
    {
      key: "outcome",
      label: t("task.detail.clarity.outcome"),
      value: hasOutcome
        ? t("task.detail.clarity.outcomeReady")
        : t("task.detail.clarity.outcomeMissing"),
      isReady: hasOutcome,
    },
    {
      key: "context",
      label: t("task.detail.clarity.context"),
      value: hasContext
        ? contexts.join(", ")
        : t("task.detail.clarity.contextMissing"),
      isReady: hasContext,
    },
    {
      key: "project",
      label: t("task.detail.clarity.project"),
      value: projectName ?? t("task.detail.clarity.projectMissing"),
      isReady: !!projectName,
    },
    {
      key: "owner",
      label: t("task.detail.clarity.owner"),
      value: assigneeName ?? t("task.detail.clarity.ownerMissing"),
      isReady: !!assigneeName,
    },
  ];
  const readyCount = items.filter((item) => item.isReady).length;
  const missingItems = items.filter((item) => !item.isReady);
  const summaryText =
    missingItems.length > 0
      ? `${t("task.detail.clarity.needsPrefix")} ${missingItems
          .map((item) => item.label)
          .join(" · ")}`
      : t("task.detail.clarity.ready");

  return (
    <section
      className={`rounded-xl border ${
        needsClarify
          ? "border-amber-500/25 bg-amber-500/5"
          : "border-emerald-500/25 bg-emerald-500/5"
      }`}
    >
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left"
        aria-expanded={expanded}
        aria-label={`${t("task.detail.clarity.title")} ${readyCount}/${items.length}`}
      >
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform ${
            expanded ? "rotate-0" : "-rotate-90"
          }`}
        />
        <span
          className={`h-2 w-2 shrink-0 rounded-full ${
            needsClarify ? "bg-amber-400" : "bg-emerald-400"
          }`}
        />
        <span className="shrink-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          GTD
        </span>
        <span className="shrink-0 rounded-full border border-border/70 px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground">
          {readyCount}/{items.length}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm text-foreground/90">
          {summaryText}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-border/60 px-4 pb-4 pt-3">
          <p className="mb-3 text-xs leading-5 text-muted-foreground">
            {t("task.detail.clarity.help")}
          </p>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {(missingItems.length > 0 ? missingItems : items).map((item) => (
              <div
                key={item.key}
                className={`min-w-0 rounded-lg border border-border/70 bg-background/40 px-3 py-2.5 ${
                  item.key === "context" ? "md:col-span-2" : ""
                }`}
              >
                <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  {item.isReady ? (
                    <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                  ) : (
                    <XCircle className="h-3 w-3 text-amber-400" />
                  )}
                  {item.label}
                </div>
                <div className="break-words text-sm leading-5 text-foreground">
                  {item.value}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

function SectionHeader({
  title,
  children,
}: {
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
      </h3>
      {children}
    </div>
  );
}

function SidebarSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section>
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
      </h3>
      {children}
    </section>
  );
}

function TaskTitleField({
  task,
  onSave,
}: {
  task: Task;
  onSave: (title: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(task.title);

  useEffect(() => {
    if (!editing) setValue(task.title);
  }, [task.title, editing]);

  function commit() {
    const trimmed = value.trim();
    if (trimmed && trimmed !== task.title) onSave(trimmed);
    else setValue(task.title);
    setEditing(false);
  }

  if (editing) {
    return (
      <Input
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
          if (e.key === "Escape") {
            e.preventDefault();
            setValue(task.title);
            setEditing(false);
          }
        }}
        className="text-xl font-semibold tracking-[-0.02em]"
      />
    );
  }

  return (
    <button
      type="button"
      onClick={() => setEditing(true)}
      className="block w-full text-left text-xl font-semibold leading-tight tracking-[-0.02em] text-foreground hover:text-foreground/90"
    >
      {task.title}
    </button>
  );
}

function TaskDescriptionField({
  task,
  onSave,
}: {
  task: Task;
  onSave: (description: string | null) => void;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(task.description ?? "");

  useEffect(() => {
    if (!editing) setValue(task.description ?? "");
  }, [task.description, editing]);

  function save() {
    const trimmed = value.trim();
    onSave(trimmed.length > 0 ? trimmed : null);
    setEditing(false);
  }

  return (
    <section className="rounded-xl border border-border bg-card/30 p-4">
      <SectionHeader title={t("task.detail.description")} />
      {editing ? (
        <div className="flex flex-col gap-2">
          <Textarea
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={t("task.detail.descriptionPlaceholder")}
            rows={6}
          />
          <div className="flex gap-2">
            <Button size="sm" onClick={save}>
              {t("common.save")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setValue(task.description ?? "");
                setEditing(false);
              }}
            >
              {t("common.cancel")}
            </Button>
          </div>
        </div>
      ) : (
        <div
          onClick={() => setEditing(true)}
          className="min-h-28 cursor-text rounded-lg border border-border bg-background/70 p-4 text-sm leading-6 hover:bg-accent/30"
        >
          {task.description ? (
            <MarkdownViewer
              content={task.description}
              className="break-words"
              compact
            />
          ) : (
            <p className="text-muted-foreground">
              {t("task.detail.noDescription")}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function TaskMetaGrid({
  task,
  patch,
}: {
  task: Task;
  patch: (body: Partial<Task>) => void;
}) {
  const { data: projects = [] } = useProjects();
  const { data: areas = [] } = useAreas();
  const { data: sections = [] } = useSections(task.projectId ?? null);
  const { data: allAgents = [] } = useAgents();

  const assigneeOptions = useMemo(() => {
    const base = allAgents.map((a) => ({ value: a.id, label: a.name }));
    if (task.assigneeId && !base.some((o) => o.value === task.assigneeId)) {
      const current = allAgents.find((a) => a.id === task.assigneeId);
      if (current) base.push({ value: current.id, label: current.name });
    }
    return base;
  }, [allAgents, task.assigneeId]);

  return (
    <div className="grid grid-cols-1 gap-3">
      <MetaSelect
        labelKey="task.detail.status"
        value={task.status}
        onChange={(v) => patch({ status: v as TaskStatus })}
        options={STATUS_OPTIONS.map((s) => ({
          value: s,
          labelKey: STATUS_LABEL_KEYS[s],
        }))}
      />
      <MetaSelect
        labelKey="task.detail.priority"
        value={task.priority ?? null}
        onChange={(v) =>
          patch({ priority: v === null ? null : (v as Task["priority"]) })
        }
        options={PRIORITY_OPTIONS.map((p) => ({
          value: p,
          labelKey: `task.priority.${p}` as TranslationKey,
        }))}
        nullable
      />
      <MetaSelect
        labelKey="task.detail.energy"
        value={task.energyLevel ?? null}
        onChange={(v) =>
          patch({ energyLevel: v === null ? null : (v as Task["energyLevel"]) })
        }
        options={ENERGY_OPTIONS.map((e) => ({
          value: e,
          labelKey: `task.energy.${e}` as TranslationKey,
        }))}
        nullable
      />
      <MetaSelect
        labelKey="task.detail.timeEstimate"
        value={task.timeEstimate ?? null}
        onChange={(v) =>
          patch({
            timeEstimate: v === null ? null : (v as Task["timeEstimate"]),
          })
        }
        options={TIME_OPTIONS.map((tm) => ({
          value: tm,
          labelKey: `task.time.${tm}` as TranslationKey,
        }))}
        nullable
      />
      <DateField
        labelKey="task.detail.dueDate"
        value={task.dueDate ?? null}
        onChange={(d) => patch({ dueDate: d })}
      />
      <DateField
        labelKey="task.detail.startDate"
        value={task.startDate ?? null}
        onChange={(d) => patch({ startDate: d })}
      />
      <MetaSelect
        labelKey="task.detail.project"
        value={task.projectId ?? null}
        onChange={(v) => patch({ projectId: v, sectionId: null })}
        options={projects.map((p) => ({ value: p.id, label: p.name }))}
        nullable
      />
      <MetaSelect
        labelKey="task.detail.section"
        value={task.sectionId ?? null}
        onChange={(v) => patch({ sectionId: v })}
        options={sections.map((s) => ({ value: s.id, label: s.title }))}
        nullable
        disabled={!task.projectId}
      />
      <MetaSelect
        labelKey="task.detail.area"
        value={task.areaId ?? null}
        onChange={(v) => patch({ areaId: v })}
        options={areas.map((a) => ({ value: a.id, label: a.name }))}
        nullable
      />
      <MetaSelect
        labelKey="task.detail.assignee"
        value={task.assigneeId ?? null}
        onChange={(v) => patch({ assigneeId: v })}
        options={assigneeOptions}
        nullable
      />
    </div>
  );
}

function MetaSelect({
  labelKey,
  value,
  onChange,
  options,
  nullable,
  disabled,
}: {
  labelKey: TranslationKey;
  value: string | null;
  onChange: (value: string | null) => void;
  options: Array<{ value: string; label?: string; labelKey?: TranslationKey }>;
  nullable?: boolean;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const selected = value ?? NONE;
  return (
    <div>
      <label className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {t(labelKey)}
      </label>
      <Select
        value={selected}
        onValueChange={(v) => onChange(v === NONE ? null : v)}
        disabled={disabled}
      >
        <SelectTrigger className="h-9 text-sm">
          <SelectValue placeholder={t("task.detail.none")} />
        </SelectTrigger>
        <SelectContent>
          {nullable && (
            <SelectItem value={NONE}>{t("task.detail.none")}</SelectItem>
          )}
          {options.map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>
              {opt.labelKey ? t(opt.labelKey) : opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function DateField({
  labelKey,
  value,
  onChange,
}: {
  labelKey: TranslationKey;
  value: Date | null;
  onChange: (date: Date | null) => void;
}) {
  const { t } = useI18n();
  return (
    <div>
      <label className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {t(labelKey)}
      </label>
      <Input
        type="date"
        value={toDateInput(value)}
        onChange={(e) => onChange(fromDateInput(e.target.value))}
        className="h-9 text-sm"
      />
    </div>
  );
}

function TaskChecklistEditor({
  task,
  onSave,
}: {
  task: Task;
  onSave: (checklist: ChecklistItem[]) => void;
}) {
  const { t } = useI18n();
  const items = useMemo(() => parseChecklist(task.checklist), [task.checklist]);
  const [newText, setNewText] = useState("");
  const [editState, setEditState] = useState<ChecklistEditState>({
    editingItemId: null,
    editingText: "",
  });
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setEditState((prev) => syncChecklistItemEdit(items, prev, false));
  }, [items]);

  const doneCount = items.filter((i) => i.isCompleted).length;
  const allDone = items.length > 0 && doneCount === items.length;

  function toggle(id: string) {
    onSave(
      items.map((i) =>
        i.id === id ? { ...i, isCompleted: !i.isCompleted } : i,
      ),
    );
  }

  function addItem() {
    const text = newText.trim();
    if (!text) return;
    onSave([
      ...items,
      { id: crypto.randomUUID(), title: text, isCompleted: false },
    ]);
    setNewText("");
    setTimeout(() => inputRef.current?.focus(), 0);
  }

  function startEdit(item: ChecklistItem) {
    setEditState(startChecklistItemEdit(item, false));
  }

  function commitEdit() {
    const { updatedItems, nextState } = applyChecklistItemEdit(
      items,
      editState,
    );
    if (updatedItems) onSave(updatedItems);
    setEditState(nextState);
  }

  function remove(id: string) {
    if (editState.editingItemId === id) setEditState(cancelChecklistItemEdit());
    onSave(items.filter((i) => i.id !== id));
  }

  return (
    <section className="rounded-xl border border-border bg-card/30 p-4">
      <SectionHeader title={t("task.detail.checklist")}>
        {items.length > 0 && (
          <span className="inline-flex items-center gap-1 normal-case text-[11px] font-normal text-muted-foreground/80">
            {allDone && <CheckCircle2 className="h-3 w-3 text-emerald-400" />}
            {doneCount}/{items.length}
          </span>
        )}
      </SectionHeader>
      {items.length > 0 && (
        <div className="mb-2 h-1 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-emerald-500 transition-all duration-300"
            style={{ width: `${(doneCount / items.length) * 100}%` }}
          />
        </div>
      )}
      <div className="flex flex-col gap-1">
        {items.map((item) => {
          const isEditing = editState.editingItemId === item.id;
          return (
            <div
              key={item.id}
              className="group flex items-start gap-2 rounded px-1 py-1 hover:bg-accent/30"
            >
              <Checkbox
                checked={item.isCompleted}
                onChange={() => toggle(item.id)}
                className="mt-0.5"
                disabled={isEditing}
              />
              {isEditing ? (
                <Input
                  autoFocus
                  value={editState.editingText}
                  onChange={(e) =>
                    setEditState({ ...editState, editingText: e.target.value })
                  }
                  onBlur={commitEdit}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitEdit();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setEditState(cancelChecklistItemEdit());
                    }
                  }}
                  className="h-7 flex-1 text-sm"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => startEdit(item)}
                  className={`flex-1 text-left text-sm ${
                    item.isCompleted ? "text-muted-foreground line-through" : ""
                  }`}
                >
                  {item.title}
                </button>
              )}
              <button
                type="button"
                onClick={() => remove(item.id)}
                className="opacity-0 transition group-hover:opacity-100 hover:text-destructive"
                aria-label="Remove"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
        <div className="flex items-center gap-2 pt-1">
          <Plus className="h-4 w-4 text-muted-foreground" />
          <Input
            ref={inputRef}
            value={newText}
            onChange={(e) => setNewText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addItem();
              }
            }}
            placeholder={t("task.detail.addChecklistItem")}
            className="h-7 text-sm"
          />
        </div>
      </div>
    </section>
  );
}

function BlockerReasonField({
  task,
  onSave,
}: {
  task: Task;
  onSave: (reason: string | null) => void;
}) {
  const { t } = useI18n();
  const [value, setValue] = useState(task.blockerReason ?? "");

  useEffect(() => setValue(task.blockerReason ?? ""), [task.blockerReason]);

  function commit() {
    const trimmed = value.trim();
    onSave(trimmed.length > 0 ? trimmed : null);
  }

  return (
    <Input
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
          (e.target as HTMLInputElement).blur();
        }
      }}
      placeholder={t("task.detail.blockerReasonPlaceholder")}
      className="mt-1 h-7 border-red-500/30 bg-transparent text-xs text-red-200"
    />
  );
}

function TaskCommentsThread({ taskId }: { taskId: string }) {
  const { t } = useI18n();
  const { data: comments = [] } = useComments(taskId, { live: true });
  const create = useCreateComment();
  const del = useDeleteComment();
  const [text, setText] = useState("");

  function submit() {
    const trimmed = text.trim();
    if (!trimmed || create.isPending) return;
    create.mutate({ taskId, text: trimmed }, { onSuccess: () => setText("") });
  }

  return (
    <section className="rounded-xl border border-border bg-card/30 p-4">
      <SectionHeader title={t("task.detail.comments")} />
      <div className="flex flex-col gap-2">
        {comments.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {t("task.detail.noComments")}
          </p>
        ) : (
          comments.map((c) => {
            const authorName =
              c.author?.name?.trim() || t("task.detail.unknownAuthor");
            const authorInitials = getCommentAuthorInitials(authorName);

            return (
              <div
                key={c.id}
                className="group rounded-md border border-border bg-muted/10 px-3 py-2 text-sm"
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <Avatar size="sm" className="border border-border/70">
                      {c.author?.avatarUrl ? (
                        <AvatarImage
                          src={c.author.avatarUrl}
                          alt={authorName}
                        />
                      ) : null}
                      <AvatarFallback className="bg-background text-[10px] font-semibold uppercase text-muted-foreground">
                        {authorInitials}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <div className="flex min-w-0 items-center gap-1.5 whitespace-nowrap leading-none">
                        <span className="truncate text-xs font-medium text-foreground">
                          {authorName}
                        </span>
                        {c.author?.isBot ? (
                          <span className="rounded-full border border-blue-500/30 bg-blue-500/10 px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide text-blue-300">
                            {t("task.detail.botAuthor")}
                          </span>
                        ) : null}
                        <span className="shrink-0 text-[10px] text-muted-foreground">
                          · {new Date(c.createdAt).toLocaleString()}
                        </span>
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => del.mutate(c.id)}
                    className="opacity-0 transition group-hover:opacity-100 hover:text-destructive"
                    aria-label={t("task.delete")}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
                <MarkdownViewer
                  content={c.text}
                  compact
                  className="break-words"
                />
              </div>
            );
          })
        )}
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder={t("task.detail.addComment")}
          rows={2}
          className="text-sm"
        />
        <div className="flex justify-end">
          <Button
            size="sm"
            onClick={submit}
            disabled={!text.trim() || create.isPending}
          >
            {t("task.detail.post")}
          </Button>
        </div>
      </div>
    </section>
  );
}

function TaskAgentRunPanel({ task }: { task: Task }) {
  const { t } = useI18n();
  const { data: agents = [] } = useAgents();
  const { data: coachRuns = [] } = useCoachRunsForTask(task.id);
  const ask = useAskAI();
  const stop = useStopAgentTask();
  const [error, setError] = useState<string | null>(null);

  const coach = agents.find((a) => a.botConfig?.persona === "gtd-coach");
  const cfg = coach?.botConfig;
  const isBound = !!(cfg?.provider && cfg?.model);
  const activeRun = coachRuns.find(
    (r) => r.status === "pending" || r.status === "running",
  );

  const canAsk = !!coach && isBound && !activeRun;
  const blockedReason = !coach
    ? t("task.detail.askAi.noCoach")
    : !isBound
      ? t("task.detail.askAi.notBound")
      : activeRun
        ? t("task.detail.askAi.alreadyActive")
        : null;

  function handleAsk() {
    setError(null);
    ask.mutate(task.id, {
      onError: (err) =>
        setError(err instanceof Error ? err.message : String(err)),
    });
  }

  return (
    <SidebarSection title={t("task.detail.askAi.title")}>
      <div className="space-y-2 rounded-xl border border-primary/20 bg-primary/5 p-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-medium">
              {coach?.name ?? t("task.detail.askAi.fallbackName")}
            </div>
            <div className="mt-1 text-xs leading-5 text-muted-foreground">
              {t("task.detail.askAi.description")}
            </div>
            <div className="text-xs text-muted-foreground">
              {isBound
                ? `${cfg!.provider} · ${cfg!.model}`
                : t("task.detail.askAi.coachUnbound")}
            </div>
          </div>
          <Button
            size="sm"
            onClick={handleAsk}
            disabled={!canAsk || ask.isPending}
            title={blockedReason ?? undefined}
          >
            {ask.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Play className="h-4 w-4" />
            )}
            {t("task.detail.askAi.cta")}
          </Button>
        </div>
        {blockedReason && (
          <p className="text-[11px] text-amber-400">{blockedReason}</p>
        )}
        {error && <p className="text-[11px] text-destructive">{error}</p>}
      </div>
      {coachRuns.length > 0 && (
        <div className="mt-3 space-y-1">
          {coachRuns.map((row) => (
            <CoachRunRowView key={row.id} row={row} stop={stop} />
          ))}
        </div>
      )}
    </SidebarSection>
  );
}

function CoachRunRowView({
  row,
  stop,
}: {
  row: CoachRunRow;
  stop: ReturnType<typeof useStopAgentTask>;
}) {
  const { t } = useI18n();
  const openTerminal = useUiStore((s) => s.openAgentTerminal);
  const isActive = row.status === "pending" || row.status === "running";
  const statusColor =
    row.status === "running"
      ? "text-amber-400"
      : row.status === "pending"
        ? "text-blue-300"
        : row.status === "completed"
          ? "text-emerald-400"
          : row.status === "failed"
            ? "text-destructive"
            : "text-muted-foreground";

  return (
    <div className="flex items-start gap-2 rounded-md border border-border px-3 py-2 text-xs">
      <button
        type="button"
        onClick={() => openTerminal(row.id)}
        className="min-w-0 flex-1 space-y-1 text-left"
        title={t("terminal.open")}
      >
        <div className={`font-medium uppercase tracking-wide ${statusColor}`}>
          {row.status}
        </div>
        {row.summary && (
          <div className="text-foreground/90 line-clamp-2">{row.summary}</div>
        )}
        {row.error && <div className="text-destructive">{row.error}</div>}
        <div className="text-muted-foreground">
          {row.startedAt
            ? new Date(row.startedAt).toLocaleString()
            : new Date(row.createdAt).toLocaleString()}
        </div>
      </button>
      {isActive && (
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          title={t("task.detail.run.stop")}
          onClick={() =>
            stop.mutate({ agentTaskId: row.id, taskId: row.taskId })
          }
          disabled={stop.isPending}
        >
          <Square className="h-3 w-3" />
        </Button>
      )}
    </div>
  );
}
