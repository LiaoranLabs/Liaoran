import {
  agentRunAwaitsComment,
  formatRecurrenceLabel,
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
import { agentRunIndicator } from "@liaoran/shared/agent/run-indicator";
import { findMentionedAgent } from "@liaoran/shared/util/agent-mentions";
import { toggleMarkdownTaskCheckboxAtLine } from "@liaoran/shared/util/markdown-checkboxes";
import { toast } from "sonner";
import {
  Battery,
  BatteryMedium,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronsUp,
  ChevronUp,
  ExternalLink,
  FileImage,
  FileText,
  Loader2,
  ShieldAlert,
  Minus,
  Pencil,
  Plus,
  RotateCw,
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
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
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
  RUN_INDICATOR_TONE_CLASSES,
  RunIndicatorIcon,
} from "@/components/agent/run-indicator";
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
            <TaskAgentCluster task={task} patch={patch} />
          </div>
        </div>
      </div>

      <TaskStateRow
        task={task}
        patch={patch}
        onClose={onClose}
        trailing={<TaskAgentRunBadge task={task} />}
      />
      <TaskAutomationLine task={task} />
      <BlockerBanner task={task} patch={patch} />

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <main className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <div className="mx-auto flex max-w-5xl flex-col gap-5">
            <TaskLiaoranBanner task={task} />
            <TaskDescriptionField
              task={task}
              onSave={(description) => patch({ description })}
            />
            <TaskDependencies task={task} />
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

  // The activity feed: comments and run lifecycle events interleaved
  // chronologically. Events are derived from agent_tasks timestamps —
  // no extra storage; superseded rows are noise and stay hidden.
  type TimelineItem =
    | {
        type: "comment";
        key: string;
        ts: number;
        comment: (typeof comments)[number];
      }
    | {
        type: "event";
        key: string;
        ts: number;
        runId: string;
        icon: "started" | "completed" | "failed";
        label: string;
      };
  const timeline = useMemo((): TimelineItem[] => {
    const items: TimelineItem[] = comments.map((c) => ({
      type: "comment",
      key: `c:${c.id}`,
      ts: new Date(c.createdAt).getTime(),
      comment: c,
    }));
    for (const runRow of agentTasks) {
      if (runRow.kind === "agent-chat") continue;
      const agent = agents.find((a) => a.id === runRow.agentId);
      const name = getAgentRunDisplayName(
        runRow,
        agent,
        t("brand.agentName"),
        runRow.kind,
      );
      if (runRow.startedAt) {
        items.push({
          type: "event",
          key: `e:${runRow.id}:start:${runRow.startedAt}`,
          ts: new Date(runRow.startedAt).getTime(),
          runId: runRow.id,
          icon: "started",
          label: interp(t("task.detail.timeline.runStarted"), { name }),
        });
      }
      if (
        runRow.completedAt &&
        (runRow.status === "completed" || runRow.status === "failed")
      ) {
        items.push({
          type: "event",
          key: `e:${runRow.id}:end:${runRow.completedAt}`,
          ts: new Date(runRow.completedAt).getTime(),
          runId: runRow.id,
          icon: runRow.status === "completed" ? "completed" : "failed",
          label: interp(
            t(
              runRow.status === "completed"
                ? "task.detail.timeline.runCompleted"
                : "task.detail.timeline.runFailed",
            ),
            { name },
          ),
        });
      }
    }
    return items.sort((a, b) => a.ts - b.ts);
  }, [comments, agentTasks, agents, t]);

  // Long threads collapse to the recent tail — conversation stays
  // anchored at the composer; one tap restores the full history.
  const [historyExpanded, setHistoryExpanded] = useState(false);
  useEffect(() => setHistoryExpanded(false), [taskId]);
  const visibleTimeline = historyExpanded
    ? timeline
    : timeline.slice(-TIMELINE_VISIBLE_TAIL);
  const hiddenCount = timeline.length - visibleTimeline.length;
  const sectionRef = useRef<HTMLElement | null>(null);

  const agentActionPending = ask.isPending || runAgent.isPending;
  const commentAgentDisplayName = commentAgent
    ? getAgentDisplayName(commentAgent, t("brand.agentName"))
    : "";
  // Live composer preview: what will happen when this text posts. A
  // mention of another agent means a server-side hand-over.
  const liveMention = findMentionedAgent(text, runnableAgents);
  const composerHint =
    liveMention && liveMention.id !== commentAgent?.id
      ? interp(t("task.detail.composer.handOver"), { name: liveMention.name })
      : canTrigger
        ? interp(t("task.detail.commentWakesAgent"), {
            name: commentAgentDisplayName,
          })
        : null;

  function submit() {
    const trimmed = text.trim();
    if (!trimmed || create.isPending || agentActionPending) return;
    // A comment mentioning ANOTHER agent hands the task over
    // server-side (the DO mention scan reassigns + dispatches);
    // dispatching the current assignee here would occupy the task's
    // single active-run slot and make that hand-over bounce.
    // (liveMention is this render's parse of the same text.)
    const mentionHandsOver =
      !!liveMention && liveMention.id !== commentAgent?.id;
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
    <section
      ref={sectionRef}
      className="rounded-xl border border-border bg-card/30 p-4"
    >
      <SectionHeader title={t("task.detail.activity")}>
        {timeline.length > TIMELINE_VISIBLE_TAIL && (
          <button
            type="button"
            onClick={focusTaskComposer}
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <ChevronDown className="size-3" />
            {t("terminal.jumpToLatest")}
          </button>
        )}
      </SectionHeader>
      <div className="flex flex-col gap-2">
        {hiddenCount > 0 && (
          <button
            type="button"
            onClick={() => setHistoryExpanded(true)}
            className="rounded-md border border-dashed border-border px-3 py-1.5 text-xs text-muted-foreground hover:bg-accent/40 hover:text-foreground"
          >
            {interp(t("task.detail.timeline.showEarlier"), {
              count: hiddenCount,
            })}
          </button>
        )}
        {timeline.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {t("task.detail.noComments")}
          </p>
        ) : (
          visibleTimeline.map((item) => {
            if (item.type === "event") {
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => openAgentTerminal(item.runId)}
                  className="flex items-center justify-center gap-1.5 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
                >
                  {item.icon === "failed" ? (
                    <XCircle className="h-3 w-3 text-destructive" />
                  ) : item.icon === "completed" ? (
                    <CheckCircle2 className="h-3 w-3 text-success-solid" />
                  ) : (
                    <Terminal className="h-3 w-3" />
                  )}
                  <span>{item.label}</span>
                  <span>· {relativeTime(new Date(item.ts))}</span>
                </button>
              );
            }
            const c = item.comment;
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
            id={COMPOSER_TEXTAREA_ID}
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
          {composerHint ? (
            <p className="text-[11px] text-muted-foreground">{composerHint}</p>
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
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            {t("task.detail.post")}
          </Button>
        </div>
        {timeline.length > TIMELINE_VISIBLE_TAIL && (
          <button
            type="button"
            onClick={() =>
              sectionRef.current?.scrollIntoView({
                block: "start",
                behavior: "smooth",
              })
            }
            className="self-center inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <ChevronUp className="size-3" />
            {t("task.detail.timeline.backToTop")}
          </button>
        )}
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
        {t("terminal.open")}
      </button>
    </div>
  );
}

function pickActiveRun(rows: AgentTaskRow[]): AgentTaskRow | undefined {
  // "Active" = anything not in a terminal state. Discussion/approval
  // wait on user input, which is still "the agent has this task open"
  // from the human's perspective — and they hold the single active-run
  // slot, so showing a dispatch CTA during them invites a bounce.
  return rows.find((r) => isActiveAgentTaskStatus(r.status));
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

const COMPOSER_TEXTAREA_ID = "task-comment-composer";
// Collapsed threads show only this many trailing timeline items.
const TIMELINE_VISIBLE_TAIL = 10;

function focusTaskComposer() {
  const el = document.getElementById(COMPOSER_TEXTAREA_ID);
  if (!(el instanceof HTMLTextAreaElement)) return;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.focus({ preventScroll: true });
}

/**
 * The single agent home in the task header: identity + live state in
 * one cluster. Identity opens the assignee picker; the trailing
 * segment is either the Run CTA (idle) or the run-state chip — a
 * "waiting on your reply" state jumps to the comment composer (that's
 * where the reply goes), other states open the terminal log.
 */
function TaskAgentCluster({
  task,
  patch,
}: {
  task: Task;
  patch: (body: Partial<Task>) => void;
}) {
  const { t } = useI18n();
  const { data: agents = [] } = useAgents();
  const { data: agentTasks = [] } = useAgentTasks(task.id);
  const run = useRunAgent();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerFilter, setPickerFilter] = useState("");

  const assignee = agents.find((a) => a.id === task.assigneeId);
  const activeRun = pickActiveRun(agentTasks);
  const indicator = activeRun ? agentRunIndicator(activeRun.status) : null;
  const displayName = assignee
    ? getAgentDisplayName(assignee, t("brand.agentName"))
    : null;
  const isBound = !!(
    assignee?.botConfig?.provider && assignee?.botConfig?.model
  );
  const filteredAgents = agents.filter((a) =>
    a.name.toLowerCase().includes(pickerFilter.trim().toLowerCase()),
  );

  function setAssignee(id: string | null) {
    patch({ assigneeId: id });
    setPickerOpen(false);
    setPickerFilter("");
  }

  function handleRun() {
    if (!assignee) return;
    run.mutate(
      { agentId: assignee.id, taskId: task.id },
      {
        onSuccess: (res) => {
          if (res?.id) openAgentTerminal(res.id);
        },
        onError: (err) => showQuotaAwareErrorToast(t, err, t("terminal.failed")),
      },
    );
  }

  const blockedReason =
    assignee && !isBound
      ? interp(t("task.detail.liaoran.dispatchUnbound"), {
          name: displayName ?? assignee.name,
        })
      : null;

  return (
    <div className="flex items-center gap-1.5">
      <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
        <PopoverTrigger
          render={
            <button
              type="button"
              aria-label={displayName ?? t("task.detail.agent.assign")}
              className={cn(
                "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition",
                assignee
                  ? "border-border bg-background text-foreground hover:bg-accent/40"
                  : "border-dashed border-border bg-transparent text-muted-foreground hover:bg-accent/30",
              )}
            />
          }
        >
          <Bot className="h-3.5 w-3.5" />
          <span>{displayName ?? t("task.detail.agent.assign")}</span>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-64 p-2">
          <Input
            autoFocus
            value={pickerFilter}
            onChange={(e) => setPickerFilter(e.target.value)}
            placeholder={t("task.detail.assignee")}
            className="mb-2 h-8 text-sm"
          />
          <button
            type="button"
            onClick={() => setAssignee(null)}
            className="w-full rounded px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-accent/40"
          >
            {t("task.detail.none")}
          </button>
          {filteredAgents.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => setAssignee(a.id)}
              className={`w-full rounded px-2 py-1.5 text-left text-sm hover:bg-accent/40 ${
                a.id === task.assigneeId ? "text-primary" : "text-foreground"
              }`}
            >
              {a.name}
            </button>
          ))}
        </PopoverContent>
      </Popover>
      {activeRun && indicator ? (
        <button
          type="button"
          onClick={() =>
            indicator.status === "discussion"
              ? focusTaskComposer()
              : openAgentTerminal(activeRun.id)
          }
          title={t(indicator.labelKey)}
          className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition ${RUN_INDICATOR_TONE_CLASSES[indicator.tone]}`}
        >
          <RunIndicatorIcon indicator={indicator} className="h-3 w-3" />
          <span>{t(indicator.labelKey)}</span>
        </button>
      ) : assignee?.botConfig ? (
        <button
          type="button"
          onClick={handleRun}
          disabled={!!blockedReason || run.isPending}
          title={
            blockedReason ??
            interp(t("task.detail.liaoran.dispatchTo"), {
              name: displayName ?? assignee.name,
            })
          }
          className="inline-flex h-7 items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-2.5 text-xs font-medium text-primary transition hover:bg-primary/20 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {run.isPending ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <Send className="h-3 w-3" />
          )}
          <span>{t("task.detail.agent.run")}</span>
        </button>
      ) : null}
    </div>
  );
}

/**
 * Slim automation strip for agent-assigned scheduled tasks — the task
 * is a job now, so answer the job questions: cadence, next run, last
 * outcome. Renders nothing for unscheduled or human tasks.
 */
function TaskAutomationLine({ task }: { task: Task }) {
  const { t } = useI18n();
  const { data: agents = [] } = useAgents();
  const { data: agentTasks = [] } = useAgentTasks(task.id);
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);

  const assignee = agents.find((a) => a.id === task.assigneeId);
  if (!assignee?.botConfig || !task.dueDate) return null;

  const lastRun = [...agentTasks]
    .filter(
      (r) =>
        r.kind !== "agent-chat" &&
        (r.status === "completed" || r.status === "failed") &&
        r.completedAt,
    )
    .sort((a, b) => (a.completedAt! < b.completedAt! ? 1 : -1))[0];
  const recurrenceLabel = task.recurrence
    ? formatRecurrenceLabel(task.recurrence, t)
    : null;

  return (
    <div className="mx-6 mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span className="inline-flex items-center gap-1.5">
        <RotateCw className="size-3" />
        {recurrenceLabel ? `${recurrenceLabel} · ` : ""}
        {t("task.detail.agent.nextRun")}{" "}
        {formatLocalDateTime(new Date(task.dueDate))}
      </span>
      {lastRun && (
        <button
          type="button"
          onClick={() => openAgentTerminal(lastRun.id)}
          className="inline-flex items-center gap-1 hover:text-foreground"
        >
          {t("task.detail.agent.lastRun")}
          {lastRun.status === "completed" ? (
            <CheckCircle2 className="size-3 text-success-solid" />
          ) : (
            <XCircle className="size-3 text-destructive" />
          )}
          {relativeTime(new Date(lastRun.completedAt!))}
        </button>
      )}
    </div>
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
