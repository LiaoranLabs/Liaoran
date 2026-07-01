import type { Task } from "@liaoran/shared";
import { useEffect, useState } from "react";
import {
  LoaderCircle,
  Archive,
  BookOpen,
  CheckCircle2,
  Clock,
  Folder,
  Inbox,
  Moon,
  MoreHorizontal,
  Pause,
  Play,
  Trash2,
  User,
  XCircle,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { isImeComposing } from "@/lib/keyboard";
import type { TranslationKey } from "@/locales/schema";
import { Button } from "@/components/ui/button";
import { InlineCalendar } from "@/components/ui/inline-calendar";
import { Input } from "@/components/ui/input";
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
import { useAgents } from "@/hooks/use-agents";
import { useProjects } from "@/hooks/use-projects";
import { buildMarkDonePatch } from "@/lib/recurring-task";
import { formatDueDate } from "@/lib/task-due";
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

const PILL_ICON: Record<TaskPillVariant, typeof Inbox> = {
  inbox: Inbox,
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
}) {
  const { t, locale } = useI18n();
  const del = useDeleteTask();
  const variant = getTaskPillVariant(task);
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
      // Recurring tasks bump to the next occurrence instead of
      // actually completing — same shape the server will return, so
      // the optimistic UI doesn't flash through `done` first.
      patch(buildMarkDonePatch(task));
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

  const [scheduleDate, setScheduleDate] = useState<Date | null>(
    () => toDateValue(task.dueDate),
  );
  const [scheduleOpen, setScheduleOpen] = useState(false);

  useEffect(() => {
    if (!scheduleOpen) {
      setScheduleDate(toDateValue(task.dueDate));
    }
  }, [task.dueDate, scheduleOpen]);

  function clearSchedule() {
    setScheduleDate(null);
    patch({ dueDate: null, recurrence: null });
    setScheduleOpen(false);
  }

  const [somedayDate, setSomedayDate] = useState<Date | null>(
    () => toDateValue(task.dueDate),
  );
  const [somedayOpen, setSomedayOpen] = useState(false);

  useEffect(() => {
    if (!somedayOpen) {
      setSomedayDate(toDateValue(task.dueDate));
    }
  }, [task.dueDate, somedayOpen]);

  function somedayNoReminder() {
    setSomedayDate(null);
    patch({
      status: "someday",
      dueDate: null,
      recurrence: null,
      reviewAt: null,
      blockerReason: null,
      completedAt: null,
    });
    setSomedayOpen(false);
  }

  const { data: agents = [] } = useAgents();
  const [assigneeOpen, setAssigneeOpen] = useState(false);
  const [assigneeFilter, setAssigneeFilter] = useState("");
  const assignee = agents.find((a) => a.id === task.assigneeId);
  const filteredAgents = agents.filter((a) =>
    a.name.toLowerCase().includes(assigneeFilter.trim().toLowerCase()),
  );

  function setAssignee(id: string | null) {
    patch({ assigneeId: id });
    setAssigneeOpen(false);
    setAssigneeFilter("");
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
      <Popover open={scheduleOpen} onOpenChange={setScheduleOpen}>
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
              if (next === null) {
                clearSchedule();
                return;
              }
              setScheduleDate(next);
              const patchBody: Partial<Task> = { dueDate: next };
              if (task.status !== "done" && task.status !== "archived") {
                patchBody.status = "next";
                patchBody.reviewAt = null;
              }
              patch(patchBody);
            }}
            recurrence={task.recurrence?.rule ?? null}
            onRecurrenceChange={(rule) =>
              patch({
                recurrence:
                  rule === null ? null : { rule, strategy: "fluid" },
              })
            }
            todayLabel={t("common.today")}
            clearLabel={t("task.detail.waitingClear")}
          />
        </PopoverContent>
      </Popover>
      <Popover open={somedayOpen} onOpenChange={setSomedayOpen}>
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
              if (next === null) {
                somedayNoReminder();
                return;
              }
              setSomedayDate(next);
              patch({
                status: "someday",
                dueDate: next,
                recurrence: null,
                reviewAt: null,
                blockerReason: null,
                completedAt: null,
              });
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
      <div className="ml-auto">
      <Popover open={assigneeOpen} onOpenChange={setAssigneeOpen}>
        <PopoverTrigger
          render={
            <button
              type="button"
              aria-label={assignee ? assignee.name : t("task.detail.assignee")}
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent/40"
            />
          }
        >
          <User className="size-3.5" />
          {assignee ? assignee.name : t("task.detail.none")}
        </PopoverTrigger>
        <PopoverContent align="end" className="w-64 p-2">
          <Input
            autoFocus
            value={assigneeFilter}
            onChange={(e) => setAssigneeFilter(e.target.value)}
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
      </div>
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

  useEffect(() => {
    setValue(task.blockerReason ?? "");
  }, [task.blockerReason]);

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
      <Input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (isImeComposing(e)) return;
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
            (e.target as HTMLInputElement).blur();
          }
        }}
        placeholder={t("task.detail.blockerReasonPlaceholder")}
        className="h-7 border-danger-border bg-transparent text-xs text-danger-foreground"
      />
    </div>
  );
}
