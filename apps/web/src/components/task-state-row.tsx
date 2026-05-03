import type { Task } from "@liaoran/shared";
import {
  Archive,
  BookOpen,
  CheckCircle2,
  Clock,
  Inbox,
  Moon,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  XCircle,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { TranslationKey } from "@/locales/schema";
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

export function TaskStateRow({
  task,
  patch,
}: {
  task: Task;
  patch: (body: Partial<Task>) => void;
}) {
  const { t } = useI18n();
  const variant = getTaskPillVariant(task);
  const Icon = PILL_ICON[variant];
  const isDone = task.status === "done";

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
      patch({ status: "done" });
    }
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
      <button
        type="button"
        onClick={handleDoneToggle}
        className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent/40"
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
    </div>
  );
}
