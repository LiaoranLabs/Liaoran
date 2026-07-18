import {
  agentRunAwaitsComment,
  isActiveAgentTaskStatus,
  formatLocalDateTime,
  type Task,
  type TaskStatus,
} from "@liaoran/shared";
import {
  getAgentDisplayName,
  getAgentRunDisplayName,
  localizeDefaultAgentName,
} from "@liaoran/shared/agent/display-name";
import { looksLikeMarkdown } from "@liaoran/shared/agent/markdown";
import { findMentionedAgent } from "@liaoran/shared/util/agent-mentions";
import { toggleMarkdownTaskCheckboxAtLine } from "@liaoran/shared/util/markdown-checkboxes";
import { toast } from "sonner";
import {
  Battery,
  BatteryMedium,
  CheckCircle2,
  ChevronDown,
  ChevronsUp,
  ChevronUp,
  ExternalLink,
  FileImage,
  FileText,
  Loader2,
  MessageCircle,
  ShieldAlert,
  Minus,
  Pencil,
  Plus,
  Send,
  Terminal,
  Upload,
  X,
  XCircle,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { Input } from "@/components/ui/input";
import { InlineMarkdown } from "@/components/ui/inline-markdown";
import { LogoMark } from "@/components/logo-mark";
import { MarkdownViewer } from "@/components/ui/markdown-viewer";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import {
  ComposerSuggestionsPopup,
  useComposerSuggestions,
} from "@/components/composer-suggestions";
import { useWorkspaceSkills } from "@/hooks/use-workspace-skills";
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
import { useBillingUsage } from "@/hooks/use-billing-usage";
import { useAutoAckTaskOnMount, useAgentRun } from "@/hooks/use-agent-review";
import {
  useComments,
  useCreateComment,
  useDeleteComment,
} from "@/hooks/use-comments";
import { AgentFormDialog } from "@/components/settings/agent-form-dialog";
import { usePersonas } from "@/hooks/use-personas";
import { useCreateProject, useProjects } from "@/hooks/use-projects";
import { useCreateSection, useSections } from "@/hooks/use-sections";
import {
  useAskAI,
  useDeleteTaskAttachment,
  useTask,
  useUpdateTask,
  useUploadTaskAttachments,
} from "@/hooks/use-tasks";
import { TaskDependencies } from "@/components/task-dependencies";
import { TaskLabelsEditor } from "@/components/task-labels-editor";
import { CreatableMetaSelect } from "@/components/task/creatable-meta-select";
import {
  DateField,
  MetaSelect,
} from "@/components/task/meta-field";
import { NONE } from "@/components/task/meta-field.helpers";
import { BlockerBanner, TaskStateRow } from "./task-state-row";
import { useI18n } from "@/lib/i18n";
import {
  formatApiError,
  formatQuotaError,
  getApiQuotaError,
  showQuotaAwareErrorToast,
} from "@/lib/billing-errors";
import { UpgradeDialog } from "@/components/billing/upgrade-dialog";
import { isImeComposing } from "@/lib/keyboard";
import { isAwaitingReviewTask } from "@/lib/task-filter-defs";
import type { TranslationKey } from "@/locales/schema";
import { useUiStore } from "@/stores/ui";
import { collectClipboardFiles } from "@/lib/clipboard-files";
import { cn } from "@/lib/utils";
import {
  attachmentImageBytesUrl,
  resolveAttachmentImagePreviewPath,
} from "@liaoran/shared/files/task-attachment-preview";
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

function formatCommentTimestamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return formatLocalDateTime(date);
}

const STATUS_HEADER_TONE: Record<TaskStatus, string> = {
  inbox:
    "border-status-inbox-border bg-gradient-to-r from-status-inbox-header-from via-status-inbox-header-via to-background",
  next:
    "border-status-next-border bg-gradient-to-r from-status-next-header-from via-status-next-header-via to-background",
  in_progress:
    "border-status-in-progress-border bg-gradient-to-r from-status-in-progress-header-from via-status-in-progress-header-via to-background",
  waiting:
    "border-status-waiting-border bg-gradient-to-r from-status-waiting-header-from via-status-waiting-header-via to-background",
  blocked:
    "border-status-blocked-border bg-gradient-to-r from-status-blocked-header-from via-status-blocked-header-via to-background",
  someday:
    "border-status-someday-border bg-gradient-to-r from-status-someday-header-from via-status-someday-header-via to-background",
  reference:
    "border-status-inbox-border bg-gradient-to-r from-status-inbox-header-from via-status-inbox-header-via to-background",
  done:
    "border-status-done-border bg-gradient-to-r from-status-done-header-from via-status-done-header-via to-background",
  archived:
    "border-status-archived-border bg-gradient-to-r from-status-archived-header-from via-status-archived-header-via to-background",
};

const PRIORITY_OPTIONS = ["low", "medium", "high", "urgent"] as const;
const ENERGY_OPTIONS = ["low", "medium", "high"] as const;

// Theme tokens — match the priority/energy palette used by chips
// elsewhere while staying theme-adjustable.
const PRIORITY_ICON: Record<
  (typeof PRIORITY_OPTIONS)[number],
  { icon: LucideIcon; color: string }
> = {
  urgent: { icon: ChevronsUp,  color: "var(--priority-urgent)" },
  high:   { icon: ChevronUp,   color: "var(--priority-high)" },
  medium: { icon: Minus,       color: "var(--priority-medium)" },
  low:    { icon: ChevronDown, color: "var(--priority-low)" },
};

const ENERGY_ICON: Record<
  (typeof ENERGY_OPTIONS)[number],
  { icon: LucideIcon; color: string }
> = {
  high:   { icon: Zap,           color: "var(--energy-high)" },
  medium: { icon: BatteryMedium, color: "var(--energy-medium)" },
  low:    { icon: Battery,       color: "var(--energy-low)" },
};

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
  // Latch the task being closed so its body stays mounted through the
  // close animation instead of vanishing the instant the store clears.
  const [retainedTaskDetailId, setRetainedTaskDetailId] = useState<
    string | null
  >(null);
  const renderedTaskDetailId = taskDetailId ?? retainedTaskDetailId;

  // Only needed in the async onOpenChangeComplete below, which fires after
  // the animation and must see the *latest* id (the user may have reopened
  // a different task meanwhile) rather than a stale closure value.
  const taskDetailIdRef = useRef(taskDetailId);
  useEffect(() => {
    taskDetailIdRef.current = taskDetailId;
  }, [taskDetailId]);

  function closeWithRetainedBody() {
    if (taskDetailId) setRetainedTaskDetailId(taskDetailId);
    closeTaskDetail();
  }

  return (
    <Dialog
      open={!!taskDetailId}
      onOpenChange={(open) => !open && closeWithRetainedBody()}
      onOpenChangeComplete={(open) => {
        if (!open && !taskDetailIdRef.current) setRetainedTaskDetailId(null);
      }}
    >
      <DialogContent
        className="flex h-[88vh] max-h-[88vh] w-full flex-col gap-0 overflow-hidden bg-card p-0 sm:max-w-6xl xl:max-w-7xl"
        aria-describedby={undefined}
      >
        {renderedTaskDetailId && (
          <TaskDetailBody
            taskId={renderedTaskDetailId}
            onClose={closeWithRetainedBody}
          />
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
  const uploadAttachments = useUploadTaskAttachments();
  const ackTaskId = task && isAwaitingReviewTask(task) ? task.id : null;
  useAutoAckTaskOnMount(ackTaskId);

  if (isLoading || !task) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  function patch(body: Partial<Task>) {
    // Someday's recurrence/reviewAt clearing is enforced canonically by
    // buildTaskUpdatePatch (via this mutation's optimistic write), so we
    // don't re-apply it here.
    update.mutate({ taskId: task.id, ...body });
  }

  function startAttachmentUpload(files: FileList | File[]) {
    const arr = Array.from(files);
    if (arr.length === 0) return;
    uploadAttachments.mutate(
      { taskId: task.id, files: arr },
      {
        onError: (e) =>
          showQuotaAwareErrorToast(
            t,
            e,
            interp(t("task.detail.attachments.uploadError"), {
              error: formatApiError(e, String(e)),
            }),
          ),
      },
    );
  }

  function handleAttachmentPaste(e: React.ClipboardEvent<HTMLElement>) {
    const files = collectClipboardFiles(e.clipboardData, e.target);
    if (files.length === 0) return;
    e.preventDefault();
    startAttachmentUpload(files);
  }

  return (
    <div
      onPasteCapture={handleAttachmentPaste}
      className="flex h-full min-h-0 flex-col"
    >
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
            <AgentActivityBanner task={task} />
            <TaskLiaoranBanner task={task} />
            <TaskDescriptionField
              task={task}
              onSave={(description) => patch({ description })}
            />
            <TaskDependencies task={task} />
            <AgentRunsSection task={task} />
            <TaskAttachmentsSection
              task={task}
              onClose={onClose}
              onUploadFiles={startAttachmentUpload}
              uploadPending={uploadAttachments.isPending}
            />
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

  const description = task.description ?? "";
  const hasDescription = !!description.trim();
  const descriptionLooksLikeMarkdown = looksLikeMarkdown(description);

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
          {descriptionLooksLikeMarkdown ? (
            <MarkdownViewer
              content={description}
              className="break-words"
              compact
              onToggleCheckbox={(sourceLine) => {
                const next = toggleMarkdownTaskCheckboxAtLine(
                  description,
                  sourceLine,
                );
                if (next !== null) onSave(next);
              }}
            />
          ) : (
            <p className="whitespace-pre-wrap break-words text-sm leading-6 text-foreground">
              {description}
            </p>
          )}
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
  const createProject = useCreateProject();
  const createSection = useCreateSection();

  async function createProjectFromQuery(name: string) {
    const project = await createProject.mutateAsync({ name });
    patch({ projectId: project.id, sectionId: null });
    return null;
  }

  async function createSectionFromQuery(title: string) {
    if (!task.projectId) return null;
    const orderNum =
      sections.reduce((max, section) => Math.max(max, section.orderNum ?? 0), 0) +
      65536;
    const section = await createSection.mutateAsync({
      projectId: task.projectId,
      title,
      orderNum,
    });
    patch({ sectionId: section.id });
    return null;
  }

  const isSomeday = task.status === "someday";
  const dateFieldValue = task.dueDate ?? null;

  function patchDateField(date: Date | null) {
    patch({
      dueDate: date,
      ...(isSomeday ? { recurrence: null, reviewAt: null } : {}),
    });
  }

  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-3">
      <CreatableMetaSelect
        labelKey="task.detail.project"
        value={task.projectId ?? null}
        onChange={(v) => patch({ projectId: v, sectionId: null })}
        options={projects.map((p) => ({ value: p.id, label: p.name }))}
        onCreate={createProjectFromQuery}
        searchPlaceholderKey="task.detail.projectPickerPlaceholder"
        createLabelKey="task.detail.createProjectFromQuery"
        createErrorKey="task.detail.createProjectFailed"
        emptyKey="task.detail.noProjectMatches"
        nullable
      />
      <CreatableMetaSelect
        labelKey="task.detail.section"
        value={task.sectionId ?? null}
        onChange={(v) => patch({ sectionId: v })}
        options={sections.map((s) => ({ value: s.id, label: s.title }))}
        onCreate={createSectionFromQuery}
        searchPlaceholderKey="task.detail.sectionPickerPlaceholder"
        createLabelKey="task.detail.createSectionFromQuery"
        createErrorKey="task.detail.createSectionFailed"
        emptyKey="task.detail.noSectionMatches"
        nullable
        disabled={!task.projectId}
      />
      <div className="col-span-2">
        <DateField
          labelKey={isSomeday ? "task.detail.reviewLater" : "task.detail.dueDate"}
          value={dateFieldValue}
          onChange={patchDateField}
          recurrence={isSomeday ? null : (task.recurrence ?? null)}
          onRecurrenceChange={
            isSomeday ? undefined : (next) => patch({ recurrence: next })
          }
        />
      </div>
      <MetaSelect
        labelKey="task.detail.priority"
        value={task.priority ?? null}
        onChange={(v) =>
          patch({ priority: v === null ? null : (v as Task["priority"]) })
        }
        options={PRIORITY_OPTIONS.map((p) => ({
          value: p,
          labelKey: `task.priority.${p}` as TranslationKey,
          icon: PRIORITY_ICON[p].icon,
          iconColor: PRIORITY_ICON[p].color,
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
          icon: ENERGY_ICON[e].icon,
          iconColor: ENERGY_ICON[e].color,
        }))}
        nullable
      />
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
  const ask = useAskAI();
  const runAgent = useRunAgent();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);
  const [text, setText] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const { data: skills = [] } = useWorkspaceSkills();
  const runnableAgents = useMemo(
    () => agents.filter((agent) => !!agent.botConfig),
    [agents],
  );
  const suggestionSources = useMemo(
    () => ({
      mention: runnableAgents.map((agent) => ({
        id: agent.id,
        name: agent.name,
      })),
      skill: skills.map((skill) => ({
        id: skill.id,
        name: skill.name,
        description: skill.description,
      })),
    }),
    [runnableAgents, skills],
  );
  const suggestions = useComposerSuggestions({
    setText,
    textareaRef,
    sources: suggestionSources,
  });

  // Resolve the assigned agent so the "Post + run" affordance only
  // appears when there's actually someone to dispatch. botConfig
  // already carries the AI_PROVIDER fallback for unset provider/model,
  // so this check matches what the server will accept.
  const assignedAgent = task.assigneeId
    ? agents.find((a) => a.id === task.assigneeId)
    : undefined;
  const liaoran = findLiaoranAgent(agents);
  const commentAgent = assignedAgent ?? liaoran;
  const commentAgentIsLiaoran = commentAgent
    ? isLiaoranAgent(commentAgent)
    : false;
  const commentAgentBound = !!(
    commentAgent?.botConfig?.provider && commentAgent?.botConfig?.model
  );
  const activeRun = agentTasks.find((r) => isActiveAgentTaskStatus(r.status));
  // A run parked in "discussion" is WAITING for exactly this comment —
  // the reply is its wake-up (the queue reuses the row and the run
  // resumes in place). pending/running turns must not be
  // double-dispatched.
  const parkedRun = !!activeRun && agentRunAwaitsComment(activeRun);
  const canTrigger =
    !!commentAgent && commentAgentBound && (!activeRun || parkedRun);
  const agentActionPending = ask.isPending || runAgent.isPending;
  const commentAgentDisplayName = commentAgent
    ? getAgentDisplayName(commentAgent, t("brand.agentName"))
    : "";

  function submit() {
    const trimmed = text.trim();
    if (!trimmed || create.isPending || agentActionPending) return;
    // A comment mentioning ANOTHER agent hands the task over
    // server-side (the DO mention scan reassigns + dispatches);
    // dispatching the current assignee here would occupy the task's
    // single active-run slot and make that hand-over bounce.
    const mentioned = findMentionedAgent(trimmed, runnableAgents);
    const mentionHandsOver = !!mentioned && mentioned.id !== commentAgent?.id;
    create.mutate(
      { taskId, text: trimmed },
      {
        onSuccess: (comment) => {
          setText("");
          if (mentionHandsOver) return;
          // Auto-dispatch the assigned agent on every human comment
          // when the task is idle. This is the documented GTD wake-up
          // path: leaving a note on an agent-owned task means "look
          // at this." Agent-authored comments come through
          // task_comment with userId=agentId and bypass this hook
          // entirely, so there's no self-trigger loop.
          if (canTrigger && commentAgent) {
            if (commentAgentIsLiaoran) {
              ask.mutate(
                { taskId, triggerCommentId: comment.id },
                {
                  onSuccess: (res) => {
                    if (res?.agentTaskId) openAgentTerminal(res.agentTaskId);
                  },
                  onError: (err) =>
                    showQuotaAwareErrorToast(
                      t,
                      err,
                      t("task.detail.askAi.failed"),
                    ),
                },
              );
              return;
            }
            runAgent.mutate(
              {
                agentId: commentAgent.id,
                taskId,
                triggerCommentId: comment.id,
              },
              {
                onSuccess: (res) => {
                  if (res?.id) openAgentTerminal(res.id);
                },
                onError: (err) =>
                  showQuotaAwareErrorToast(t, err, t("terminal.failed")),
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
            const rawAuthorName = c.author?.name?.trim();
            const authorName =
              c.author?.isBot && rawAuthorName
                ? localizeDefaultAgentName(rawAuthorName, t("brand.agentName"))
                : rawAuthorName || t("task.detail.unknownAuthor");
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
                          <span className="rounded-full border border-info-border bg-info px-1.5 py-0.5 text-xs font-medium uppercase tracking-wide text-info-foreground">
                            {t("task.detail.botAuthor")}
                          </span>
                        ) : null}
                        <span className="shrink-0 text-xs text-muted-foreground">
                          · {formatCommentTimestamp(c.createdAt)}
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
                {looksLikeMarkdown(c.text) ? (
                  <MarkdownViewer
                    content={c.text}
                    compact
                    className="break-words"
                  />
                ) : (
                  <p className="whitespace-pre-wrap break-words text-sm leading-6 text-foreground">
                    {c.text}
                  </p>
                )}
              </div>
            );
          })
        )}
        <div className="relative">
          <ComposerSuggestionsPopup suggestions={suggestions} />
          <Textarea
            ref={textareaRef}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              suggestions.refresh();
            }}
            onSelect={suggestions.refresh}
            onBlur={suggestions.close}
            onKeyDown={(e) => {
              if (isImeComposing(e)) return;
              if (suggestions.onKeyDown(e)) return;
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={t("task.detail.addComment")}
            rows={2}
            className="text-sm"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {canTrigger ? (
            <p className="text-[11px] text-muted-foreground">
              {interp(t("task.detail.commentWakesAgent"), {
                name: commentAgentDisplayName,
              })}
            </p>
          ) : (
            <span />
          )}
          <Button
            size="sm"
            onClick={submit}
            disabled={!text.trim() || create.isPending || agentActionPending}
            className="gap-1.5"
          >
            {agentActionPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : canTrigger ? (
              <Send className="h-3.5 w-3.5" />
            ) : null}
            {canTrigger
              ? interp(t("task.detail.postAndRun"), {
                  name: commentAgentDisplayName,
                })
              : t("task.detail.post")}
          </Button>
        </div>
      </div>
    </section>
  );
}

function TaskLiaoranBanner({ task }: { task: Task }) {
  const { t } = useI18n();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);
  const unreviewed = isAwaitingReviewTask(task);
  const { data: run } = useAgentRun(
    unreviewed ? task.agentLastRunId ?? null : null,
  );

  if (!unreviewed || !run?.runSummary) return null;

  const touchedTasks = Array.isArray(run.runSummary.touchedTasks)
    ? run.runSummary.touchedTasks
    : [];
  const fieldCount =
    touchedTasks.find((t) => t.taskId === task.id)?.fields.length ?? 0;
  const timeAgo = task.agentLastTouchedAt
    ? relativeTime(new Date(task.agentLastTouchedAt))
    : "just now";

  return (
    <div className="mb-3 flex items-center justify-between rounded-md border border-success-border bg-success-subtle px-3 py-2 text-xs">
      <span className="text-success-foreground">
        {interp(t("task.detail.liaoran.banner"), { time: timeAgo, count: fieldCount })}
      </span>
      <button
        type="button"
        className="text-success-foreground underline-offset-2 hover:underline"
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
  const agentName = getAgentRunDisplayName(
    active,
    agent,
    t("brand.agentName"),
    t("task.detail.askAi.title"),
  );
  const startedAt = active.startedAt ?? active.createdAt;
  const startedLabel = startedAt
    ? relativeTime(new Date(startedAt))
    : "just now";

  const tone =
    active.status === "discussion"
      ? "border-status-scheduled-border bg-status-scheduled text-status-scheduled-foreground"
      : "border-status-in-progress-border bg-status-in-progress text-status-in-progress-foreground";
  const needsUser =
    active.status === "discussion" || active.status === "awaiting_approval";
  const Icon =
    active.status === "discussion"
      ? MessageCircle
      : active.status === "awaiting_approval"
        ? ShieldAlert
        : Loader2;
  const iconSpin = needsUser ? "" : "animate-spin";
  const headlineKey: TranslationKey =
    active.status === "discussion"
      ? "task.detail.agentActivity.discussion"
      : active.status === "awaiting_approval"
        ? "task.detail.agentActivity.awaiting_approval"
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
    return <Loader2 className="h-3.5 w-3.5 animate-spin text-priority-high" />;
  if (status === "pending")
    return <Loader2 className="h-3.5 w-3.5 text-muted-foreground" />;
  if (status === "discussion")
    return <MessageCircle className="h-3.5 w-3.5 text-discussion-foreground" />;
  if (status === "completed")
    return <CheckCircle2 className="h-3.5 w-3.5 text-success-solid" />;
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
    <section className="rounded-xl border border-border bg-card/30 p-4">
      <SectionHeader title={t("task.detail.agentRuns.title")} />
      <ul className="flex flex-col gap-1">
        {sorted.map((row) => {
          const agent = agents.find((a) => a.id === row.agentId);
          const name = getAgentRunDisplayName(
            row,
            agent,
            t("brand.agentName"),
            row.kind,
          );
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
    </section>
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
  mimeType?: string;
  source?: "agent_write" | "manual_upload";
  agentName?: string;
  createdAt?: string;
  updatedAt?: string;
}

function AttachmentImageThumbnail({ src }: { src: string }) {
  const [loaded, setLoaded] = useState(false);

  return (
    <span
      aria-hidden="true"
      className="relative flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted/30"
    >
      <FileImage className="size-4 text-muted-foreground" />
      <img
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        onLoad={() => setLoaded(true)}
        onError={() => setLoaded(false)}
        className={cn(
          "absolute inset-0 size-full object-cover transition-opacity duration-150 motion-reduce:transition-none",
          loaded ? "opacity-100" : "opacity-0",
        )}
      />
    </span>
  );
}

function TaskAttachmentsSection({
  task,
  onClose,
  onUploadFiles,
  uploadPending,
}: {
  task: Task;
  onClose: () => void;
  onUploadFiles: (files: FileList | File[]) => void;
  uploadPending: boolean;
}) {
  const { t } = useI18n();
  // Hooks must run unconditionally — the empty-state early return
  // happens AFTER all hooks are read so React's hook order stays
  // stable across renders.
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const deleteAttachment = useDeleteTaskAttachment();
  const items = readAttachments(task.attachments) as AttachmentRow[];

  function removeAttachment(att: AttachmentRow) {
    if (!att.id) return;
    deleteAttachment.mutate(
      { taskId: task.id, attachmentId: att.id },
      {
        onError: (e) =>
          toast.error(
            interp(t("task.detail.attachments.deleteError"), {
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

  // preventDefault on dragOver is what enables a drop. dragLeave needs
  // the relatedTarget check or it flickers off whenever the pointer
  // crosses a child element (lucide icons, spans).
  const dragProps = {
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
      if (e.dataTransfer.files.length > 0) onUploadFiles(e.dataTransfer.files);
    },
  };

  return (
    <section
      {...dragProps}
      className={cn(
        "rounded-xl border p-4",
        isDragOver
          ? "border-primary/60 bg-primary/5"
          : "border-border bg-card/30",
      )}
    >
      <SectionHeader title={t("task.detail.attachments.title")}>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          aria-label={t("task.detail.attachments.upload")}
          onChange={(e) => {
            if (e.target.files) onUploadFiles(e.target.files);
            // Reset so picking the same file twice still fires.
            e.target.value = "";
          }}
        />
        <button
          type="button"
          disabled={uploadPending}
          onClick={() => fileInputRef.current?.click()}
          title={t("task.detail.attachments.upload")}
          className="inline-flex h-6 items-center gap-1 rounded-md border border-border px-2 text-[11px] text-muted-foreground hover:bg-accent/40 disabled:opacity-50"
        >
          {uploadPending ? (
            <Loader2 className="size-3 animate-spin" />
          ) : (
            <Upload className="size-3" />
          )}
          <span>
            {uploadPending
              ? t("task.detail.attachments.uploading")
              : t("task.detail.attachments.upload")}
          </span>
        </button>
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
            const imagePath = resolveAttachmentImagePreviewPath(att, "web");
            const imageSrc = imagePath
              ? attachmentImageBytesUrl(imagePath, {
                  version: att.updatedAt ?? att.createdAt,
                })
              : null;
            const byline =
              att.source === "manual_upload"
                ? t("task.detail.attachments.byUser")
                : att.agentName
                  ? interp(t("task.detail.attachments.by"), {
                      name: localizeDefaultAgentName(
                        att.agentName,
                        t("brand.agentName"),
                      ),
                    })
                  : t("task.detail.attachments.byUnknown");
            const removing =
              deleteAttachment.isPending &&
              deleteAttachment.variables?.attachmentId === att.id;
            return (
              <li
                key={att.id ?? att.uri}
                className="flex items-center gap-1 rounded-md border border-transparent hover:border-border hover:bg-accent/40"
              >
                <Link
                  to={att.uri}
                  title={t("task.detail.attachments.open")}
                  // Close the task dialog before navigating so the
                  // workspace file viewer isn't hidden behind the modal.
                  onClick={() => onClose()}
                  className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-xs"
                >
                  {imageSrc ? (
                    <AttachmentImageThumbnail key={imageSrc} src={imageSrc} />
                  ) : (
                    <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                  )}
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
                {att.id && (
                  <button
                    type="button"
                    disabled={deleteAttachment.isPending}
                    onClick={() => removeAttachment(att)}
                    title={t("task.detail.attachments.delete")}
                    aria-label={t("task.detail.attachments.delete")}
                    className="mr-1 inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                  >
                    {removing ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <X className="size-3.5" />
                    )}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function DispatchButton({ task }: { task: Task }) {
  if (!task.assigneeId) return null;
  return <AssignedDispatchButton task={task} assigneeId={task.assigneeId} />;
}

function AssignedDispatchButton({
  task,
  assigneeId,
}: {
  task: Task;
  assigneeId: string;
}) {
  const { t } = useI18n();
  const { data: agents = [] } = useAgents();
  // Watch ALL agent_tasks for this task — not just the Clarify-kind
  // subset. The old code read `useClarifyHistoryForTask` here, which
  // missed execution runs created by Send-to-{agent}, so the button
  // never flipped to "view run" once an execution dispatch was live.
  const { data: agentTasks = [] } = useAgentTasks(task.id);
  const run = useRunAgent();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);

  const agent = agents.find((a) => a.id === assigneeId);
  if (!agent || !agent.botConfig) return null;

  const cfg = agent.botConfig;
  const isBound = !!(cfg?.provider && cfg?.model);
  const activeRun = pickActiveRun(agentTasks);
  const agentDisplayName = getAgentDisplayName(agent, t("brand.agentName"));

  // While a run is in flight, swap the dispatch CTA for a shortcut into
  // the live agent terminal — a disabled "Send to Liaoran" is a dead end
  // (the run is already going), so click takes the user to the log.
  if (activeRun) {
    return (
      <button
        type="button"
        onClick={() => openAgentTerminal(activeRun.id)}
        title={t("task.detail.liaoran.viewRun")}
        className="inline-flex h-7 items-center gap-1.5 rounded-full border border-success-border bg-success px-2.5 text-xs font-medium text-success-foreground transition hover:border-success-border-strong hover:bg-success-hover"
      >
        <Loader2 className="h-3 w-3 animate-spin" />
        <span>{t("task.detail.liaoran.viewRun")}</span>
      </button>
    );
  }

  const blockedReason = !isBound
    ? interp(t("task.detail.liaoran.dispatchUnbound"), { name: agentDisplayName })
    : null;

  function handleClick() {
    run.mutate(
      { agentId: agent!.id, taskId: task.id },
      {
        onSuccess: (res) => {
          if (res?.id) openAgentTerminal(res.id);
        },
        onError: (err) =>
          showQuotaAwareErrorToast(t, err, t("terminal.failed")),
      },
    );
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={!!blockedReason || run.isPending}
      title={blockedReason ?? interp(t("task.detail.liaoran.dispatchTo"), { name: agentDisplayName })}
      className="inline-flex h-7 items-center gap-1.5 rounded-full border border-success-border bg-success px-2.5 text-xs font-medium text-success-foreground transition hover:border-success-border-strong hover:bg-success-hover disabled:cursor-not-allowed disabled:opacity-60"
    >
      {run.isPending ? (
        <Loader2 className="h-3 w-3 animate-spin" />
      ) : (
        <Send className="h-3 w-3" />
      )}
      <span>{interp(t("task.detail.liaoran.dispatchTo"), { name: agentDisplayName })}</span>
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
  const { data: billingUsage } = useBillingUsage();
  const create = useCreateAgent();
  const update = useUpdateAgent();
  const customAgentsBlocked =
    billingUsage?.features.customAgents === false;
  const [editOpen, setEditOpen] = useState(false);
  const [selectedAgentOverride, setSelectedAgentOverride] =
    useState<string>(NONE);
  const [error, setError] = useState<string | null>(null);
  const [upgradePrompt, setUpgradePrompt] = useState<string | null>(null);

  const gtdPreset = personas.find((p) => p.key === "liaoran");
  const selectableAgents = agents.filter((a) => !isLiaoranAgent(a));
  const defaultSelectedAgentId = selectableAgents[0]?.id ?? NONE;
  const selectedAgentId =
    selectedAgentOverride !== NONE &&
    selectableAgents.some((a) => a.id === selectedAgentOverride)
      ? selectedAgentOverride
      : defaultSelectedAgentId;
  const selectedAgent = selectableAgents.find((a) => a.id === selectedAgentId);

  function handleSetupOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      setSelectedAgentOverride(NONE);
      setError(null);
    }
    onOpenChange(nextOpen);
  }

  function handleCreateLiaoran() {
    setError(null);
    // Free plan can't create agents at all — go straight to upgrade.
    if (customAgentsBlocked) {
      setUpgradePrompt(t("billing.limit.featureNotInPlan"));
      return;
    }
    create.mutate(
      {
        name: gtdPreset?.persona ?? t("task.detail.askAi.fallbackName"),
        persona: "liaoran",
        systemPrompt: gtdPreset?.systemPrompt ?? "",
        tools: gtdPreset?.tools ?? [],
      },
      {
        onSuccess: () => handleSetupOpenChange(false),
        onError: (err) => {
          // Plan doesn't include agents — surface the upgrade dialog
          // instead of a dead-end inline error.
          const quotaError = getApiQuotaError(err);
          if (quotaError) {
            setUpgradePrompt(formatQuotaError(t, err) ?? quotaError.error);
            return;
          }
          setError(err instanceof Error ? err.message : String(err));
        },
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
      },
      {
        onSuccess: () => handleSetupOpenChange(false),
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
        onOpenChange={handleSetupOpenChange}
        agent={liaoran}
      />
    );
  }

  return (
    <Dialog open={open} onOpenChange={handleSetupOpenChange}>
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
                <Select
                  value={selectedAgentId}
                  onValueChange={(value) =>
                    value && setSelectedAgentOverride(value)
                  }
                >
                  <SelectTrigger className="h-9 flex-1 text-sm">
                    <SelectValue>
                      {(v) =>
                        getAgentDisplayName(
                          selectableAgents.find((a) => a.id === v),
                          t("brand.agentName"),
                          String(v ?? ""),
                        )
                      }
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {selectableAgents.map((agent) => (
                      <SelectItem key={agent.id} value={agent.id}>
                        {getAgentDisplayName(agent, t("brand.agentName"))}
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
        onCreated={() => handleSetupOpenChange(false)}
      />
      <UpgradeDialog
        open={upgradePrompt !== null}
        onOpenChange={(o) => {
          if (!o) setUpgradePrompt(null);
        }}
        description={upgradePrompt ?? ""}
      />
    </Dialog>
  );
}

function TaskAgentRunBadge({ task }: { task: Task }) {
  const { t } = useI18n();
  const { data: agents = [] } = useAgents();
  const { data: agentTasks = [] } = useAgentTasks(task.id);
  const ask = useAskAI();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);
  const [error, setError] = useState<string | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);

  const liaoran = findLiaoranAgent(agents);
  const cfg = liaoran?.botConfig;
  const isBound = !!(cfg?.provider && cfg?.model);
  const activeRun = agentTasks.find(
    (r) =>
      r.kind === "gtd-task-triage" &&
      (r.status === "pending" || r.status === "running"),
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
      onError: (err) => {
        showQuotaAwareErrorToast(t, err, t("task.detail.askAi.failed"));
        setError(
          formatQuotaError(t, err) ??
            formatApiError(err, t("task.detail.askAi.failed")),
        );
      },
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
        className={cn(
          "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-80",
          error
            ? "border-destructive/40 bg-destructive/10 text-destructive"
            : activeRun
              ? "border-status-in-progress-border bg-status-in-progress text-status-in-progress-foreground"
              : canAsk
                ? "border-liaoran-border bg-liaoran text-liaoran-foreground hover:border-liaoran-border-strong hover:bg-liaoran-hover"
                : "border-border/70 bg-muted/20 text-muted-foreground hover:border-liaoran-border hover:bg-liaoran",
        )}
      >
        {ask.isPending || activeRun ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <LogoMark tone={canAsk && !error ? "full" : "muted"} className="h-3.5 w-3.5" />
        )}
        <span>{t("task.detail.askAi.cta")}</span>
      </button>
      {setupOpen && (
        <LiaoranSetupWizard
          open={setupOpen}
          onOpenChange={setSetupOpen}
          agents={agents}
          liaoran={liaoran ?? null}
        />
      )}
    </>
  );
}
