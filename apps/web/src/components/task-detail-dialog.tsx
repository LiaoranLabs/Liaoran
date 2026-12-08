import { LiaoranIcon } from "@/components/logo-mark";
import {
  AGENT_TASK_STATUS_LABEL_KEYS,
  composerWakeRunOptions,
  findActiveAgentRun,
  formatLocalDateTime,
  taskEventScheduleChange,
  taskIdleStatusKey,
  taskTerminalRunId,
  type TaskEvent,
  resolveCommentComposerWake,
  type Task,
  type TaskStatus,
} from "@liaoran/shared";
import {
  buildActivityTimeline,
  lastFinishedRun,
  TIMELINE_VISIBLE_TAIL,
} from "@liaoran/shared/agent/activity-timeline";
import {
  getAgentDisplayName,
  localizeDefaultAgentName,
  findSecretaryAgent,
  isLiaoranOwned,
} from "@liaoran/shared/agent/display-name";
import { looksLikeMarkdown } from "@liaoran/shared/agent/markdown";
import { agentRunIndicator } from "@liaoran/shared/agent/run-indicator";
import { withReplyMention } from "@liaoran/shared/util/agent-mentions";
import { formatRelativeTime } from "@liaoran/shared/util/date-display";
import { useNextRunCountdown } from "@/components/task/next-run-countdown";
import { toggleMarkdownTaskCheckboxAtLine } from "@liaoran/shared/util/markdown-checkboxes";
import { toast } from "sonner";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock3,
  ExternalLink,
  FileImage,
  FileText,
  Flag,
  Folder,
  FolderX,
  Layers,
  Loader2,
  Logs,
  Minus,
  Paperclip,
  Pencil,
  Plus,
  Send,
  ShieldAlert,
  Terminal,
  X,
  XCircle,
  Zap,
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
import { scopedUrl } from "@/api/client";
import { useCurrentSpace } from "@/hooks/use-spaces";
import { useTaskOwnerLabel } from "@/hooks/use-task-owners";
import {
  TaskMemberOwnerOptions,
  TaskOwnerButton,
  TaskAgentOwnerActions,
} from "@/components/task/organization-owner-picker";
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
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  useAgentTasks,
  useAgents,
  useRunAgent,
  useStopAgentTask,
  type AgentTaskRow,
} from "@/hooks/use-agents";
import { useAutoAckTaskOnMount } from "@/hooks/use-agent-review";
import {
  useComments,
  useCreateComment,
  useDeleteComment,
} from "@/hooks/use-comments";
import { useCreateProject, useProjects } from "@/hooks/use-projects";
import { useCreateSection, useSections } from "@/hooks/use-sections";
import {
  useDeleteTaskAttachment,
  useTask,
  useUpdateTask,
  useUploadTaskAttachments,
} from "@/hooks/use-tasks";
import { TaskDependencies } from "@/components/task-dependencies";
import { TaskLabelsEditor } from "@/components/task-labels-editor";
import { CreatableMetaSelect } from "@/components/task/creatable-meta-select";
import { DateField, MetaSelect } from "@/components/task/meta-field";
import { BlockerBanner, TaskStateRow } from "./task-state-row";
import { useI18n } from "@/lib/i18n";
import { formatApiError, showQuotaAwareErrorToast } from "@/lib/billing-errors";
import { isImeComposing } from "@/lib/keyboard";
import { isAwaitingReviewTask } from "@/lib/task-filter-defs";
import type { TranslationKey } from "@/locales/schema";
import { useUiStore } from "@/stores/ui";
import { collectClipboardFiles } from "@/lib/clipboard-files";
import { cn } from "@/lib/utils";
import { ENERGY_DISPLAY, PRIORITY_DISPLAY } from "@/lib/task-meta-display";
import {
  attachmentImageBytesUrl,
  resolveAttachmentImagePreviewPath,
} from "@liaoran/shared/files/task-attachment-preview";

function interp(
  template: string,
  vars: Record<string, string | number>,
): string {
  return template.replace(/\{(\w+)\}/g, (_, k) =>
    k in vars ? String(vars[k]) : `{${k}}`,
  );
}

function formatCommentTimestamp(value: Date | string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return formatLocalDateTime(date);
}

const STATUS_HEADER_TONE: Record<TaskStatus, string> = {
  inbox:
    "border-status-inbox-border bg-gradient-to-r from-status-inbox-header-from via-status-inbox-header-via to-background",
  next: "border-status-next-border bg-gradient-to-r from-status-next-header-from via-status-next-header-via to-background",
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
  done: "border-status-done-border bg-gradient-to-r from-status-done-header-from via-status-done-header-via to-background",
  archived:
    "border-status-archived-border bg-gradient-to-r from-status-archived-header-from via-status-archived-header-via to-background",
};

const PRIORITY_OPTIONS = ["urgent", "high", "medium", "low"] as const;
const ENERGY_OPTIONS = ["low", "medium", "high"] as const;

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

  const [retainedTaskDetailId, setRetainedTaskDetailId] = useState<
    string | null
  >(null);
  const renderedTaskDetailId = taskDetailId ?? retainedTaskDetailId;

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
  const { canWrite } = useCurrentSpace();
  const { t } = useI18n();
  const { data: task, isLoading, isDeleted } = useTask(taskId);
  const update = useUpdateTask();
  const uploadAttachments = useUploadTaskAttachments();
  const ackTaskId = task && isAwaitingReviewTask(task) ? task.id : null;
  useAutoAckTaskOnMount(ackTaskId);

  const [openDueSignal, setOpenDueSignal] = useState(0);

  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center">
        <DialogTitle className="sr-only">{t("common.loading")}</DialogTitle>
        <Loader2
          className="h-5 w-5 animate-spin text-muted-foreground"
          aria-label={t("common.loading")}
        />
      </div>
    );
  }

  if (!task) {
    return (
      <div
        className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center"
        role="status"
      >
        <XCircle
          className="mb-2 h-8 w-8 text-muted-foreground"
          aria-hidden="true"
        />
        <DialogTitle>
          {t(
            isDeleted
              ? "task.detail.deleted.title"
              : "task.detail.missing.title",
          )}
        </DialogTitle>
        <p className="text-sm text-muted-foreground">
          {t(
            isDeleted
              ? "task.detail.deleted.description"
              : "task.detail.missing.description",
          )}
        </p>
        <Button variant="outline" className="mt-4" onClick={onClose}>
          {t("task.detail.close")}
        </Button>
      </div>
    );
  }

  function patch(body: Partial<Task>) {
    update.mutate({ taskId, ...body });
  }

  function startAttachmentUpload(files: FileList | File[]) {
    const arr = Array.from(files);
    if (arr.length === 0) return;
    uploadAttachments.mutate(
      { taskId, files: arr },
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
            <TaskAgentCluster
              task={task}
              patch={patch}
              onSchedule={() => setOpenDueSignal((n) => n + 1)}
            />
          </div>
        </div>
      </div>

      <fieldset disabled={!canWrite} className="m-0 min-w-0 border-0 p-0">
        <TaskStateRow task={task} patch={patch} onClose={onClose} />
      </fieldset>
      <BlockerBanner task={task} patch={patch} />

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <main className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <div className="mx-auto flex max-w-5xl flex-col gap-5">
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
          <fieldset
            disabled={!canWrite}
            className="m-0 flex min-w-0 flex-col gap-5 border-0 p-0"
          >
            <SidebarSection title={t("task.detail.organize")}>
              <TaskMetaGrid
                task={task}
                patch={patch}
                openDueSignal={openDueSignal}
              />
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
          </fieldset>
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
  const { canWrite } = useCurrentSpace();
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
      tabIndex={canWrite ? 0 : -1}
      onClick={() => canWrite && setEditing(true)}
      onKeyDown={(e) => {
        if (canWrite && (e.key === "Enter" || e.key === " ")) {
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
  const { canWrite } = useCurrentSpace();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(task.description ?? "");

  useEffect(() => {
    if (!editing) setValue(task.description ?? "");
  }, [task.description, editing]);

  function save() {
    const trimmed = value.trim();
    const next = trimmed.length > 0 ? trimmed : null;

    if (next !== (task.description ?? null)) onSave(next);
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
            onClick={() => canWrite && setEditing(true)}
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            aria-label={t("common.edit")}
          >
            <Pencil className="h-3 w-3" />
            {t("common.edit")}
          </button>
        )}
      </SectionHeader>
      {editing ? (
        <Textarea
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onBlur={(e) => {
            if (e.currentTarget.ownerDocument.hasFocus()) save();
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setValue(task.description ?? "");
              setEditing(false);
            }
          }}
          placeholder={t("task.detail.descriptionPlaceholder")}
          rows={6}
          autoFocus
        />
      ) : hasDescription ? (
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
                if (canWrite && next !== null) onSave(next);
              }}
            />
          ) : (
            <p className="whitespace-pre-wrap break-words text-sm leading-6 text-foreground">
              {description}
            </p>
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => canWrite && setEditing(true)}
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
  openDueSignal,
}: {
  task: Task;
  patch: (body: Partial<Task>) => void;
  openDueSignal: number;
}) {
  const { data: projects = [] } = useProjects();
  const { data: sections = [] } = useSections(task.projectId ?? null);
  const { data: metaAgents = [] } = useAgents();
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
      sections.reduce(
        (max, section) => Math.max(max, section.orderNum ?? 0),
        0,
      ) + 65536;
    const section = await createSection.mutateAsync({
      projectId: task.projectId,
      title,
      orderNum,
    });
    patch({ sectionId: section.id });
    return null;
  }

  const isSomeday = task.status === "someday";

  const liaoranOwnsDate = isLiaoranOwned(task.assigneeId, metaAgents);

  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-3">
      <CreatableMetaSelect
        icon={Folder}
        noneIcon={FolderX}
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
        icon={Layers}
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
          key={openDueSignal}
          defaultOpen={openDueSignal > 0}
          labelKey={
            liaoranOwnsDate
              ? "task.detail.nextRunAt"
              : isSomeday
                ? "task.detail.reviewLater"
                : "task.detail.dueDate"
          }
          schedule={task}
          onChange={(next) =>
            patch({
              ...next,
              ...(isSomeday ? { recurrence: null, reviewAt: null } : {}),
            })
          }
          recurrence={isSomeday ? null : (task.recurrence ?? null)}
          supportsRecurrence={!isSomeday}
          supportsTaskEvents={liaoranOwnsDate}
        />
        <TaskAutomationLine task={task} liaoranOwned={liaoranOwnsDate} />
      </div>
      <MetaSelect
        icon={Flag}
        noneIcon={X}
        labelKey="task.detail.priority"
        value={task.priority ?? null}
        onChange={(v) =>
          patch({ priority: v === null ? null : (v as Task["priority"]) })
        }
        options={PRIORITY_OPTIONS.map((p) => ({
          value: p,
          labelKey: `task.priority.${p}` as TranslationKey,
          icon: PRIORITY_DISPLAY[p].Icon,
          iconColor: PRIORITY_DISPLAY[p].color,
        }))}
        nullable
      />
      <MetaSelect
        icon={Zap}
        noneIcon={Minus}
        labelKey="task.detail.energy"
        value={task.energyLevel ?? null}
        onChange={(v) =>
          patch({ energyLevel: v === null ? null : (v as Task["energyLevel"]) })
        }
        options={ENERGY_OPTIONS.map((e) => ({
          value: e,
          labelKey: `task.energy.${e}` as TranslationKey,
          icon: ENERGY_DISPLAY[e].Icon,
          iconColor: ENERGY_DISPLAY[e].color,
        }))}
        nullable
      />
    </div>
  );
}

function TaskCommentsThread({ task }: { task: Task }) {
  const { canWrite } = useCurrentSpace();
  const { t, locale } = useI18n();
  const taskId = task.id;
  const { data: comments = [] } = useComments(taskId);
  const { data: agents = [] } = useAgents();
  const { data: agentTasks = [] } = useAgentTasks(taskId);
  const create = useCreateComment();
  const del = useDeleteComment();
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

  const {
    commentAgent,
    canTrigger,
    resumeAgentTaskId,
    resumeAgentTaskStartedAt,
  } = resolveCommentComposerWake({
    agents,
    assigneeId: task.assigneeId,
    agentTasks,
  });

  const timeline = useMemo(
    () =>
      buildActivityTimeline({
        comments,
        runs: agentTasks,
        agents,
        localizedLiaoranName: t("brand.agentName"),
        formatEventLabel: (labelKey, name) => interp(t(labelKey), { name }),
      }),
    [comments, agentTasks, agents, t],
  );

  const [historyExpanded, setHistoryExpanded] = useState(false);
  useEffect(() => setHistoryExpanded(false), [taskId]);
  const visibleTimeline = historyExpanded
    ? timeline
    : timeline.slice(-TIMELINE_VISIBLE_TAIL);
  const hiddenCount = timeline.length - visibleTimeline.length;
  const sectionRef = useRef<HTMLElement | null>(null);

  const agentActionPending = runAgent.isPending;
  const commentAgentDisplayName = commentAgent
    ? getAgentDisplayName(commentAgent, t("brand.agentName"))
    : "";

  const composerHint = canTrigger
    ? interp(t("task.detail.commentWakesAgent"), {
        name: commentAgentDisplayName,
      })
    : null;

  function replyTo(agentName: string) {
    setText((current) => withReplyMention(current, agentName));
    textareaRef.current?.focus();
  }

  function submit() {
    const trimmed = text.trim();
    if (!trimmed || create.isPending || agentActionPending) return;
    create.mutate(
      { taskId, text: trimmed },
      {
        onSuccess: (comment) => {
          setText("");

          if (canTrigger && commentAgent) {
            runAgent.mutate(
              {
                agentId: commentAgent.id,
                taskId,
                triggerCommentId: comment.id,
                triggerCommentText: trimmed,
                ...composerWakeRunOptions({
                  resumeAgentTaskId,
                  resumeAgentTaskStartedAt,
                }),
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
                  <span>· {formatRelativeTime(item.ts, locale)}</span>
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
            const replyAgent = runnableAgents.find(
              (agent) => agent.id === c.userId,
            );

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
                        {c.author?.isBot ? (
                          <LiaoranIcon className="size-4" />
                        ) : (
                          authorInitials
                        )}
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
                  <div className="flex shrink-0 items-center gap-2">
                    {replyAgent ? (
                      <button
                        type="button"
                        onClick={() => replyTo(replyAgent.name)}
                        className="text-xs text-muted-foreground hover:text-foreground"
                      >
                        {t("task.detail.reply")}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => del.mutate({ commentId: c.id })}
                      className="opacity-0 transition group-hover:opacity-100 hover:text-destructive"
                      aria-label={t("task.delete")}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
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
            disabled={!canWrite}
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
            disabled={
              !canWrite ||
              !text.trim() ||
              create.isPending ||
              agentActionPending
            }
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

function basename(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx >= 0 ? path.slice(idx + 1) : path;
}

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
  const { canWrite } = useCurrentSpace();
  const { t, locale } = useI18n();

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

  const sorted = [...items].sort((a, b) => {
    const ta = a.createdAt ?? "";
    const tb = b.createdAt ?? "";
    if (ta < tb) return 1;
    if (ta > tb) return -1;
    return 0;
  });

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

            e.target.value = "";
          }}
        />
        <button
          type="button"
          disabled={uploadPending || !canWrite}
          onClick={() => fileInputRef.current?.click()}
          title={t("task.detail.attachments.upload")}
          className="inline-flex h-6 items-center gap-1 rounded-md border border-border px-2 text-[11px] text-muted-foreground hover:bg-accent/40 disabled:opacity-50"
        >
          {uploadPending ? (
            <Loader2 className="size-3 animate-spin" />
          ) : (
            <Paperclip className="size-3" />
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
            const fallbackTitle = att.path
              ? basename(att.path)
              : att.title || att.uri;
            const displayTitle = att.title || fallbackTitle;
            const imagePath = resolveAttachmentImagePreviewPath(att, "web");
            const imageSrc = imagePath
              ? scopedUrl(
                  attachmentImageBytesUrl(imagePath, {
                    version: att.updatedAt ?? att.createdAt,
                  }),
                )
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
                        ? ` · ${formatRelativeTime(att.createdAt, locale)}`
                        : ""}
                    </span>
                  </span>
                  <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground" />
                </Link>
                {att.id && (
                  <button
                    type="button"
                    disabled={deleteAttachment.isPending || !canWrite}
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

function focusTaskComposer() {
  const el = document.getElementById(COMPOSER_TEXTAREA_ID);
  if (!(el instanceof HTMLTextAreaElement)) return;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.focus({ preventScroll: true });
}

function TaskAgentCluster({
  task,
  patch,
  onSchedule,
}: {
  task: Task;
  patch: (body: Partial<Task>) => void;

  onSchedule: () => void;
}) {
  const { t } = useI18n();
  const { canWrite, isOrganization } = useCurrentSpace();
  const { data: agents = [] } = useAgents();
  const owner = useTaskOwnerLabel(task.assigneeId, agents);
  const agentTasksQuery = useAgentTasks(task.id);
  const agentTasks = agentTasksQuery.data ?? [];
  const run = useRunAgent();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);
  const [pickerOpen, setPickerOpen] = useState(false);
  const stop = useStopAgentTask();
  const controlsDisabled = !canWrite || stop.isPending;

  const assignee = agents.find((a) => a.id === task.assigneeId);
  const secretary = findSecretaryAgent(agents);
  const liaoranOwned = isLiaoranOwned(task.assigneeId, agents);

  const activeRun = findActiveAgentRun(agentTasks);
  const terminalRunId = taskTerminalRunId(task, agentTasks);
  const indicator = activeRun ? agentRunIndicator(activeRun.status) : null;
  const brandName = t("brand.agentName");
  const runName = getAgentDisplayName(assignee ?? secretary, brandName);
  const buttonName = isOrganization ? owner.label : runName;
  const isBound = !!(
    assignee?.botConfig?.provider && assignee?.botConfig?.model
  );
  function dispatchRun(agentId: string, mode?: "handover") {
    if (!canWrite) return;
    run.mutate(
      { agentId, taskId: task.id, mode },
      {
        onSuccess: (res) => {
          if (res?.id) openAgentTerminal(res.id);
        },
        onError: (err) =>
          showQuotaAwareErrorToast(t, err, t("terminal.failed")),
      },
    );
  }

  function handleRun() {
    if (assignee) dispatchRun(assignee.id);
  }

  function handOverNow() {
    if (!canWrite || !secretary) return;
    patch({ assigneeId: secretary.id });
    setPickerOpen(false);
    dispatchRun(secretary.id, "handover");
  }

  function handOverSchedule() {
    if (!canWrite || !secretary) return;
    patch({ assigneeId: secretary.id });
    setPickerOpen(false);
    onSchedule();
  }

  function handOverOnEvent(event: TaskEvent) {
    if (!canWrite || !secretary) return;
    patch({ assigneeId: secretary.id, ...taskEventScheduleChange(event) });
    setPickerOpen(false);
  }

  function takeBack() {
    if (!canWrite) return;
    if (isOrganization) {
      void assignMember(null);
      return;
    }
    if (activeRun) {
      if (!window.confirm(t("task.owner.takeBackConfirm"))) return;
      stop.mutate({ agentTaskId: activeRun.id, taskId: task.id });
    }
    patch({ assigneeId: null });
    setPickerOpen(false);
  }

  async function assignMember(assigneeId: string | null) {
    if (controlsDisabled) return;
    if (assigneeId === task.assigneeId) {
      setPickerOpen(false);
      return;
    }
    try {
      const fresh = await agentTasksQuery.refetch();
      if (fresh.isError || !fresh.data)
        throw fresh.error ?? new Error(t("spaces.actionFailed"));
      const currentRun = findActiveAgentRun(fresh.data);
      if (currentRun) {
        if (!window.confirm(t("task.owner.assignConfirm"))) return;
        await stop.mutateAsync({ agentTaskId: currentRun.id, taskId: task.id });
      }
      patch({
        assigneeId,
        ...(liaoranOwned || task.trigger != null ? { trigger: null } : {}),
      });
      setPickerOpen(false);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("spaces.actionFailed"),
      );
    }
  }

  const blockedReason =
    liaoranOwned && !isBound ? t("task.detail.liaoran.dispatchUnbound") : null;

  return (
    <div className="flex max-w-full flex-wrap items-center gap-1.5 sm:justify-end">
      <Popover
        open={pickerOpen}
        onOpenChange={(next) => {
          setPickerOpen(next);
          if (next && isOrganization) void agentTasksQuery.refetch();
        }}
      >
        <PopoverTrigger
          render={
            <TaskOwnerButton
              label={buttonName}
              isBot={owner.isBot}
              highlighted={liaoranOwned}
              organization={isOrganization}
              disabled={controlsDisabled}
            />
          }
        />
        <PopoverContent align="end" className="w-72 p-2">
          {isOrganization ? (
            <div className="mb-1 border-b border-border pb-1">
              <TaskMemberOwnerOptions
                taskId={task.id}
                assigneeId={task.assigneeId}
                disabled={controlsDisabled}
                onSelect={(id) => void assignMember(id)}
              />
            </div>
          ) : null}
          <TaskAgentOwnerActions
            assignedToBot={liaoranOwned}
            hasSecretary={Boolean(secretary)}
            disabled={controlsDisabled}
            runPending={run.isPending}
            blockedReason={blockedReason}
            runName={runName}
            onRun={() => { setPickerOpen(false); handleRun(); }}
            onUnassign={takeBack}
            onHandover={handOverNow}
            onSchedule={handOverSchedule}
            onEvent={handOverOnEvent}
          />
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
      ) : null}
      {terminalRunId && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="rounded-full text-xs"
          aria-haspopup="dialog"
          onClick={() => openAgentTerminal(terminalRunId)}
        >
          <Logs aria-hidden="true" />
          {t("terminal.open")}
        </Button>
      )}
    </div>
  );
}

function TaskAutomationLine({
  task,
  liaoranOwned,
}: {
  task: Task;
  liaoranOwned: boolean;
}) {
  const { t, locale } = useI18n();
  const { data: agentTasks = [] } = useAgentTasks(task.id);
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);
  const activeRun = findActiveAgentRun(agentTasks);
  const nextRun = useNextRunCountdown(task, liaoranOwned && !activeRun);
  const lastRun = lastFinishedRun(agentTasks);
  const lastRunRelativeTime = lastRun
    ? formatRelativeTime(lastRun.completedAt!, locale)
    : "";

  if (!liaoranOwned) return null;

  if (!task.dueDate) {
    return (
      <div className="mt-1.5 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
        {t(taskIdleStatusKey(task))}
      </div>
    );
  }

  if (!nextRun && !lastRun) return null;

  return (
    <div className="mt-1.5 flex min-w-0 items-center gap-3 overflow-hidden text-xs">
      {nextRun ? (
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <Clock3 className={cn("size-3 shrink-0", nextRun.tone)} />
          <span
            className={cn("tabular-nums", nextRun.tone)}
            title={nextRun.text}
          >
            {nextRun.text}
          </span>
        </div>
      ) : null}
      {lastRun ? (
        <button
          type="button"
          onClick={() => openAgentTerminal(lastRun.id)}
          aria-label={`${t("task.detail.agent.lastRun")} · ${t(AGENT_TASK_STATUS_LABEL_KEYS[lastRun.status])} · ${lastRunRelativeTime}`}
          title={`${t("task.detail.agent.lastRun")} · ${lastRunRelativeTime}`}
          className="flex min-w-0 flex-1 items-center gap-1 text-muted-foreground hover:text-foreground"
        >
          {lastRun.status === "completed" ? (
            <CheckCircle2 className="size-3 shrink-0 text-success-solid" />
          ) : (
            <XCircle className="size-3 shrink-0 text-destructive" />
          )}
          <span className="truncate tabular-nums">
            {t("task.detail.agent.lastRun")} · {lastRunRelativeTime}
          </span>
        </button>
      ) : null}
    </div>
  );
}
