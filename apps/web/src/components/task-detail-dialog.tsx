import type { Task, TaskStatus } from "@liaoran/shared";
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  Loader2,
  Pencil,
  Play,
  Plus,
  Send,
  X,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { InlineCalendar } from "@/components/ui/inline-calendar";
import { Input } from "@/components/ui/input";
import { InlineMarkdown } from "@/components/ui/inline-markdown";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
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
import {
  useAgents,
  useCreateAgent,
  useRunAgent,
  useUpdateAgent,
  type AgentSummary,
} from "@/hooks/use-agents";
import { useLiaoranRun, useAckLiaoranReview } from "@/hooks/use-liaoran";
import {
  useComments,
  useCreateComment,
  useDeleteComment,
} from "@/hooks/use-comments";
import { AgentFormDialog } from "@/components/settings/agent-form-dialog";
import { usePersonas } from "@/hooks/use-personas";
import { useProjects } from "@/hooks/use-projects";
import { useSections } from "@/hooks/use-sections";
import {
  useAskAI,
  useLiaoranRunsForTask,
  useTask,
  useUpdateTask,
} from "@/hooks/use-tasks";
import { TaskDependencies } from "@/components/task-dependencies";
import { TaskLabelsEditor } from "@/components/task-labels-editor";
import { BlockerBanner, TaskStateRow } from "./task-state-row";
import { useI18n } from "@/lib/i18n";
import { parseContexts } from "@/lib/task-contexts";
import { isAwaitingReviewTask } from "@/lib/task-filter-defs";
import type { TranslationKey } from "@/locales/schema";
import { useUiStore } from "@/stores/ui";
import {
  applyChecklistItemEdit,
  cancelChecklistItemEdit,
  findLiaoranAgent,
  isLiaoranAgent,
  parseChecklist,
  startChecklistItemEdit,
  syncChecklistItemEdit,
  type ChecklistEditState,
  type ChecklistItem,
} from "./task-detail.helpers";


function interp(
  template: string,
  vars: Record<string, string | number>,
): string {
  return template.replace(/\{(\w+)\}/g, (_, k) =>
    k in vars ? String(vars[k]) : `{${k}}`,
  );
}

function relativeTime(date: Date): string {
  const diffMs = Date.now() - date.getTime();
  const minutes = Math.round(diffMs / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return `${days}d ago`;
}

const STATUS_HEADER_TONE: Record<TaskStatus, string> = {
  inbox:
    "border-slate-500/30 bg-gradient-to-r from-slate-500/20 via-slate-500/10 to-background",
  next:
    "border-blue-500/30 bg-gradient-to-r from-blue-500/20 via-blue-500/10 to-background",
  in_progress:
    "border-amber-500/30 bg-gradient-to-r from-amber-500/20 via-amber-500/10 to-background",
  waiting:
    "border-violet-500/30 bg-gradient-to-r from-violet-500/20 via-violet-500/10 to-background",
  blocked:
    "border-red-500/30 bg-gradient-to-r from-red-500/20 via-red-500/10 to-background",
  someday:
    "border-zinc-500/30 bg-gradient-to-r from-zinc-500/20 via-zinc-500/10 to-background",
  reference:
    "border-slate-500/30 bg-gradient-to-r from-slate-500/20 via-slate-500/10 to-background",
  done:
    "border-emerald-500/30 bg-gradient-to-r from-emerald-500/20 via-emerald-500/10 to-background",
  archived:
    "border-zinc-700/40 bg-gradient-to-r from-zinc-700/30 via-zinc-800/40 to-background",
};

const PRIORITY_OPTIONS = ["low", "medium", "high", "urgent"] as const;
const ENERGY_OPTIONS = ["low", "medium", "high"] as const;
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
        className="flex h-[88vh] max-h-[88vh] w-full flex-col gap-0 overflow-hidden bg-card p-0 sm:max-w-6xl xl:max-w-7xl"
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

  return (
    <div className="flex h-full min-h-0 flex-col">
      <DialogTitle className="sr-only">{task.title}</DialogTitle>
      <div
        className={`border-b px-6 py-4 pr-14 ${STATUS_HEADER_TONE[task.status]}`}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1 pt-0.5">
            <TaskTitleField task={task} onSave={(title) => patch({ title })} />
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
            <DispatchButton task={task} />
            <TaskAgentRunBadge task={task} />
          </div>
        </div>
      </div>

      <TaskStateRow task={task} patch={patch} onClose={onClose} />
      <BlockerBanner task={task} patch={patch} />

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <main className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <div className="mx-auto flex max-w-5xl flex-col gap-5">
            <TaskLiaoranBanner task={task} />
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

        <aside className="min-h-0 overflow-y-auto border-t border-border bg-background/50 px-5 py-5 lg:w-80 lg:shrink-0 lg:border-l lg:border-t-0 xl:w-96">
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
        <span className="shrink-0 rounded-full border border-border/70 px-1.5 py-0.5 text-xs font-medium leading-none text-muted-foreground">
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
                <div className="mb-1 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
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
        className="text-xl font-semibold tracking-tight"
      />
    );
  }

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => setEditing(true)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          setEditing(true);
        }
      }}
      className="block w-full cursor-text break-words text-left text-xl font-semibold leading-tight tracking-tight text-foreground hover:text-foreground/90"
    >
      <InlineMarkdown content={task.title} />
    </div>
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

  const hasDescription = !!task.description?.trim();

  return (
    <section className="rounded-xl border border-border bg-card/30 p-4">
      <SectionHeader title={t("task.detail.description")}>
        {!editing && hasDescription && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            aria-label={t("common.edit")}
          >
            <Pencil className="h-3 w-3" />
            {t("common.edit")}
          </button>
        )}
      </SectionHeader>
      {editing ? (
        <div className="flex flex-col gap-2">
          <Textarea
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={t("task.detail.descriptionPlaceholder")}
            rows={6}
            autoFocus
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
      ) : hasDescription ? (
        // Read-only render: text is selectable, links are clickable, no
        // accidental edit-mode flips. Use the pencil affordance above
        // to edit.
        <div className="min-h-12 rounded-lg border border-border bg-background/70 p-4 text-sm leading-6">
          <MarkdownViewer
            content={task.description ?? ""}
            className="break-words"
            compact
          />
        </div>
      ) : (
        // Empty placeholder — single click is the only meaningful gesture
        // here, so click-to-edit is fine.
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="flex min-h-12 w-full items-center gap-2 rounded-lg border border-dashed border-border bg-background/40 px-4 py-3 text-left text-sm text-muted-foreground hover:bg-accent/30"
        >
          <Plus className="h-3 w-3" />
          {t("task.detail.noDescription")}
        </button>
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
  const { data: sections = [] } = useSections(task.projectId ?? null);

  return (
    <div className="grid grid-cols-1 gap-3">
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
      <DateField
        labelKey="task.detail.dueDate"
        value={task.dueDate ?? null}
        onChange={(d) => patch({ dueDate: d })}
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
      <label className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-muted-foreground">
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
  const [open, setOpen] = useState(false);
  const iso = toDateInput(value);
  const display = value
    ? (value instanceof Date ? value : new Date(value)).toLocaleDateString(
        undefined,
        { year: "numeric", month: "short", day: "numeric" },
      )
    : null;
  return (
    <div>
      <label className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {t(labelKey)}
      </label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="inline-flex h-9 w-full items-center justify-between rounded-md border border-input bg-background/60 px-3 text-sm hover:bg-accent/30"
          >
            <span className={display ? "text-foreground" : "text-muted-foreground"}>
              {display ?? t("task.detail.scheduleFor")}…
            </span>
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 p-3">
          <InlineCalendar
            value={iso || null}
            onChange={(next) => {
              onChange(next ? fromDateInput(next) : null);
              setOpen(false);
            }}
            todayLabel={t("common.today")}
            clearLabel={t("task.detail.waitingClear")}
          />
        </PopoverContent>
      </Popover>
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
          <span className="inline-flex items-center gap-1 normal-case text-xs font-normal text-muted-foreground/80">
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
                      <AvatarFallback className="bg-background text-xs font-semibold uppercase text-muted-foreground">
                        {authorInitials}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <div className="flex min-w-0 items-center gap-1.5 whitespace-nowrap leading-none">
                        <span className="truncate text-xs font-medium text-foreground">
                          {authorName}
                        </span>
                        {c.author?.isBot ? (
                          <span className="rounded-full border border-blue-500/30 bg-blue-500/10 px-1.5 py-0.5 text-xs font-medium uppercase tracking-wide text-blue-300">
                            {t("task.detail.botAuthor")}
                          </span>
                        ) : null}
                        <span className="shrink-0 text-xs text-muted-foreground">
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

export function TaskLiaoranBanner({ task }: { task: Task }) {
  const { t } = useI18n();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);
  const ack = useAckLiaoranReview();
  const { data: run } = useLiaoranRun(task.liaoranLastRunId ?? null);

  const unreviewed = isAwaitingReviewTask(task);

  useEffect(() => {
    if (unreviewed) ack.mutate(task.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!unreviewed || !run?.liaoranSummary) return null;

  const touchedTasks = Array.isArray(run.liaoranSummary.touchedTasks)
    ? run.liaoranSummary.touchedTasks
    : [];
  const fieldCount =
    touchedTasks.find((t) => t.taskId === task.id)?.fields.length ?? 0;
  const timeAgo = task.liaoranLastTouchedAt
    ? relativeTime(new Date(task.liaoranLastTouchedAt))
    : "just now";

  return (
    <div className="mb-3 flex items-center justify-between rounded-md border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-xs">
      <span className="text-emerald-300">
        {interp(t("task.detail.liaoran.banner"), { time: timeAgo, count: fieldCount })}
      </span>
      <button
        type="button"
        className="text-emerald-400 underline-offset-2 hover:underline"
        onClick={() => openAgentTerminal(run.id)}
      >
        {t("task.detail.liaoran.viewRun")}
      </button>
    </div>
  );
}

function DispatchButton({ task }: { task: Task }) {
  const { t } = useI18n();
  const { data: agents = [] } = useAgents();
  const { data: liaoranRuns = [] } = useLiaoranRunsForTask(task.id);
  const run = useRunAgent();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);

  if (!task.assigneeId) return null;
  const agent = agents.find((a) => a.id === task.assigneeId);
  if (!agent || !agent.botConfig) return null;

  const cfg = agent.botConfig;
  const isBound = !!(cfg?.provider && cfg?.model);
  const activeRun = liaoranRuns.find(
    (r) => r.status === "pending" || r.status === "running",
  );
  const blockedReason = !isBound
    ? interp(t("task.detail.liaoran.dispatchUnbound"), { name: agent.name })
    : activeRun
      ? t("task.detail.liaoran.dispatchActive")
      : null;

  function handleClick() {
    run.mutate(
      { agentId: agent!.id, taskId: task.id },
      {
        onSuccess: (res) => {
          if (res?.id) openAgentTerminal(res.id);
        },
      },
    );
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={!!blockedReason || run.isPending}
      title={blockedReason ?? interp(t("task.detail.liaoran.dispatchTo"), { name: agent.name })}
      className="inline-flex h-7 items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 text-xs font-medium text-emerald-300 transition hover:border-emerald-500/50 hover:bg-emerald-500/15 disabled:cursor-not-allowed disabled:opacity-60"
    >
      {run.isPending ? (
        <Loader2 className="h-3 w-3 animate-spin" />
      ) : (
        <Send className="h-3 w-3" />
      )}
      <span>{interp(t("task.detail.liaoran.dispatchTo"), { name: agent.name })}</span>
    </button>
  );
}

function LiaoranSetupWizard({
  open,
  onOpenChange,
  agents,
  liaoran,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agents: AgentSummary[];
  liaoran: AgentSummary | null;
}) {
  const { t } = useI18n();
  const { data: personas = [] } = usePersonas();
  const create = useCreateAgent();
  const update = useUpdateAgent();
  const [editOpen, setEditOpen] = useState(false);
  const [selectedAgentId, setSelectedAgentId] = useState<string>(NONE);
  const [error, setError] = useState<string | null>(null);

  const gtdPreset = personas.find((p) => p.key === "liaoran");
  const selectableAgents = agents.filter((a) => !isLiaoranAgent(a));
  const selectedAgent = selectableAgents.find((a) => a.id === selectedAgentId);

  useEffect(() => {
    if (open) {
      setSelectedAgentId(selectableAgents[0]?.id ?? NONE);
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function handleCreateLiaoran() {
    setError(null);
    create.mutate(
      {
        name: gtdPreset?.persona ?? t("task.detail.askAi.fallbackName"),
        persona: "liaoran",
        systemPrompt: gtdPreset?.systemPrompt ?? "",
        tools: gtdPreset?.tools ?? [],
      },
      {
        onSuccess: () => onOpenChange(false),
        onError: (err) =>
          setError(err instanceof Error ? err.message : String(err)),
      },
    );
  }

  function handleUseExisting() {
    if (!selectedAgent) return;
    const cfg = selectedAgent.botConfig;
    setError(null);
    update.mutate(
      {
        agentId: selectedAgent.id,
        name: selectedAgent.name,
        persona: "liaoran",
        systemPrompt: cfg?.systemPrompt || gtdPreset?.systemPrompt || "",
        tools: cfg?.tools?.length ? cfg.tools : (gtdPreset?.tools ?? []),
        provider: cfg?.provider,
        model: cfg?.model,
      },
      {
        onSuccess: () => onOpenChange(false),
        onError: (err) =>
          setError(err instanceof Error ? err.message : String(err)),
      },
    );
  }

  if (liaoran) {
    return (
      <AgentFormDialog
        mode="edit"
        open={open}
        onOpenChange={onOpenChange}
        agent={liaoran}
      />
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogTitle>{t("task.detail.liaoranSetup.title")}</DialogTitle>
        <div className="flex flex-col gap-4 text-sm">
          <p className="leading-6 text-muted-foreground">
            {t("task.detail.liaoranSetup.description")}
          </p>

          <div className="rounded-lg border border-border bg-muted/10 p-3">
            <h3 className="text-sm font-medium text-foreground">
              {t("task.detail.liaoranSetup.createTitle")}
            </h3>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {t("task.detail.liaoranSetup.createDescription")}
            </p>
            <Button
              type="button"
              size="sm"
              className="mt-3"
              onClick={handleCreateLiaoran}
              disabled={create.isPending}
            >
              {create.isPending ? t("common.saving") : t("task.detail.liaoranSetup.createCta")}
            </Button>
          </div>

          {selectableAgents.length > 0 && (
            <div className="rounded-lg border border-border bg-muted/10 p-3">
              <h3 className="text-sm font-medium text-foreground">
                {t("task.detail.liaoranSetup.selectTitle")}
              </h3>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                {t("task.detail.liaoranSetup.selectDescription")}
              </p>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <Select value={selectedAgentId} onValueChange={setSelectedAgentId}>
                  <SelectTrigger className="h-9 flex-1 text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {selectableAgents.map((agent) => (
                      <SelectItem key={agent.id} value={agent.id}>
                        {agent.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleUseExisting}
                  disabled={!selectedAgent || update.isPending}
                >
                  {update.isPending ? t("common.saving") : t("task.detail.liaoranSetup.selectCta")}
                </Button>
              </div>
            </div>
          )}

          <Button type="button" variant="ghost" size="sm" onClick={() => setEditOpen(true)}>
            {t("task.detail.liaoranSetup.advancedCta")}
          </Button>
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
      </DialogContent>
      <AgentFormDialog
        mode="create"
        open={editOpen}
        onOpenChange={setEditOpen}
        onCreated={() => onOpenChange(false)}
      />
    </Dialog>
  );
}

function TaskAgentRunBadge({ task }: { task: Task }) {
  const { t } = useI18n();
  const { data: agents = [] } = useAgents();
  const { data: liaoranRuns = [] } = useLiaoranRunsForTask(task.id);
  const ask = useAskAI();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);
  const [error, setError] = useState<string | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);

  const liaoran = findLiaoranAgent(agents);
  const cfg = liaoran?.botConfig;
  const isBound = !!(cfg?.provider && cfg?.model);
  const activeRun = liaoranRuns.find(
    (r) => r.status === "pending" || r.status === "running",
  );

  const canAsk = !!liaoran && isBound && !activeRun;
  const blockedReason = !liaoran
    ? t("task.detail.askAi.noLiaoran")
    : !isBound
      ? t("task.detail.askAi.notBound")
      : activeRun
        ? t("task.detail.askAi.alreadyActive")
        : null;
  const title = activeRun
    ? t("terminal.open")
    : (error ?? blockedReason ?? t("task.detail.askAi.title"));

  function handleAsk() {
    if (activeRun) {
      openAgentTerminal(activeRun.id);
      return;
    }
    if (!liaoran || !isBound) {
      setSetupOpen(true);
      return;
    }
    setError(null);
    ask.mutate(task.id, {
      onError: (err) =>
        setError(err instanceof Error ? err.message : String(err)),
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={handleAsk}
        disabled={ask.isPending}
        title={title}
        aria-label={t("task.detail.askAi.title")}
        className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition ${
          error
            ? "border-destructive/40 bg-destructive/10 text-destructive"
            : activeRun
              ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
              : canAsk
                ? "border-primary/30 bg-primary/10 text-primary hover:border-primary/50 hover:bg-primary/15"
                : "border-border/70 bg-muted/20 text-muted-foreground hover:border-primary/40 hover:bg-primary/5"
        } disabled:cursor-not-allowed disabled:opacity-80`}
      >
        <Bot className="h-3.5 w-3.5" />
        {ask.isPending || activeRun ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Play className="h-3 w-3" />
        )}
        <span>{t("task.detail.askAi.cta")}</span>
      </button>
      <LiaoranSetupWizard
        open={setupOpen}
        onOpenChange={setSetupOpen}
        agents={agents}
        liaoran={liaoran ?? null}
      />
    </>
  );
}
