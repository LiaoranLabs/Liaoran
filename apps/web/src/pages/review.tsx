import type { Project, Task } from "@liaoran/shared";
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FolderKanban,
  Hourglass,
  Inbox,
  Loader2,
  Sparkles,
  Trophy,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { TaskDetailDialog } from "@/components/task-detail-dialog";
import { TaskItem } from "@/components/task-item";
import { useProjects } from "@/hooks/use-projects";
import { useStartReviewRun, useLastReviewRun } from "@/hooks/use-review";
import { useAskAI, useProcessInbox, useTasks } from "@/hooks/use-tasks";
import { useCurrentUser } from "@/hooks/use-users";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { TranslationKey } from "@/locales/schema";
import { useUiStore } from "@/stores/ui";

const STALE_INBOX_DAYS = 7;
const STUCK_WAITING_DAYS = 14;
const UPCOMING_DAYS = 7;
const WIN_LOOKBACK_DAYS = 7;
const ROW_PREVIEW_LIMIT = 5;
const DAY_MS = 24 * 60 * 60 * 1000;
const REVIEW_OVERDUE_THRESHOLD_MS = 7 * DAY_MS;

type Severity = "danger" | "warn" | "neutral" | "good";

const SEVERITY_BADGE: Record<Severity, string> = {
  danger: "border-red-500/30 bg-red-500/10 text-red-300",
  warn: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  neutral: "border-border bg-muted/40 text-muted-foreground",
  good: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
};

const SEVERITY_ICON_TONE: Record<Severity, string> = {
  danger: "text-red-300",
  warn: "text-amber-300",
  neutral: "text-muted-foreground",
  good: "text-emerald-300",
};

function interp(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k) =>
    k in vars ? String(vars[k]) : `{${k}}`,
  );
}

function fmtRelative(date: Date): string {
  const diffMs = Date.now() - date.getTime();
  const minutes = Math.round(diffMs / 60_000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  return `${days}d`;
}

function isOpen(task: Pick<Task, "status">): boolean {
  return task.status !== "done" && task.status !== "archived";
}

interface DiagnosticResult {
  staleCaptures: Task[];
  overdue: Task[];
  stuckWaiting: Task[];
  stalledProjects: Project[];
  upcoming: Task[];
  wins: Task[];
}

function computeDiagnostics(
  tasks: Task[],
  projects: Project[],
  now: Date,
): DiagnosticResult {
  const nowMs = now.getTime();
  const staleCutoff = nowMs - STALE_INBOX_DAYS * DAY_MS;
  const stuckCutoff = nowMs - STUCK_WAITING_DAYS * DAY_MS;
  const upcomingCutoff = nowMs + UPCOMING_DAYS * DAY_MS;
  const winCutoff = nowMs - WIN_LOOKBACK_DAYS * DAY_MS;

  const staleCaptures: Task[] = [];
  const overdue: Task[] = [];
  const stuckWaiting: Task[] = [];
  const upcoming: Task[] = [];
  const wins: Task[] = [];

  // Per-project counter for "has next action" — counts only `next` tasks
  // that are themselves open (not done/archived).
  const projectNextCounts = new Map<string, number>();
  // Track which projects have any open tasks at all, so a project with zero
  // tasks doesn't get flagged as "stalled" — it's just empty.
  const projectOpenCounts = new Map<string, number>();

  for (const task of tasks) {
    const created = task.createdAt instanceof Date ? task.createdAt : new Date(task.createdAt);
    const updated = task.updatedAt instanceof Date ? task.updatedAt : new Date(task.updatedAt);
    const due = task.dueDate
      ? task.dueDate instanceof Date
        ? task.dueDate
        : new Date(task.dueDate)
      : null;

    if (task.status === "inbox" && created.getTime() < staleCutoff) {
      staleCaptures.push(task);
    }

    if (isOpen(task) && due && due.getTime() < nowMs) {
      overdue.push(task);
    }

    if (task.status === "waiting" && updated.getTime() < stuckCutoff) {
      stuckWaiting.push(task);
    }

    if (
      isOpen(task) &&
      due &&
      due.getTime() >= nowMs &&
      due.getTime() <= upcomingCutoff
    ) {
      upcoming.push(task);
    }

    if (task.status === "done") {
      const completed = task.completedAt
        ? task.completedAt instanceof Date
          ? task.completedAt
          : new Date(task.completedAt)
        : updated;
      if (completed.getTime() >= winCutoff) {
        wins.push(task);
      }
    }

    if (task.projectId && isOpen(task)) {
      projectOpenCounts.set(
        task.projectId,
        (projectOpenCounts.get(task.projectId) ?? 0) + 1,
      );
      if (task.status === "next") {
        projectNextCounts.set(
          task.projectId,
          (projectNextCounts.get(task.projectId) ?? 0) + 1,
        );
      }
    }
  }

  // Newest-first feels right for wins (recent celebration), oldest-first
  // feels right for stale/overdue/stuck (most-rotten on top).
  staleCaptures.sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));
  overdue.sort(
    (a, b) => +new Date(a.dueDate ?? 0) - +new Date(b.dueDate ?? 0),
  );
  stuckWaiting.sort((a, b) => +new Date(a.updatedAt) - +new Date(b.updatedAt));
  upcoming.sort(
    (a, b) => +new Date(a.dueDate ?? 0) - +new Date(b.dueDate ?? 0),
  );
  wins.sort(
    (a, b) =>
      +new Date(b.completedAt ?? b.updatedAt) -
      +new Date(a.completedAt ?? a.updatedAt),
  );

  const stalledProjects = projects.filter((p) => {
    if (p.status !== "active") return false;
    if ((projectOpenCounts.get(p.id) ?? 0) === 0) return false;
    return (projectNextCounts.get(p.id) ?? 0) === 0;
  });

  return {
    staleCaptures,
    overdue,
    stuckWaiting,
    stalledProjects,
    upcoming,
    wins,
  };
}

interface SectionShellProps {
  icon: LucideIcon;
  titleKey: TranslationKey;
  bodyKey: TranslationKey;
  emptyKey: TranslationKey;
  count: number;
  severity: Severity;
  /** When count > 0, render the inline list. Section is collapsible. */
  children?: React.ReactNode;
  /** Optional bulk-action button rendered in the section header (e.g. "Clarify with Liaoran"). */
  headerAction?: React.ReactNode;
  defaultExpanded?: boolean;
}

function SectionShell({
  icon: Icon,
  titleKey,
  bodyKey,
  emptyKey,
  count,
  severity,
  children,
  headerAction,
  defaultExpanded = true,
}: SectionShellProps) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const isClean = count === 0;
  const expandable = count > 0;

  return (
    <section
      className={cn(
        "rounded-xl border bg-card/30 transition-colors",
        isClean ? "border-border" : "border-border",
      )}
    >
      <button
        type="button"
        onClick={() => expandable && setExpanded((v) => !v)}
        disabled={!expandable}
        aria-expanded={expandable ? expanded : undefined}
        className={cn(
          "flex w-full items-start gap-3 px-4 py-3 text-left",
          expandable && "hover:bg-accent/20",
        )}
      >
        <Icon
          className={cn(
            "mt-0.5 h-4 w-4 shrink-0",
            isClean ? "text-muted-foreground" : SEVERITY_ICON_TONE[severity],
          )}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">{t(titleKey)}</h2>
            <span
              className={cn(
                "inline-flex min-w-5 items-center justify-center rounded-full border px-1.5 text-[10px] font-semibold leading-4",
                isClean ? SEVERITY_BADGE.good : SEVERITY_BADGE[severity],
              )}
            >
              {isClean ? <CheckCircle2 className="h-3 w-3" /> : count}
            </span>
          </div>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            {isClean ? t(emptyKey) : t(bodyKey)}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2" onClick={(e) => e.stopPropagation()}>
          {!isClean && headerAction}
          {expandable && (
            <span className="text-muted-foreground">
              {expanded ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronRight className="h-4 w-4" />
              )}
            </span>
          )}
        </div>
      </button>
      {expandable && expanded && (
        <div className="border-t border-border/60 px-4 py-3">{children}</div>
      )}
    </section>
  );
}

interface TaskRowsProps {
  tasks: Task[];
  /** Optional per-row trailing slot (e.g. "Ask Liaoran" button for stuck waiting). */
  rightSlot?: (task: Task) => React.ReactNode;
}

function TaskRows({ tasks, rightSlot }: TaskRowsProps) {
  const { t } = useI18n();
  const [expandedAll, setExpandedAll] = useState(false);
  const visible =
    expandedAll || tasks.length <= ROW_PREVIEW_LIMIT
      ? tasks
      : tasks.slice(0, ROW_PREVIEW_LIMIT);
  const overflow = tasks.length - ROW_PREVIEW_LIMIT;

  return (
    <div className="flex flex-col gap-2">
      {visible.map((task) => (
        <div key={task.id} className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <TaskItem task={task} />
          </div>
          {rightSlot && <div className="shrink-0">{rightSlot(task)}</div>}
        </div>
      ))}
      {overflow > 0 && (
        <button
          type="button"
          onClick={() => setExpandedAll((v) => !v)}
          className="self-start text-xs text-muted-foreground hover:text-foreground"
        >
          {expandedAll
            ? t("review.show.less")
            : interp(t("review.show.more"), { count: tasks.length })}
        </button>
      )}
    </div>
  );
}

function StalledProjectRows({ projects }: { projects: Project[] }) {
  const { t } = useI18n();
  const [expandedAll, setExpandedAll] = useState(false);
  const visible =
    expandedAll || projects.length <= ROW_PREVIEW_LIMIT
      ? projects
      : projects.slice(0, ROW_PREVIEW_LIMIT);
  const overflow = projects.length - ROW_PREVIEW_LIMIT;

  return (
    <div className="flex flex-col gap-2">
      {visible.map((project) => (
        <div
          key={project.id}
          className="flex items-center gap-3 rounded-md border border-border bg-background px-3 py-2.5"
        >
          <FolderKanban className="h-4 w-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{project.name}</div>
            {project.description && (
              <div className="mt-0.5 truncate text-xs text-muted-foreground">
                {project.description}
              </div>
            )}
          </div>
          <Button asChild size="sm" variant="secondary">
            <Link to={`/projects/${project.id}`}>
              {t("review.section.stalledProjects.openCta")}
              <ArrowRight className="h-3 w-3" />
            </Link>
          </Button>
        </div>
      ))}
      {overflow > 0 && (
        <button
          type="button"
          onClick={() => setExpandedAll((v) => !v)}
          className="self-start text-xs text-muted-foreground hover:text-foreground"
        >
          {expandedAll
            ? t("review.show.less")
            : interp(t("review.show.more"), { count: projects.length })}
        </button>
      )}
    </div>
  );
}

interface ReviewCompleteStateProps {
  lastReviewedAt: Date;
  now: Date;
  tasks: Task[];
  expanded: boolean;
  onToggleExpanded: () => void;
}

function ReviewCompleteState({
  lastReviewedAt,
  now,
  tasks,
  expanded,
  onToggleExpanded,
}: ReviewCompleteStateProps) {
  const { t } = useI18n();
  const reviewedMs = lastReviewedAt.getTime();
  // 7-day cadence — same window the emerald pill uses. After this, the page
  // reverts to the diagnostic dashboard automatically (recentlyReviewed === false).
  const nextReviewMs = reviewedMs + 7 * DAY_MS;
  const dayDelta = Math.round((nextReviewMs - now.getTime()) / DAY_MS);
  const isOverdue = dayDelta < 0;
  const overdueDays = Math.abs(dayDelta);

  const completedSinceReview = tasks.filter((task) => {
    if (task.status !== "done") return false;
    const stamp = task.completedAt
      ? task.completedAt instanceof Date
        ? task.completedAt
        : new Date(task.completedAt)
      : task.updatedAt instanceof Date
      ? task.updatedAt
      : new Date(task.updatedAt);
    return stamp.getTime() >= reviewedMs;
  }).length;

  const capturedSinceReview = tasks.filter((task) => {
    const stamp = task.createdAt instanceof Date ? task.createdAt : new Date(task.createdAt);
    return stamp.getTime() >= reviewedMs;
  }).length;

  const hasDelta = completedSinceReview > 0 || capturedSinceReview > 0;

  let nextLabel: string;
  if (isOverdue) {
    nextLabel =
      overdueDays === 1
        ? t("review.complete.nextOverdue.one")
        : interp(t("review.complete.nextOverdue.many"), { days: overdueDays });
  } else if (dayDelta === 0) {
    nextLabel = t("review.complete.nextIn.zero");
  } else if (dayDelta === 1) {
    nextLabel = t("review.complete.nextIn.one");
  } else {
    nextLabel = interp(t("review.complete.nextIn.many"), { days: dayDelta });
  }

  return (
    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-6 py-8">
      <div className="flex flex-col items-start gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-4">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-300">
            <CheckCircle2 className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold">{t("review.complete.title")}</h2>
            <p className="mt-1 max-w-xl text-sm leading-6 text-muted-foreground">
              {interp(t("review.complete.subtitle"), {
                time: fmtRelative(lastReviewedAt),
              })}
            </p>
            <p
              className={cn(
                "mt-2 text-xs",
                isOverdue ? "text-amber-300" : "text-muted-foreground",
              )}
            >
              {nextLabel}
            </p>
          </div>
        </div>
        <Button asChild size="sm">
          <Link to="/today">
            {t("review.complete.openTodayCta")}
            <ArrowRight className="h-3 w-3" />
          </Link>
        </Button>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-emerald-500/15 pt-4 text-xs text-muted-foreground">
        <span className="font-medium text-foreground/80">
          {t("review.complete.delta.label")}
        </span>
        {hasDelta ? (
          <>
            {completedSinceReview > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-emerald-300">
                <CheckCircle2 className="h-3 w-3" />
                {interp(t("review.complete.delta.completed"), {
                  count: completedSinceReview,
                })}
              </span>
            )}
            {capturedSinceReview > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-primary">
                <Inbox className="h-3 w-3" />
                {interp(t("review.complete.delta.captured"), {
                  count: capturedSinceReview,
                })}
              </span>
            )}
          </>
        ) : (
          <span>{t("review.complete.delta.empty")}</span>
        )}
      </div>

      <button
        type="button"
        onClick={onToggleExpanded}
        className="mt-4 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
      >
        {expanded ? (
          <ChevronDown className="h-3 w-3" />
        ) : (
          <ChevronRight className="h-3 w-3" />
        )}
        {expanded
          ? t("review.complete.hideDashboard")
          : t("review.complete.showDashboard")}
      </button>
    </div>
  );
}

function AskLiaoranButton({ taskId }: { taskId: string }) {
  const { t } = useI18n();
  const ask = useAskAI();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);

  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      disabled={ask.isPending}
      onClick={(e) => {
        e.stopPropagation();
        ask.mutate(taskId, {
          onSuccess: (result) => {
            openAgentTerminal(result.agentTaskId);
          },
        });
      }}
    >
      {ask.isPending ? (
        <Loader2 className="h-3 w-3 animate-spin" />
      ) : (
        <Sparkles className="h-3 w-3" />
      )}
      {t("review.section.stuckWaiting.askLiaoran")}
    </Button>
  );
}

export default function ReviewPage() {
  const { t } = useI18n();
  const { data: tasks = [], isLoading: tasksLoading } = useTasks({
    includeArchived: true,
  });
  const { data: projects = [], isLoading: projectsLoading } = useProjects();
  const isLoading = tasksLoading || projectsLoading;

  const [now, setNow] = useState(() => new Date());
  // Refresh `now` once per minute so date-based diagnostics stay live without
  // forcing a refetch.
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const diagnostics = useMemo(
    () => computeDiagnostics(tasks, projects, now),
    [tasks, projects, now],
  );

  const attentionCount =
    diagnostics.staleCaptures.length +
    diagnostics.overdue.length +
    diagnostics.stuckWaiting.length +
    diagnostics.stalledProjects.length;

  const { data: currentUser } = useCurrentUser();
  const lastReviewedAt = useMemo(
    () => (currentUser?.lastReviewedAt ? new Date(currentUser.lastReviewedAt) : null),
    [currentUser?.lastReviewedAt],
  );
  // Treat a click as "recent" for 7 days — matches the weekly cadence the
  // page is selling. After that the button reverts to its primary CTA so the
  // user is nudged to review again.
  const recentlyReviewed =
    lastReviewedAt !== null &&
    now.getTime() - lastReviewedAt.getTime() <= REVIEW_OVERDUE_THRESHOLD_MS;

  const isOverdue =
    lastReviewedAt !== null &&
    now.getTime() - lastReviewedAt.getTime() > REVIEW_OVERDUE_THRESHOLD_MS;
  const isFirstRun = lastReviewedAt === null;

  const processInbox = useProcessInbox();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);

  const handleClarifyInbox = useCallback(() => {
    processInbox.mutate(undefined, {
      onSuccess: (result) => {
        openAgentTerminal(result.agentTaskId);
      },
    });
  }, [processInbox, openAgentTerminal]);

  const startReview = useStartReviewRun();
  const { data: lastReviewRun } = useLastReviewRun();
  const isReviewRunning =
    lastReviewRun?.status === "pending" || lastReviewRun?.status === "running";

  const handleStartReview = useCallback(() => {
    startReview.mutate(undefined, {
      onSuccess: (result) => {
        openAgentTerminal(result.agentTaskId);
      },
      onError: (err) => {
        // 409 surfaces as a normal error. The error body might have an
        // existing run id, but the api client doesn't expose response
        // bodies on errors — fall through with a toast. The
        // running-state bar (Task 13) will pick up the inflight run via
        // useLastReviewRun, so the user still sees something happening.
        toast.error(err.message ?? "Failed to start review");
      },
    });
  }, [startReview, openAgentTerminal]);

  // Lets the user peek at the diagnostic dashboard while still in the
  // post-review "complete" state.
  const [showDashboardWhenComplete, setShowDashboardWhenComplete] = useState(false);

  const showDashboard = !recentlyReviewed || showDashboardWhenComplete;

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-border px-6 py-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h1 className="text-xl font-semibold">{t("review.title")}</h1>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              {t("review.subtitle")}
            </p>
          </div>
          {!(isOverdue || isFirstRun) && !isReviewRunning && (
            <div className="flex shrink-0 flex-col items-start gap-1 lg:items-end">
              {lastReviewedAt && (
                <span className="text-xs text-muted-foreground">
                  {interp(t("review.lastReviewed.recent"), {
                    time: fmtRelative(lastReviewedAt),
                  })}
                </span>
              )}
              <Button
                type="button"
                size="sm"
                onClick={handleStartReview}
                disabled={startReview.isPending || isReviewRunning}
                className="bg-emerald-600 text-white hover:bg-emerald-600/90"
              >
                {startReview.isPending ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Sparkles className="h-3 w-3" />
                )}
                {t("review.runReview")}
              </Button>
            </div>
          )}
        </div>
        {!recentlyReviewed && (
          <div className="mt-3 flex items-center gap-2">
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs",
                attentionCount === 0
                  ? SEVERITY_BADGE.good
                  : attentionCount > 5
                  ? SEVERITY_BADGE.danger
                  : SEVERITY_BADGE.warn,
              )}
            >
              {attentionCount === 0 ? (
                <CheckCircle2 className="h-3 w-3" />
              ) : (
                <AlertTriangle className="h-3 w-3" />
              )}
              {attentionCount === 0
                ? t("review.attention.zero")
                : interp(t("review.attention.some"), { count: attentionCount })}
            </span>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-6 py-4">
        {(isOverdue || isFirstRun) && !isReviewRunning && (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-4 py-3">
            <div className="flex items-start gap-3">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
              <div>
                <p className="text-sm font-medium text-foreground">
                  {isFirstRun
                    ? t("review.banner.firstRun")
                    : interp(t("review.banner.overdue"), {
                        time: fmtRelative(lastReviewedAt!),
                      })}
                </p>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              onClick={handleStartReview}
              disabled={startReview.isPending || isReviewRunning}
              className="bg-emerald-600 text-white hover:bg-emerald-600/90"
            >
              {startReview.isPending ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Sparkles className="h-3 w-3" />
              )}
              {t("review.runReview")}
            </Button>
          </div>
        )}
        {isReviewRunning && lastReviewRun && (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3">
            <div className="flex items-center gap-2 text-sm font-medium">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              {t("review.running.title")}
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => openAgentTerminal(lastReviewRun.id)}
            >
              {t("review.running.cta")}
              <ArrowRight className="ml-1 h-3 w-3" />
            </Button>
          </div>
        )}
        {isLoading ? (
          <div className="text-sm text-muted-foreground">{t("common.loading")}</div>
        ) : (
          <div className="flex flex-col gap-4">
            {recentlyReviewed && lastReviewedAt && (
              <ReviewCompleteState
                lastReviewedAt={lastReviewedAt}
                now={now}
                tasks={tasks}
                expanded={showDashboardWhenComplete}
                onToggleExpanded={() => setShowDashboardWhenComplete((v) => !v)}
              />
            )}
            {showDashboard && (
            <div
              className={cn(
                "flex flex-col gap-3",
                isReviewRunning && "opacity-60 pointer-events-none",
              )}
            >
            <SectionShell
              icon={Inbox}
              titleKey="review.section.staleCaptures.title"
              bodyKey="review.section.staleCaptures.body"
              emptyKey="review.section.staleCaptures.empty"
              count={diagnostics.staleCaptures.length}
              severity="warn"
              headerAction={
                <Button
                  type="button"
                  size="sm"
                  onClick={handleClarifyInbox}
                  disabled={processInbox.isPending}
                >
                  {processInbox.isPending ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Sparkles className="h-3 w-3" />
                  )}
                  {t("review.section.staleCaptures.cta")}
                </Button>
              }
            >
              <TaskRows tasks={diagnostics.staleCaptures} />
            </SectionShell>

            <SectionShell
              icon={AlertTriangle}
              titleKey="review.section.overdue.title"
              bodyKey="review.section.overdue.body"
              emptyKey="review.section.overdue.empty"
              count={diagnostics.overdue.length}
              severity="danger"
            >
              <TaskRows tasks={diagnostics.overdue} />
            </SectionShell>

            <SectionShell
              icon={Hourglass}
              titleKey="review.section.stuckWaiting.title"
              bodyKey="review.section.stuckWaiting.body"
              emptyKey="review.section.stuckWaiting.empty"
              count={diagnostics.stuckWaiting.length}
              severity="warn"
            >
              <TaskRows
                tasks={diagnostics.stuckWaiting}
                rightSlot={(task) => <AskLiaoranButton taskId={task.id} />}
              />
            </SectionShell>

            <SectionShell
              icon={FolderKanban}
              titleKey="review.section.stalledProjects.title"
              bodyKey="review.section.stalledProjects.body"
              emptyKey="review.section.stalledProjects.empty"
              count={diagnostics.stalledProjects.length}
              severity="warn"
            >
              <StalledProjectRows projects={diagnostics.stalledProjects} />
            </SectionShell>

            <SectionShell
              icon={CalendarClock}
              titleKey="review.section.upcoming.title"
              bodyKey="review.section.upcoming.body"
              emptyKey="review.section.upcoming.empty"
              count={diagnostics.upcoming.length}
              severity="neutral"
              defaultExpanded={false}
            >
              <TaskRows tasks={diagnostics.upcoming} />
            </SectionShell>

            <SectionShell
              icon={Trophy}
              titleKey="review.section.wins.title"
              bodyKey="review.section.wins.body"
              emptyKey="review.section.wins.empty"
              count={diagnostics.wins.length}
              severity="good"
              defaultExpanded={false}
            >
              <TaskRows tasks={diagnostics.wins} />
            </SectionShell>
            </div>
            )}
          </div>
        )}
      </div>
      <TaskDetailDialog />
    </div>
  );
}
