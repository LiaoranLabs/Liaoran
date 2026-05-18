import type { Task, TaskStatus } from "@liaoran/shared";
import { toast } from "sonner";
import {
  Bot,
  CheckCircle2,
  ExternalLink,
  Loader2,
  MessageCircle,
  Pencil,
  Play,
  Plus,
  Send,
  Terminal,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { FileText, RotateCw } from "lucide-react";
import {
  InlineCalendar,
  type RecurrenceRule,
} from "@/components/ui/inline-calendar";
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
  useAgentTasks,
  useAgents,
  useCreateAgent,
  useRunAgent,
  useUpdateAgent,
  type AgentSummary,
  type AgentTaskRow,
} from "@/hooks/use-agents";
import { useClarify, useAckClarifyReview } from "@/hooks/use-clarify";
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
  useClarifyHistoryForTask,
  useTask,
  useUpdateTask,
  useUploadTaskAttachments,
} from "@/hooks/use-tasks";
import { TaskDependencies } from "@/components/task-dependencies";
import { TaskLabelsEditor } from "@/components/task-labels-editor";
import { BlockerBanner, TaskStateRow } from "./task-state-row";
import { useI18n } from "@/lib/i18n";
import { isImeComposing } from "@/lib/keyboard";
import { isAwaitingReviewTask } from "@/lib/task-filter-defs";
import type { TranslationKey } from "@/locales/schema";
import { useUiStore } from "@/stores/ui";
import {
  findLiaoranAgent,
  isLiaoranAgent,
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

function toDateValue(value: Task["dueDate"]): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function hasExplicitTime(d: Date): boolean {
  // End-of-day is the sentinel emitted by InlineCalendar when the
  // "Add time" toggle is off. Anything else is treated as user-set.
  return !(d.getHours() === 23 && d.getMinutes() === 59 && d.getSeconds() === 59);
}

function formatDateValue(d: Date): string {
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
    ...(hasExplicitTime(d) ? { hour: "numeric", minute: "2-digit" } : {}),
  });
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
  const { data: task, isLoading } = useTask(taskId);
  const update = useUpdateTask();

  if (isLoading || !task) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  function patch(body: Partial<Task>) {
    // GTD auto-promotion mirrors the server's updateTask: assigning a
    // project to an inbox task means it's been clarified. We apply the
    // status flip in the same patch so the optimistic UI shows the new
    // status immediately (otherwise we'd render "inbox" until the
    // server's response writes back), and show a toast so the user
    // sees what happened.
    let effective = body;
    let promotedFromInbox = false;
    if (
      body.projectId !== undefined &&
      body.projectId !== null &&
      body.status === undefined &&
      task!.status === "inbox"
    ) {
      effective = { ...body, status: "next" as TaskStatus };
      promotedFromInbox = true;
    }
    // someday ↔ dueDate are mutually exclusive. Apply the same rule
    // the server enforces so the optimistic UI doesn't briefly show
    // both fields set. Recurrence rides along with dueDate (a repeat
    // rule with no anchor is meaningless) so we clear it together.
    if (effective.status === "someday" && effective.dueDate === undefined) {
      effective = { ...effective, dueDate: null };
      if (effective.recurrence === undefined) {
        effective = { ...effective, recurrence: null };
      }
    } else if (
      effective.dueDate !== undefined &&
      effective.dueDate !== null &&
      effective.status === undefined &&
      task!.status === "someday"
    ) {
      effective = { ...effective, status: "next" as TaskStatus };
    }
    update.mutate({ taskId: task!.id, ...effective });
    if (promotedFromInbox) {
      toast.success(t("task.detail.inboxPromoted"));
    }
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
            {task.status === "inbox" && <TaskAgentRunBadge task={task} />}
          </div>
        </div>
      </div>

      <TaskStateRow task={task} patch={patch} onClose={onClose} />
      <BlockerBanner task={task} patch={patch} />

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <main className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <div className="mx-auto flex max-w-5xl flex-col gap-5">
            <AgentActivityBanner task={task} />
            <TaskLiaoranBanner task={task} />
            <TaskDescriptionField
              task={task}
              onSave={(description) => patch({ description })}
            />
            <TaskDependencies task={task} />
            <AgentRunsSection task={task} />
            <TaskAttachmentsSection task={task} onClose={onClose} />
            <TaskCommentsThread task={task} />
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
          if (isImeComposing(e)) return;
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
    <div className="grid grid-cols-2 gap-x-3 gap-y-3">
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
      <div className="col-span-2">
        <DateField
          labelKey="task.detail.dueDate"
          value={task.dueDate ?? null}
          onChange={(d) => patch({ dueDate: d })}
          recurrence={task.recurrence?.rule ?? null}
          onRecurrenceChange={(rule) =>
            patch({
              recurrence:
                rule === null ? null : { rule, strategy: "fluid" },
            })
          }
        />
      </div>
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
  recurrence,
  onRecurrenceChange,
}: {
  labelKey: TranslationKey;
  value: Date | null;
  onChange: (date: Date | null) => void;
  recurrence?: RecurrenceRule | null;
  onRecurrenceChange?: (next: RecurrenceRule | null) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const dateValue = toDateValue(value);
  const display = dateValue ? formatDateValue(dateValue) : null;
  const recurrenceLabel = recurrence
    ? t(`task.detail.recurrence.${recurrence}` as TranslationKey)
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
            className="inline-flex h-9 w-full items-center justify-between gap-2 rounded-md border border-input bg-background/60 px-3 text-sm hover:bg-accent/30"
          >
            <span
              className={`min-w-0 truncate ${display ? "text-foreground" : "text-muted-foreground"}`}
            >
              {display ?? `${t("task.detail.scheduleFor")}…`}
            </span>
            {recurrenceLabel && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded bg-emerald-500/10 px-1.5 py-0.5 text-xs text-emerald-400">
                <RotateCw className="h-3 w-3" />
                {recurrenceLabel}
              </span>
            )}
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 p-3">
          <InlineCalendar
            value={dateValue}
            onChange={(next) => {
              onChange(next);
              // Keep the popover open so the user can toggle time and
              // recurrence after picking a day. Click outside to dismiss.
            }}
            recurrence={recurrence ?? null}
            onRecurrenceChange={onRecurrenceChange}
            todayLabel={t("common.today")}
            clearLabel={t("task.detail.waitingClear")}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}

function TaskCommentsThread({ task }: { task: Task }) {
  const { t } = useI18n();
  const taskId = task.id;
  const { data: comments = [] } = useComments(taskId);
  const { data: agents = [] } = useAgents();
  const { data: agentTasks = [] } = useAgentTasks(taskId);
  const create = useCreateComment();
  const del = useDeleteComment();
  const runAgent = useRunAgent();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);
  const [text, setText] = useState("");

  // Resolve the assigned agent so the "Post + run" affordance only
  // appears when there's actually someone to dispatch. botConfig
  // already carries the AI_PROVIDER fallback for unset provider/model,
  // so this check matches what the server will accept.
  const assignedAgent = task.assigneeId
    ? agents.find((a) => a.id === task.assigneeId)
    : undefined;
  const agentBound = !!(
    assignedAgent?.botConfig?.provider && assignedAgent?.botConfig?.model
  );
  const activeRun = agentTasks.find(
    (r) =>
      r.status === "pending" ||
      r.status === "running" ||
      r.status === "discussion",
  );
  const canTrigger = !!assignedAgent && agentBound && !activeRun;

  function submit() {
    const trimmed = text.trim();
    if (!trimmed || create.isPending || runAgent.isPending) return;
    create.mutate(
      { taskId, text: trimmed },
      {
        onSuccess: (comment) => {
          setText("");
          // Auto-dispatch the assigned agent on every human comment
          // when the task is idle. This is the documented GTD wake-up
          // path: leaving a note on an agent-owned task means "look
          // at this." Agent-authored comments come through
          // task_comment with userId=agentId and bypass this hook
          // entirely, so there's no self-trigger loop.
          if (canTrigger && assignedAgent) {
            runAgent.mutate(
              {
                agentId: assignedAgent.id,
                taskId,
                triggerCommentId: comment.id,
              },
              {
                onSuccess: (res) => {
                  if (res?.id) openAgentTerminal(res.id);
                },
              },
            );
          }
        },
      },
    );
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
                    onClick={() => del.mutate({ commentId: c.id })}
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
            if (isImeComposing(e)) return;
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder={t("task.detail.addComment")}
          rows={2}
          className="text-sm"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          {canTrigger ? (
            <p className="text-[11px] text-muted-foreground">
              {interp(t("task.detail.commentWakesAgent"), {
                name: assignedAgent!.name,
              })}
            </p>
          ) : (
            <span />
          )}
          <Button
            size="sm"
            onClick={submit}
            disabled={!text.trim() || create.isPending || runAgent.isPending}
            className="gap-1.5"
          >
            {runAgent.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : canTrigger ? (
              <Send className="h-3.5 w-3.5" />
            ) : null}
            {canTrigger
              ? interp(t("task.detail.postAndRun"), {
                  name: assignedAgent!.name,
                })
              : t("task.detail.post")}
          </Button>
        </div>
      </div>
    </section>
  );
}

export function TaskLiaoranBanner({ task }: { task: Task }) {
  const { t } = useI18n();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);
  const ack = useAckClarifyReview();
  const { data: run } = useClarify(task.clarifyLastRunId ?? null);

  const unreviewed = isAwaitingReviewTask(task);

  useEffect(() => {
    if (unreviewed) ack.mutate(task.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!unreviewed || !run?.clarifySummary) return null;

  const touchedTasks = Array.isArray(run.clarifySummary.touchedTasks)
    ? run.clarifySummary.touchedTasks
    : [];
  const fieldCount =
    touchedTasks.find((t) => t.taskId === task.id)?.fields.length ?? 0;
  const timeAgo = task.clarifyLastTouchedAt
    ? relativeTime(new Date(task.clarifyLastTouchedAt))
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

function pickActiveRun(rows: AgentTaskRow[]): AgentTaskRow | undefined {
  // "Active" = anything not in a terminal state. Discussion is a chat
  // waiting on user input, which is still "the agent has this task
  // open" from the human's perspective.
  return rows.find(
    (r) =>
      r.status === "pending" ||
      r.status === "running" ||
      r.status === "discussion",
  );
}

// Persistent banner in the task detail body. Surfaces *any* in-flight
// agent_task on this task (execution + clarify + chat), not just the
// Clarify-specific subset the old DispatchButton chip watched.
// Click → opens the live terminal.
function AgentActivityBanner({ task }: { task: Task }) {
  const { t } = useI18n();
  const { data: rows = [] } = useAgentTasks(task.id);
  const { data: agents = [] } = useAgents();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);

  const active = pickActiveRun(rows);
  if (!active) return null;

  const agent = agents.find((a) => a.id === active.agentId);
  const agentName =
    active.agentName ?? agent?.name ?? t("task.detail.askAi.title");
  const startedAt = active.startedAt ?? active.createdAt;
  const startedLabel = startedAt
    ? relativeTime(new Date(startedAt))
    : "just now";

  const tone =
    active.status === "discussion"
      ? "border-sky-500/30 bg-sky-500/10 text-sky-300"
      : "border-amber-500/30 bg-amber-500/10 text-amber-300";
  const Icon =
    active.status === "discussion" ? MessageCircle : Loader2;
  const iconSpin =
    active.status !== "discussion" ? "animate-spin" : "";
  const headlineKey: TranslationKey =
    active.status === "discussion"
      ? "task.detail.agentActivity.discussion"
      : active.status === "running"
        ? "task.detail.agentActivity.running"
        : "task.detail.agentActivity.pending";

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 rounded-md border px-3 py-2 text-xs ${tone}`}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <Icon className={`h-3.5 w-3.5 shrink-0 ${iconSpin}`} />
        <span className="truncate font-medium">
          {interp(t(headlineKey), { agent: agentName })}
        </span>
        <span className="shrink-0 text-muted-foreground">
          ·{" "}
          {interp(t("task.detail.agentActivity.elapsed"), {
            time: startedLabel,
          })}
        </span>
      </div>
      <button
        type="button"
        onClick={() => openAgentTerminal(active.id)}
        className="inline-flex shrink-0 items-center gap-1 rounded-full border border-current/30 px-2 py-0.5 text-[11px] hover:bg-current/10"
      >
        <Terminal className="h-3 w-3" />
        {t("task.detail.agentActivity.openTerminal")}
      </button>
    </div>
  );
}

function AgentRunStatusIcon({ status }: { status: AgentTaskRow["status"] }) {
  if (status === "running")
    return <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />;
  if (status === "pending")
    return <Loader2 className="h-3.5 w-3.5 text-muted-foreground" />;
  if (status === "discussion")
    return <MessageCircle className="h-3.5 w-3.5 text-sky-400" />;
  if (status === "completed")
    return <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />;
  return <XCircle className="h-3.5 w-3.5 text-destructive" />;
}

// Sidebar section listing every agent_task that has run against this
// task. Click a row to jump into the live terminal (works for past
// runs too — the DO sqlite retains the transcript until GC).
function AgentRunsSection({ task }: { task: Task }) {
  const { t } = useI18n();
  const { data: rows = [] } = useAgentTasks(task.id);
  const { data: agents = [] } = useAgents();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);

  if (rows.length === 0) return null;

  // Newest first — `createdAt` is the most reliable monotonic field
  // (started_at is null until the DO actually picks the row up).
  const sorted = [...rows].sort((a, b) => {
    if (a.createdAt < b.createdAt) return 1;
    if (a.createdAt > b.createdAt) return -1;
    return 0;
  });

  return (
    <SidebarSection title={t("task.detail.agentRuns.title")}>
      <ul className="flex flex-col gap-1">
        {sorted.map((row) => {
          const agent = agents.find((a) => a.id === row.agentId);
          const name = row.agentName ?? agent?.name ?? row.kind;
          const when = row.startedAt ?? row.createdAt;
          return (
            <li key={row.id}>
              <button
                type="button"
                onClick={() => openAgentTerminal(row.id)}
                className="flex w-full items-center gap-2 rounded-md border border-transparent px-2 py-1.5 text-left text-xs transition hover:border-border hover:bg-accent/40"
              >
                <AgentRunStatusIcon status={row.status} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-foreground">
                    {name}
                  </span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {row.kind} · {relativeTime(new Date(when))}
                  </span>
                </span>
                <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground" />
              </button>
            </li>
          );
        })}
      </ul>
    </SidebarSection>
  );
}

function basename(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx >= 0 ? path.slice(idx + 1) : path;
}

// Tolerant attachments accessor. The server now parses the JSON-string
// column into a real array via `toWireTask`, but defensive parse here
// covers the older wire shape (string blob) so a stale tab / mid-deploy
// race doesn't drop the section silently. Returns [] for any
// unrecognized shape.
function readAttachments(raw: Task["attachments"] | unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string" && raw.length > 0) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

interface AttachmentRow {
  id?: string;
  title?: string;
  uri?: string;
  path?: string;
  source?: "agent_write" | "manual_upload";
  agentName?: string;
  createdAt?: string;
}

function TaskAttachmentsSection({
  task,
  onClose,
}: {
  task: Task;
  onClose: () => void;
}) {
  const { t } = useI18n();
  // Hooks must run unconditionally — the empty-state early return
  // happens AFTER all hooks are read so React's hook order stays
  // stable across renders.
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const upload = useUploadTaskAttachments();
  const items = readAttachments(task.attachments) as AttachmentRow[];
  const hasProject = !!task.projectId;
  // Nothing to render at all: no existing files, and no project to
  // upload into. Don't expose an upload UI that can't go anywhere.
  if (items.length === 0 && !hasProject) return null;

  function startUpload(files: FileList | File[]) {
    const arr = Array.from(files);
    if (arr.length === 0) return;
    upload.mutate(
      { taskId: task.id, files: arr },
      {
        onError: (e) =>
          toast.error(
            interp(t("task.detail.attachments.uploadError"), {
              error: e instanceof Error ? e.message : String(e),
            }),
          ),
      },
    );
  }

  // Newest first, but only if both sides actually have a timestamp —
  // older attachments (pre-provenance) lack `createdAt` and should
  // preserve insertion order.
  const sorted = [...items].sort((a, b) => {
    const ta = a.createdAt ?? "";
    const tb = b.createdAt ?? "";
    if (ta < tb) return 1;
    if (ta > tb) return -1;
    return 0;
  });

  // Drag handlers wired only when a project is bound. preventDefault
  // on dragOver is what enables a drop. dragLeave needs the
  // relatedTarget check or it flickers off whenever the pointer
  // crosses a child element (lucide icons, spans).
  const dragProps = hasProject
    ? {
        onDragOver: (e: React.DragEvent<HTMLElement>) => {
          if (!Array.from(e.dataTransfer.types).includes("Files")) return;
          e.preventDefault();
          if (!isDragOver) setIsDragOver(true);
        },
        onDragLeave: (e: React.DragEvent<HTMLElement>) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setIsDragOver(false);
          }
        },
        onDrop: (e: React.DragEvent<HTMLElement>) => {
          e.preventDefault();
          setIsDragOver(false);
          if (e.dataTransfer.files.length > 0) startUpload(e.dataTransfer.files);
        },
      }
    : {};

  return (
    <section
      {...dragProps}
      className={`rounded-xl border p-4 transition ${
        isDragOver
          ? "border-primary/60 bg-primary/5"
          : "border-border bg-card/30"
      }`}
    >
      <SectionHeader title={t("task.detail.attachments.title")}>
        {hasProject ? (
          <>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                if (e.target.files) startUpload(e.target.files);
                // Reset so picking the same file twice still fires.
                e.target.value = "";
              }}
            />
            <button
              type="button"
              disabled={upload.isPending}
              onClick={() => fileInputRef.current?.click()}
              title={t("task.detail.attachments.upload")}
              className="inline-flex h-6 items-center gap-1 rounded-md border border-border px-2 text-[11px] text-muted-foreground transition hover:bg-accent/40 disabled:opacity-50"
            >
              {upload.isPending ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Upload className="h-3 w-3" />
              )}
              <span>
                {upload.isPending
                  ? t("task.detail.attachments.uploading")
                  : t("task.detail.attachments.upload")}
              </span>
            </button>
          </>
        ) : (
          <span className="text-[11px] text-muted-foreground">
            {t("task.detail.attachments.needsProject")}
          </span>
        )}
      </SectionHeader>

      {isDragOver && (
        <div className="mb-2 rounded-md border border-dashed border-primary/50 bg-primary/5 px-3 py-2 text-center text-xs text-primary">
          {t("task.detail.attachments.dropHere")}
        </div>
      )}

      {sorted.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {t("task.detail.attachments.dropHere")}
        </p>
      ) : (
        <ul className="flex flex-col gap-1">
          {sorted.map((att) => {
            if (!att.uri) return null;
            const fallbackTitle =
              att.path ? basename(att.path) : att.title || att.uri;
            const displayTitle = att.title || fallbackTitle;
            const byline =
              att.source === "manual_upload"
                ? t("task.detail.attachments.byUser")
                : att.agentName
                  ? interp(t("task.detail.attachments.by"), {
                      name: att.agentName,
                    })
                  : t("task.detail.attachments.byUnknown");
            return (
              <li key={att.id ?? att.uri}>
                <Link
                  to={att.uri}
                  title={t("task.detail.attachments.open")}
                  // Close the task dialog before navigating so the
                  // project file viewer (which takes over the page on
                  // ?file=…) isn't hidden behind the modal.
                  onClick={() => onClose()}
                  className="flex w-full items-center gap-2 rounded-md border border-transparent px-2 py-1.5 text-left text-xs transition hover:border-border hover:bg-accent/40"
                >
                  <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-foreground">
                      {displayTitle}
                    </span>
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {byline}
                      {att.createdAt
                        ? ` · ${relativeTime(new Date(att.createdAt))}`
                        : ""}
                    </span>
                  </span>
                  <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function DispatchButton({ task }: { task: Task }) {
  const { t } = useI18n();
  const { data: agents = [] } = useAgents();
  // Watch ALL agent_tasks for this task — not just the Clarify-kind
  // subset. The old code read `useClarifyHistoryForTask` here, which
  // missed execution runs created by Send-to-{agent}, so the button
  // never flipped to "view run" once an execution dispatch was live.
  const { data: agentTasks = [] } = useAgentTasks(task.id);
  const run = useRunAgent();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);

  if (!task.assigneeId) return null;
  const agent = agents.find((a) => a.id === task.assigneeId);
  if (!agent || !agent.botConfig) return null;

  const cfg = agent.botConfig;
  const isBound = !!(cfg?.provider && cfg?.model);
  const activeRun = pickActiveRun(agentTasks);

  // While a run is in flight, swap the dispatch CTA for a shortcut into
  // the live agent terminal — a disabled "Send to Liaoran" is a dead end
  // (the run is already going), so click takes the user to the log.
  if (activeRun) {
    return (
      <button
        type="button"
        onClick={() => openAgentTerminal(activeRun.id)}
        title={t("task.detail.liaoran.viewRun")}
        className="inline-flex h-7 items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 text-xs font-medium text-emerald-300 transition hover:border-emerald-500/50 hover:bg-emerald-500/15"
      >
        <Loader2 className="h-3 w-3 animate-spin" />
        <span>{t("task.detail.liaoran.viewRun")}</span>
      </button>
    );
  }

  const blockedReason = !isBound
    ? interp(t("task.detail.liaoran.dispatchUnbound"), { name: agent.name })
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
  const { data: clarifyHistory = [] } = useClarifyHistoryForTask(task.id);
  const ask = useAskAI();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);
  const [error, setError] = useState<string | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);

  const liaoran = findLiaoranAgent(agents);
  const cfg = liaoran?.botConfig;
  const isBound = !!(cfg?.provider && cfg?.model);
  const activeRun = clarifyHistory.find(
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
