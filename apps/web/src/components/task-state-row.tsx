import type { Task } from "@liaoran/shared";
import { useEffect, useState } from "react";
import {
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
  RotateCcw,
  Sparkles,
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
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useDeleteTask } from "@/hooks/use-tasks";
import { useAgents } from "@/hooks/use-agents";
import { useProjects } from "@/hooks/use-projects";
import { buildMarkDonePatch } from "@/lib/recurring-task";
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
  inbox: "border-slate-500/30 bg-slate-500/10 text-slate-300",
  next: "border-blue-500/30 bg-blue-500/10 text-blue-300",
  scheduled: "border-sky-500/30 bg-sky-500/10 text-sky-300",
  waiting: "border-violet-500/30 bg-violet-500/10 text-violet-300",
  in_progress: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  blocked: "border-red-500/30 bg-red-500/10 text-red-300",
  someday: "border-zinc-500/30 bg-zinc-500/10 text-zinc-300",
  reference: "border-slate-500/30 bg-slate-500/10 text-slate-300",
  done: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  archived: "border-zinc-700/40 bg-zinc-800/40 text-zinc-400",
};

const PILL_ICON: Record<TaskPillVariant, typeof Inbox> = {
  inbox: Inbox,
  next: Play,
  scheduled: Clock,
  waiting: Pause,
  in_progress: Sparkles,
  blocked: XCircle,
  someday: Moon,
  reference: BookOpen,
  done: CheckCircle2,
  archived: Archive,
};

function formatDueDate(value: Task["dueDate"]): string {
  if (!value) return "";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function toDateInputValue(value: Task["dueDate"]): string {
  if (!value) return "";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
}

function fromDateInputValue(value: string): Date | null {
  if (!value) return null;
  const d = new Date(`${value}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function TaskStateRow({
  task,
  patch,
  onClose,
}: {
  task: Task;
  patch: (body: Partial<Task>) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const del = useDeleteTask();
  const variant = getTaskPillVariant(task);
  const Icon = PILL_ICON[variant];
  const isDone = task.status === "done";
  const isArchived = task.status === "archived";

  let suffix = "";
  if (variant === "scheduled" && task.dueDate) {
    suffix = ` · ${formatDueDate(task.dueDate)}`;
  } else if (variant === "waiting" && task.blockerReason?.trim()) {
    const reason = task.blockerReason.trim();
    suffix = `: ${reason.length > 32 ? `${reason.slice(0, 32)}…` : reason}`;
  } else if (variant === "someday" && task.reviewAt) {
    suffix = ` · ${formatDueDate(task.reviewAt)}`;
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

  const [scheduleDate, setScheduleDate] = useState(toDateInputValue(task.dueDate));
  const [scheduleOpen, setScheduleOpen] = useState(false);

  useEffect(() => {
    if (!scheduleOpen) {
      setScheduleDate(toDateInputValue(task.dueDate));
    }
  }, [task.dueDate, scheduleOpen]);

  function clearSchedule() {
    setScheduleDate("");
    patch({ dueDate: null });
    setScheduleOpen(false);
  }

  const [reviewDate, setReviewDate] = useState(toDateInputValue(task.reviewAt));
  const [somedayOpen, setSomedayOpen] = useState(false);

  useEffect(() => {
    if (!somedayOpen) {
      setReviewDate(toDateInputValue(task.reviewAt));
    }
  }, [task.reviewAt, somedayOpen]);

  function somedayNoReminder() {
    setReviewDate("");
    patch({
      status: "someday",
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
      <span
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${PILL_TONE[variant]}`}
      >
        <Icon className="h-3.5 w-3.5" />
        {t(PILL_LABEL_KEYS[variant])}
        {suffix}
      </span>
      <span className="text-xs text-muted-foreground">→</span>
      <Popover open={projectOpen} onOpenChange={setProjectOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent/40"
          >
            <Folder className="h-3.5 w-3.5" />
            {currentProject ? currentProject.name : t("task.detail.noProject")}
          </button>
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
        <PopoverTrigger asChild>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent/40"
          >
            <Clock className="h-3.5 w-3.5" />
            {t("task.detail.scheduleFor")}…
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 p-3">
          <label className="mb-2 block text-xs text-muted-foreground">
            {t("task.detail.dueDate")}
          </label>
          <InlineCalendar
            value={scheduleDate || null}
            onChange={(next) => {
              if (next === null) {
                clearSchedule();
              } else {
                setScheduleDate(next);
                // Save with the just-clicked value (state hasn't flushed yet).
                const d = fromDateInputValue(next);
                if (!d) return;
                const patchBody: Partial<Task> = { dueDate: d };
                if (task.status !== "done" && task.status !== "archived") {
                  patchBody.status = "next";
                  patchBody.reviewAt = null;
                }
                patch(patchBody);
                setScheduleOpen(false);
              }
            }}
            todayLabel={t("common.today")}
            clearLabel={t("task.detail.waitingClear")}
          />
        </PopoverContent>
      </Popover>
      <Popover open={somedayOpen} onOpenChange={setSomedayOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent/40"
          >
            <Moon className="h-3.5 w-3.5" />
            {t("task.detail.state.someday")}…
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 p-3">
          <label className="mb-2 block text-xs text-muted-foreground">
            {t("task.detail.reviewLater")}
          </label>
          <InlineCalendar
            value={reviewDate || null}
            onChange={(next) => {
              if (next === null) {
                somedayNoReminder();
              } else {
                setReviewDate(next);
                const d = fromDateInputValue(next);
                patch({
                  status: "someday",
                  reviewAt: d,
                  blockerReason: null,
                  completedAt: null,
                });
                setSomedayOpen(false);
              }
            }}
            todayLabel={t("common.today")}
            clearLabel={t("task.detail.state.someday")}
          />
        </PopoverContent>
      </Popover>
      <Popover open={waitingOpen} onOpenChange={setWaitingOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent/40"
          >
            <Pause className="h-3.5 w-3.5" />
            {t("task.detail.state.waiting")}…
          </button>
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
      <button
        type="button"
        onClick={handleDoneToggle}
        className={
          isDone
            ? "inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent/40"
            : "inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
        }
      >
        {isDone ? (
          <>
            <RotateCcw className="h-3.5 w-3.5" />
            {t("task.markUndone")}
          </>
        ) : (
          <>
            <CheckCircle2 className="h-3.5 w-3.5" />
            {t("task.markDone")}
          </>
        )}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t("task.detail.moreActions")}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:bg-accent/40"
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56">
          <DropdownMenuItem onClick={handleMoveToInbox}>
            <Inbox className="h-4 w-4" />
            {t("task.detail.state.inbox")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={handleMarkReference}>
            <BookOpen className="h-4 w-4" />
            {t("task.detail.state.reference")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {isArchived ? (
            <DropdownMenuItem onClick={handleDelete}>
              <Trash2 className="h-4 w-4" />
              {t("task.delete")}
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onClick={handleArchive}>
              <Archive className="h-4 w-4" />
              {t("task.archive")}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <div className="ml-auto">
      <Popover open={assigneeOpen} onOpenChange={setAssigneeOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent/40"
          >
            <User className="h-3.5 w-3.5" />
            {assignee ? assignee.name : t("task.detail.none")}
          </button>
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
    <div className="mx-6 mt-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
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
        className="h-7 border-red-500/30 bg-transparent text-xs text-red-200"
      />
    </div>
  );
}
