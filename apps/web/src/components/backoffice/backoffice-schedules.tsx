import {
  formatLocalDateTime,
  ScheduleCategorySchema,
  type BackofficeScheduleActionRequest,
  type BackofficeSchedulesQuery,
  type BackofficeSchedulesResponse,
  type ScheduleCategory,
  type ScheduleEvent,
  type TranslationKey,
} from "@liaoran/shared";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useBackofficeScheduleAction,
  useBackofficeSchedules,
} from "@/hooks/use-backoffice";
import { useI18n } from "@/lib/i18n";

type ScheduleAction = BackofficeScheduleActionRequest["action"];
type ScheduleFilter = ScheduleCategory | "all";
const CATEGORIES = ScheduleCategorySchema.options;
const CATEGORY_LABELS: Record<ScheduleFilter, TranslationKey> = {
  all: "backoffice.filter.all",
  task: "backoffice.schedules.category.task",
  delivery: "backoffice.schedules.category.delivery",
  maintenance: "backoffice.schedules.category.maintenance",
  runtime: "backoffice.schedules.category.runtime",
};
const KIND_LABELS: Record<ScheduleEvent["kind"], TranslationKey> = {
  task_reminder: "backoffice.schedules.kind.taskReminder",
  dispatch_retry: "backoffice.schedules.kind.dispatchRetry",
  push_receipt: "backoffice.schedules.kind.pushReceipt",
  reminder_integrity: "backoffice.schedules.kind.reminderIntegrity",
  agent_schedule: "backoffice.schedules.kind.agentSchedule",
  task_event: "task.trigger.label",
};
const ACTION_LABELS: Record<ScheduleAction, TranslationKey> = {
  wake: "backoffice.schedules.wake",
  reconcile: "backoffice.schedules.reconcile",
};

interface BackofficeSchedulesProps {
  userId: string;
  readOnly?: boolean;
}

export function BackofficeSchedules({
  userId,
  readOnly,
}: BackofficeSchedulesProps) {
  return <UserSchedules key={userId} userId={userId} readOnly={readOnly} />;
}

function UserSchedules({ userId, readOnly }: BackofficeSchedulesProps) {
  const { t } = useI18n();
  const [category, setCategory] = useState<ScheduleFilter>("all");
  const [pagination, setPagination] = useState<{
    scope: BackofficeSchedulesQuery["scope"];
    cursors: (string | undefined)[];
  }>({ scope: "active", cursors: [undefined] });
  const [action, setAction] = useState<ScheduleAction | null>(null);
  const query = useBackofficeSchedules(userId, {
    scope: pagination.scope,
    cursor: pagination.cursors.at(-1),
    limit: 10,
  });
  const mutation = useBackofficeScheduleAction();
  const showsAgents =
    category === "all" || category === "runtime" || category === "maintenance";

  async function confirmAction(): Promise<void> {
    if (!action || readOnly || mutation.isPending) return;
    try {
      await mutation.mutateAsync({ userId, action });
      setAction(null);
      toast.success(t("backoffice.schedules.accepted"));
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t("backoffice.schedules.actionFailed"),
      );
    }
  }

  return (
    <section
      id="schedules"
      className="grid gap-4"
      aria-labelledby="schedules-title"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h2 id="schedules-title" className="text-sm font-semibold">
            {t("backoffice.drawer.schedules")}
          </h2>
          <p className="max-w-3xl text-xs text-muted-foreground">
            {t("backoffice.schedules.description")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={query.isFetching || mutation.isPending}
            onClick={() => void query.refetch()}
          >
            <RefreshCw
              className={
                query.isFetching ? "size-3.5 animate-spin" : "size-3.5"
              }
            />
            {t("backoffice.schedules.refresh")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={readOnly || mutation.isPending}
            onClick={() => setAction("wake")}
          >
            {t(ACTION_LABELS.wake)}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={readOnly || mutation.isPending}
            onClick={() => setAction("reconcile")}
          >
            {t(ACTION_LABELS.reconcile)}
          </Button>
        </div>
      </header>

      <div
        role="group"
        aria-label={t("backoffice.schedules.category")}
        className="flex flex-wrap gap-1"
      >
        {(["all", ...CATEGORIES] as ScheduleFilter[]).map((value) => (
          <Button
            key={value}
            size="sm"
            variant={category === value ? "secondary" : "ghost"}
            aria-pressed={category === value}
            onClick={() => setCategory(value)}
          >
            {t(CATEGORY_LABELS[value])}
          </Button>
        ))}
      </div>

      {showsAgents ? (
        <div
          role="group"
          aria-label={t("backoffice.schedules.agentScope")}
          className="flex flex-wrap items-center gap-2 text-xs"
        >
          <span className="text-muted-foreground">
            {t("backoffice.schedules.agentScope")}
          </span>
          {(["active", "all"] as const).map((scope) => (
            <Button
              key={scope}
              size="sm"
              variant={pagination.scope === scope ? "secondary" : "ghost"}
              aria-pressed={pagination.scope === scope}
              onClick={() => setPagination({ scope, cursors: [undefined] })}
            >
              {t(
                scope === "active"
                  ? "backoffice.schedules.activeAgents"
                  : "backoffice.schedules.allAgents",
              )}
            </Button>
          ))}
        </div>
      ) : null}

      {query.isError ? (
        <p role="alert" className="text-xs text-destructive">
          {t("backoffice.loadFailed")}
        </p>
      ) : null}
      {query.isLoading ? <Skeleton className="h-40 w-full" /> : null}
      {query.data ? (
        <BackofficeSchedulesDetail data={query.data} category={category} />
      ) : null}

      {showsAgents && query.data ? (
        <nav
          aria-label={t("backoffice.schedules.agentPages")}
          className="flex items-center justify-end gap-2 text-xs"
        >
          <span className="text-muted-foreground">
            {t("backoffice.schedules.page").replace(
              "{page}",
              String(pagination.cursors.length),
            )}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={pagination.cursors.length === 1 || query.isFetching}
            onClick={() =>
              setPagination((current) => ({
                ...current,
                cursors: current.cursors.slice(0, -1),
              }))
            }
          >
            {t("backoffice.schedules.previous")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!query.data.agentRuns.nextCursor || query.isFetching}
            onClick={() => {
              const cursor = query.data?.agentRuns.nextCursor;
              if (cursor)
                setPagination((current) => ({
                  ...current,
                  cursors: [...current.cursors, cursor],
                }));
            }}
          >
            {t("backoffice.schedules.next")}
          </Button>
        </nav>
      ) : null}

      <ScheduleActionDialog
        action={action}
        pending={mutation.isPending}
        onCancel={() => setAction(null)}
        onConfirm={() => void confirmAction()}
      />
    </section>
  );
}

interface ScheduleActionDialogProps {
  action: ScheduleAction | null;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

function ScheduleActionDialog({
  action,
  pending,
  onCancel,
  onConfirm,
}: ScheduleActionDialogProps) {
  const { t } = useI18n();
  return (
    <Dialog
      open={action !== null}
      onOpenChange={(open) => {
        if (!open && !pending) onCancel();
      }}
    >
      <DialogContent showCloseButton={!pending}>
        <DialogHeader>
          <DialogTitle>
            {action
              ? t(ACTION_LABELS[action])
              : t("backoffice.drawer.schedules")}
          </DialogTitle>
          <DialogDescription>
            {t(
              action === "reconcile"
                ? "backoffice.schedules.reconcileConfirm"
                : "backoffice.schedules.wakeConfirm",
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={onCancel}>
            {t("common.cancel")}
          </Button>
          <Button disabled={pending} onClick={onConfirm}>
            {t(
              pending
                ? "backoffice.schedules.submitting"
                : "backoffice.schedules.confirm",
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface BackofficeSchedulesDetailProps {
  data: BackofficeSchedulesResponse;
  category?: ScheduleFilter;
}

export function BackofficeSchedulesDetail({
  data,
  category = "all",
}: BackofficeSchedulesDetailProps) {
  const { t } = useI18n();
  const visibleRuns = data.agentRuns.items.filter(
    (run) =>
      category === "all" ||
      run.error ||
      run.events.some((event) => event.category === category),
  );
  return (
    <div className="grid gap-3 text-xs">
      <p className="text-muted-foreground">
        {t("backoffice.schedules.observedAt")}:{" "}
        <time dateTime={data.observedAt}>
          {formatLocalDateTime(new Date(data.observedAt))}
        </time>
      </p>
      <section className="grid gap-2 rounded-md border bg-muted/10 p-3">
        <h3 className="font-semibold">
          {t("backoffice.schedules.userScheduler")}
        </h3>
        <NextWake at={data.user.alarmAt} observedAt={data.observedAt} />
        {data.user.error ? (
          <p role="alert" className="text-destructive">
            {data.user.error}
          </p>
        ) : null}
        <ScheduleEvents
          events={data.user.events}
          category={category}
          observedAt={data.observedAt}
        />
      </section>
      {category === "all" ||
      category === "runtime" ||
      category === "maintenance" ? (
        <section className="grid gap-2">
          <h3 className="font-semibold">
            {t("backoffice.schedules.category.runtime")}
          </h3>
          {data.agentRuns.error ? (
            <p role="alert" className="text-destructive">
              {data.agentRuns.error}
            </p>
          ) : null}
          {visibleRuns.length === 0 && !data.agentRuns.error ? (
            <p className="text-muted-foreground">
              {t("backoffice.schedules.noAgents")}
            </p>
          ) : null}
          {visibleRuns.map((run) => (
            <article key={run.id} className="grid gap-2 rounded-md border p-3">
              <header className="flex flex-wrap items-center gap-2">
                <code className="break-all">{run.id}</code>
                <Badge variant="outline">{run.kind}</Badge>
                <Badge variant="secondary">{run.status}</Badge>
              </header>
              <NextWake at={run.alarmAt} observedAt={data.observedAt} />
              {run.error ? (
                <p role="alert" className="text-destructive">
                  {run.error}
                </p>
              ) : null}
              <ScheduleEvents
                events={run.events}
                category={category}
                observedAt={data.observedAt}
              />
            </article>
          ))}
        </section>
      ) : null}
    </div>
  );
}

interface ScheduleTimeProps {
  at: string | null;
  observedAt: string;
}

function NextWake({ at, observedAt }: ScheduleTimeProps) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-muted-foreground">
        {t("backoffice.schedules.nextWake")}:
      </span>
      <ScheduleTime at={at} observedAt={observedAt} />
    </div>
  );
}

function ScheduleTime({ at, observedAt }: ScheduleTimeProps) {
  const { t } = useI18n();
  if (!at)
    return (
      <span className="text-muted-foreground">
        {t("backoffice.schedules.notScheduled")}
      </span>
    );
  const difference = Date.parse(at) - Date.parse(observedAt);
  let status: TranslationKey = "backoffice.schedules.upcoming";
  if (difference < 0) status = "backoffice.schedules.overdue";
  else if (difference === 0) status = "backoffice.schedules.due";
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <time dateTime={at} title={at}>
        {formatLocalDateTime(new Date(at))}
      </time>
      <Badge
        variant="outline"
        className={
          difference <= 0
            ? "text-amber-600 dark:text-amber-400"
            : "text-muted-foreground"
        }
      >
        {t(status)}
      </Badge>
    </span>
  );
}

interface ScheduleEventsProps {
  events: ScheduleEvent[];
  category: ScheduleFilter;
  observedAt: string;
}

function ScheduleEvents({ events, category, observedAt }: ScheduleEventsProps) {
  const { t } = useI18n();
  const visible = events.filter(
    (event) => category === "all" || event.category === category,
  );
  if (visible.length === 0)
    return (
      <p className="text-muted-foreground">
        {t("backoffice.schedules.noEvents")}
      </p>
    );
  return (
    <div className="grid gap-3">
      {CATEGORIES.map((group) => {
        const entries = visible
          .filter((event) => event.category === group)
          .sort((a, b) => {
            const aTime = a.scheduledAt ? Date.parse(a.scheduledAt) : Infinity;
            const bTime = b.scheduledAt ? Date.parse(b.scheduledAt) : Infinity;
            return aTime - bTime;
          });
        if (entries.length === 0) return null;
        return (
          <div key={group} className="grid gap-1">
            <h4 className="font-medium text-muted-foreground">
              {t(CATEGORY_LABELS[group])}
            </h4>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-left">
                <thead className="text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      {t("backoffice.schedules.scheduledAt")}
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      {t("backoffice.schedules.event")}
                    </th>
                    <th scope="col" className="py-2 font-medium">
                      {t("backoffice.schedules.target")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60 align-top">
                  {entries.map((event) => (
                    <tr key={event.id}>
                      <td className="py-2 pr-3">
                        <ScheduleTime
                          at={event.scheduledAt}
                          observedAt={observedAt}
                        />
                      </td>
                      <td className="py-2 pr-3">
                        <div>{t(KIND_LABELS[event.kind])}</div>
                        {event.callback ? (
                          <code className="break-all text-muted-foreground">
                            {event.callback}
                          </code>
                        ) : null}
                        {event.intervalSeconds !== null ? (
                          <div className="text-muted-foreground">
                            {t("backoffice.schedules.interval").replace(
                              "{seconds}",
                              String(event.intervalSeconds),
                            )}
                          </div>
                        ) : null}
                      </td>
                      <td className="py-2">
                        {event.title ? <div>{event.title}</div> : null}
                        {event.targetId ? (
                          <code className="break-all text-muted-foreground">
                            {event.targetId}
                          </code>
                        ) : null}
                        {!event.title && !event.targetId ? "—" : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </div>
  );
}
