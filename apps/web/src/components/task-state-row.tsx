import {
  encodeTaskExport,
  type Task,
  type TaskRecurrence,
} from "@liaoran/shared";
import { isLiaoranOwned } from "@liaoran/shared/agent/display-name";
import { useEffect, useLayoutEffect, useState, useRef } from "react";
import {
  LoaderCircle,
  Archive,
  BookOpen,
  CheckCircle2,
  Circle,
  Clock,
  Copy,
  Folder,
  Inbox,
  Moon,
  MoreHorizontal,
  Pause,
  Play,
  Trash2,
  XCircle,
} from "lucide-react";
import { useAgents } from "@/hooks/use-agents";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { isImeComposing } from "@/lib/keyboard";
import type { TranslationKey } from "@/locales/schema";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { InlineCalendar } from "@/components/ui/inline-calendar";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TaskStatusMenuItems } from "@/components/task/status-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useDeleteTask } from "@/hooks/use-tasks";
import { useProjects } from "@/hooks/use-projects";
import { formatDueDate } from "@/lib/task-due";
import { copyToClipboard } from "@/lib/workspace-paths";
import {
  getTaskPillVariant,
  type TaskPillVariant,
} from "./task-detail.helpers";

const PILL_LABEL_KEYS: Record<TaskPillVariant, TranslationKey> = {
  inbox: "task.detail.state.inbox",
  next: "task.detail.state.next",
  scheduled: "task.detail.state.scheduled",
  waiting: "task.detail.state.waiting",
  in_progress: "task.status.in_progress",
  blocked: "task.status.blocked",
  someday: "task.detail.state.someday",
  reference: "task.detail.state.reference",
  done: "task.detail.state.done",
  archived: "task.detail.state.archived",
};

const PILL_TONE: Record<TaskPillVariant, string> = {
  inbox: "border-status-inbox-border bg-status-inbox text-status-inbox-foreground",
  next: "border-status-next-border bg-status-next text-status-next-foreground",
  scheduled: "border-status-scheduled-border bg-status-scheduled text-status-scheduled-foreground",
  waiting: "border-status-waiting-border bg-status-waiting text-status-waiting-foreground",
  in_progress: "border-status-in-progress-border bg-status-in-progress text-status-in-progress-foreground",
  blocked: "border-status-blocked-border bg-status-blocked text-status-blocked-foreground",
  someday: "border-status-someday-border bg-status-someday text-status-someday-foreground",
  reference: "border-status-reference-border bg-status-reference text-status-reference-foreground",
  done: "border-status-done-border bg-status-done text-status-done-foreground",
  archived: "border-status-archived-border bg-status-archived text-status-archived-foreground",
};

const PILL_ICON: Record<TaskPillVariant, typeof Circle> = {
  inbox: Circle,
  next: Play,
  scheduled: Clock,
  waiting: Pause,
  in_progress: LoaderCircle,
  blocked: XCircle,
  someday: Moon,
  reference: BookOpen,
  done: CheckCircle2,
  archived: Archive,
};

function toDateValue(value: Task["dueDate"]): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

const CHIP_BUTTON_CLASS =
  "inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent/40";

export function TaskStateRow({
  task,
  patch,
  onClose,
}: {
  task: Task;
  patch: (body: Partial<Task>) => void;
  onClose: () => void;
  /** Rendered at the row's far end (the agent home moved to the
   * header cluster; this slot hosts secondary agent actions). */
}) {
  const { t, locale } = useI18n();
  const { data: stateAgents } = useAgents();
  const del = useDeleteTask();
  const liaoranOwned = isLiaoranOwned(task.assigneeId, stateAgents ?? []);
  const [exportText, setExportText] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const variant = getTaskPillVariant(task, {
    agentOwned: liaoranOwned,
  });
  const Icon = PILL_ICON[variant];
  const isDone = task.status === "done";
  const isArchived = task.status === "archived";
  const isClosed = isDone || isArchived;
  const canMoveToNext = task.status !== "next";
  const canMoveToInbox = task.status !== "inbox";
  const canMarkReference = task.status !== "reference";

  let suffix = "";
  if (variant === "scheduled" && task.dueDate) {
    suffix = ` · ${formatDueDate(task.dueDate, { locale })}`;
  } else if (variant === "waiting" && task.blockerReason?.trim()) {
    const reason = task.blockerReason.trim();
    suffix = `: ${reason.length > 32 ? `${reason.slice(0, 32)}…` : reason}`;
  } else if (variant === "someday" && task.dueDate) {
    suffix = ` · ${formatDueDate(task.dueDate, { locale })}`;
  }

  function handleDoneToggle() {
    if (isDone) {
      patch({ status: "next", completedAt: null });
    } else {
      patch({ status: "done" });
    }
  }

  function handleMoveToInbox() {
    patch({
      status: "inbox",
      blockerReason: null,
      reviewAt: null,
      completedAt: null,
    });
  }

  function handleMoveToNext() {
    patch({
      status: "next",
      blockerReason: null,
      reviewAt: null,
      completedAt: null,
    });
  }

  function handleMarkReference() {
    patch({
      status: "reference",
      blockerReason: null,
      reviewAt: null,
      completedAt: null,
    });
  }

  const [waitingFor, setWaitingFor] = useState(task.blockerReason ?? "");
  const [waitingOpen, setWaitingOpen] = useState(false);

  useEffect(() => {
    if (!waitingOpen) {
      setWaitingFor(task.blockerReason ?? "");
    }
  }, [task.blockerReason, waitingOpen]);

  function saveWaiting() {
    const text = waitingFor.trim();
    if (!text) return;
    patch({
      status: "waiting",
      blockerReason: text,
      reviewAt: null,
      completedAt: null,
    });
    setWaitingOpen(false);
  }

  function clearWaiting() {
    setWaitingFor("");
    const next: Partial<Task> = { blockerReason: null };
    if (task.status === "waiting") next.status = "next";
    patch(next);
    setWaitingOpen(false);
  }

  // Picker edits accumulate as a draft and commit ONCE when the
  // popover closes — no sync push per adjustment.
  const [scheduleDate, setScheduleDate] = useState<Date | null>(
    () => toDateValue(task.dueDate),
  );
  const [scheduleRecurrence, setScheduleRecurrence] =
    useState<TaskRecurrence | null>(task.recurrence ?? null);
  const [scheduleOpen, setScheduleOpen] = useState(false);

  const scheduleDirtyRef = useRef(false);
  // Time-field edits flush from an unmount cleanup DURING the close
  // render — closure state in the close handler is a frame stale, so
  // drafts mirror into refs and the commit runs from the close effect.
  const scheduleDateRef = useRef<Date | null>(toDateValue(task.dueDate));
  const scheduleRecurrenceRef = useRef<TaskRecurrence | null>(
    task.recurrence ?? null,
  );
  const pendingScheduleCommitRef = useRef(false);
  const scheduleOpenRef = useRef(false);

  useEffect(() => {
    if (!scheduleOpen) {
      if (pendingScheduleCommitRef.current) {
        pendingScheduleCommitRef.current = false;
        commitSchedule(
          scheduleDateRef.current,
          scheduleRecurrenceRef.current,
        );
      }
      setScheduleDate(toDateValue(task.dueDate));
      setScheduleRecurrence(task.recurrence ?? null);
      scheduleDateRef.current = toDateValue(task.dueDate);
      scheduleRecurrenceRef.current = task.recurrence ?? null;
      scheduleDirtyRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.dueDate, task.recurrence, scheduleOpen]);

  // Explicit args (not closure state): the clear path commits in the
  // same event as its setState, where the closure still holds the old
  // draft.
  function commitSchedule(
    date: Date | null,
    recurrence: TaskRecurrence | null,
  ) {
    // Only user actions commit — open-then-dismiss must be a no-op.
    if (!scheduleDirtyRef.current) return;
    scheduleDirtyRef.current = false;
    const patchBody: Partial<Task> = {
      dueDate: date,
      recurrence: date === null ? null : recurrence,
    };
    if (
      date !== null &&
      task.status !== "done" &&
      task.status !== "archived"
    ) {
      patchBody.status = "next";
      patchBody.reviewAt = null;
    }
    patch(patchBody);
  }

  function handleScheduleOpenChange(nextOpen: boolean) {
    scheduleOpenRef.current = nextOpen;
    if (!nextOpen) pendingScheduleCommitRef.current = true;
    setScheduleOpen(nextOpen);
  }

  const [somedayDate, setSomedayDate] = useState<Date | null>(
    () => toDateValue(task.dueDate),
  );
  const [somedayOpen, setSomedayOpen] = useState(false);

  const somedayDirtyRef = useRef(false);
  const somedayDateRef = useRef<Date | null>(toDateValue(task.dueDate));
  const pendingSomedayCommitRef = useRef(false);
  const somedayOpenRef = useRef(false);

  useEffect(() => {
    if (!somedayOpen) {
      if (pendingSomedayCommitRef.current) {
        pendingSomedayCommitRef.current = false;
        commitSomeday(somedayDateRef.current);
      }
      setSomedayDate(toDateValue(task.dueDate));
      somedayDateRef.current = toDateValue(task.dueDate);
      somedayDirtyRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.dueDate, somedayOpen]);

  function commitSomeday(date: Date | null) {
    // Only user actions commit — open-then-dismiss must be a no-op.
    if (!somedayDirtyRef.current) return;
    somedayDirtyRef.current = false;
    patch({
      status: "someday",
      dueDate: date,
      recurrence: null,
      reviewAt: null,
      blockerReason: null,
      completedAt: null,
    });
  }

  function handleSomedayOpenChange(nextOpen: boolean) {
    somedayOpenRef.current = nextOpen;
    if (!nextOpen) pendingSomedayCommitRef.current = true;
    setSomedayOpen(nextOpen);
  }

  const { data: projects = [] } = useProjects();
  const [projectOpen, setProjectOpen] = useState(false);
  const [projectFilter, setProjectFilter] = useState("");
  const currentProject = projects.find((p) => p.id === task.projectId);
  const filteredProjects = projects.filter((p) =>
    p.name.toLowerCase().includes(projectFilter.trim().toLowerCase()),
  );

  function setProject(id: string | null) {
    // Mirror the task-detail-dialog meta picker: changing project
    // clears the section (sections belong to a specific project).
    patch({ projectId: id, sectionId: null });
    setProjectOpen(false);
    setProjectFilter("");
  }

  function handleArchive() {
    patch({ status: "archived" });
    onClose();
  }

  function handleDelete() {
    del.mutate(task.id);
    onClose();
  }

  function handleExportTask() {
    try {
      setCopied(false);
      // Before the agent directory loads, omit `owner` — the encoder's
      // own assigneeId-based default covers that case.
      setExportText(
        encodeTaskExport(
          task,
          stateAgents ? { owner: liaoranOwned ? "liaoran" : "user" } : {},
        ),
      );
    } catch {
      toast.error(t("task.automation.exportFailed"));
    }
  }

  async function handleCopyExport() {
    if (!exportText) return;
    if (await copyToClipboard(exportText)) {
      setCopied(true);
      return;
    }
    toast.error(t("task.automation.copyFailed"));
  }

  return (
    <div className="mx-6 mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card/30 px-3 py-2">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              aria-label={`${t(PILL_LABEL_KEYS[variant])}${suffix}`}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${PILL_TONE[variant]}`}
            />
          }
        >
          <Icon className="size-3.5" />
          {t(PILL_LABEL_KEYS[variant])}
          {suffix}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-44">
          <TaskStatusMenuItems
            status={task.status}
            onSelect={(nextStatus) => patch({ status: nextStatus })}
          />
        </DropdownMenuContent>
      </DropdownMenu>
      <span className="text-xs text-muted-foreground">→</span>
      <Popover open={projectOpen} onOpenChange={setProjectOpen}>
        <PopoverTrigger
          render={
            <button
              type="button"
              aria-label={
                currentProject ? currentProject.name : t("task.detail.noProject")
              }
              className={CHIP_BUTTON_CLASS}
            />
          }
        >
          <Folder className="size-3.5" />
          {currentProject ? currentProject.name : t("task.detail.noProject")}
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 p-2">
          <Input
            autoFocus
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            placeholder={t("task.detail.project")}
            className="mb-2 h-8 text-sm"
          />
          <button
            type="button"
            onClick={() => setProject(null)}
            className="w-full rounded px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-accent/40"
          >
            {t("task.detail.noProject")}
          </button>
          {filteredProjects.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setProject(p.id)}
              className={`w-full rounded px-2 py-1.5 text-left text-sm hover:bg-accent/40 ${
                p.id === task.projectId ? "text-primary" : "text-foreground"
              }`}
            >
              {p.name}
            </button>
          ))}
        </PopoverContent>
      </Popover>
      <Popover open={scheduleOpen} onOpenChange={handleScheduleOpenChange}>
        <PopoverTrigger
          render={
            <button
              type="button"
              aria-label={t("task.detail.scheduleFor")}
              className={CHIP_BUTTON_CLASS}
            />
          }
        >
          <Clock className="size-3.5" />
          {t("task.detail.scheduleFor")}…
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 p-3">
          <label className="mb-2 block text-xs text-muted-foreground">
            {t("task.detail.dueDate")}
          </label>
          <InlineCalendar
            value={scheduleDate}
            onChange={(next) => {
              scheduleDirtyRef.current = true;
              scheduleDateRef.current = next;
              // Late flush from the closing popup's time fields (it
              // stays mounted through the exit animation): commit
              // directly, the close commit has already run.
              if (!scheduleOpenRef.current) {
                commitSchedule(next, scheduleRecurrenceRef.current);
                return;
              }
              setScheduleDate(next);
              // Clearing is a one-tap action: commit and close now.
              if (next === null) {
                scheduleRecurrenceRef.current = null;
                commitSchedule(null, null);
                setScheduleOpen(false);
              }
            }}
            recurrence={scheduleRecurrence}
            onRecurrenceChange={(next) => {
              scheduleDirtyRef.current = true;
              scheduleRecurrenceRef.current = next;
              setScheduleRecurrence(next);
            }}
            todayLabel={t("common.today")}
            clearLabel={t("task.detail.waitingClear")}
          />
        </PopoverContent>
      </Popover>
      <Popover open={somedayOpen} onOpenChange={handleSomedayOpenChange}>
        <PopoverTrigger
          render={
            <button
              type="button"
              aria-label={t("task.detail.state.someday")}
              className={CHIP_BUTTON_CLASS}
            />
          }
        >
          <Moon className="size-3.5" />
          {t("task.detail.state.someday")}…
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 p-3">
          <label className="mb-2 block text-xs text-muted-foreground">
            {t("task.detail.reviewLater")}
          </label>
          <InlineCalendar
            value={somedayDate}
            onChange={(next) => {
              somedayDirtyRef.current = true;
              somedayDateRef.current = next;
              if (!somedayOpenRef.current) {
                commitSomeday(next);
                return;
              }
              setSomedayDate(next);
              // "No date" someday is a one-tap action: commit + close.
              if (next === null) {
                commitSomeday(null);
                setSomedayOpen(false);
              }
            }}
            todayLabel={t("common.today")}
            clearLabel={t("task.detail.state.someday")}
          />
        </PopoverContent>
      </Popover>
      <Popover open={waitingOpen} onOpenChange={setWaitingOpen}>
        <PopoverTrigger
          render={
            <button
              type="button"
              aria-label={t("task.detail.state.waiting")}
              className={CHIP_BUTTON_CLASS}
            />
          }
        >
          <Pause className="size-3.5" />
          {t("task.detail.state.waiting")}…
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 p-3">
          <label className="mb-1 block text-xs text-muted-foreground">
            {t("task.detail.waitingFor")}
          </label>
          <Input
            autoFocus
            value={waitingFor}
            onChange={(e) => setWaitingFor(e.target.value)}
            onKeyDown={(e) => {
              if (isImeComposing(e)) return;
              if (e.key === "Enter") {
                e.preventDefault();
                saveWaiting();
              }
            }}
            placeholder={t("task.detail.waitingForPlaceholder")}
            className="h-8 text-sm"
          />
          <div className="mt-2 flex gap-2">
            <Button size="xs" onClick={saveWaiting} disabled={!waitingFor.trim()}>
              {t("task.detail.waitingSave")}
            </Button>
            <Button size="xs" variant="ghost" onClick={clearWaiting}>
              {t("task.detail.waitingClear")}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      {!isClosed && (
        <button
          type="button"
          onClick={handleDoneToggle}
          className="inline-flex items-center gap-1.5 rounded-md border border-success-border-strong bg-success px-2.5 py-1 text-xs font-medium text-success-foreground hover:bg-success-hover"
        >
          <CheckCircle2 className="size-3.5" />
          {t("task.markDone")}
        </button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              aria-label={t("task.detail.moreActions")}
              className="inline-flex size-7 items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:bg-accent/40"
            />
          }
        >
          <MoreHorizontal className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56">
          {canMoveToNext && (
            <DropdownMenuItem onClick={handleMoveToNext}>
              <Play className="size-4" />
              {t("task.detail.state.next")}
            </DropdownMenuItem>
          )}
          {canMoveToInbox && (
            <DropdownMenuItem onClick={handleMoveToInbox}>
              <Inbox className="size-4" />
              {t("task.detail.state.inbox")}
            </DropdownMenuItem>
          )}
          {canMarkReference && (
            <DropdownMenuItem onClick={handleMarkReference}>
              <BookOpen className="size-4" />
              {t("task.detail.state.reference")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={handleExportTask}>
            <Copy className="size-4" />
            {t("task.automation.export")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {isArchived ? (
            <DropdownMenuItem onClick={handleDelete}>
              <Trash2 className="size-4" />
              {t("task.delete")}
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onClick={handleArchive}>
              <Archive className="size-4" />
              {t("task.archive")}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog
        open={exportText !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setExportText(null);
            setCopied(false);
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("task.automation.export")}</DialogTitle>
            <DialogDescription>
              {t("task.automation.exportHint")}
            </DialogDescription>
          </DialogHeader>
          <Textarea
            readOnly
            value={exportText ?? ""}
            aria-label={t("task.automation.export")}
            className="max-h-64 min-h-36 resize-none font-mono text-xs"
            onFocus={(event) => event.currentTarget.select()}
          />
          <DialogFooter>
            <Button type="button" onClick={() => void handleCopyExport()}>
              <Copy className="size-4" />
              {t(copied ? "task.automation.copied" : "task.automation.copy")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function BlockerBanner({
  task,
  patch,
}: {
  task: Task;
  patch: (body: Partial<Task>) => void;
}) {
  const { t } = useI18n();
  const [value, setValue] = useState(task.blockerReason ?? "");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setValue(task.blockerReason ?? "");
  }, [task.blockerReason]);

  // Auto-grow to fit the full reason with no scrollbar, driven from JS
  // rather than the field-sizing-content class alone — that CSS
  // property still isn't universal, and this makes the full text
  // visible on mount too, not just after the next keystroke.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);

  function commit() {
    const trimmed = value.trim();
    patch({ blockerReason: trimmed.length > 0 ? trimmed : null });
  }

  if (task.status !== "blocked") return null;

  return (
    <div className="mx-6 mt-2 rounded-lg border border-danger-border bg-danger px-3 py-2 text-sm text-danger-foreground">
      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide">
        {t("task.status.blocked")}
      </div>
      <Textarea
        ref={textareaRef}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (isImeComposing(e)) return;
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
            (e.target as HTMLTextAreaElement).blur();
          }
        }}
        placeholder={t("task.detail.blockerReasonPlaceholder")}
        rows={1}
        className="min-h-0 resize-none overflow-hidden border-danger-border bg-transparent px-2.5 py-1 text-xs text-danger-foreground focus-visible:ring-0"
      />
    </div>
  );
}
