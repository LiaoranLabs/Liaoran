import {
  Bell,
  History,
  MessageSquare,
  UserCheck,
} from "lucide-react";
import { localizeDefaultAgentName } from "@liaoran/shared/agent/display-name";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { formatApiError } from "@/lib/billing-errors";
import { useI18n } from "@/lib/i18n";
import {
  useDismissAllNotifications,
  useDismissNotification,
  useNotifications,
} from "@/hooks/use-notifications";
import { useProtectedSession } from "@/lib/session-context";
import { pageSpaceId } from "@/lib/space-session";
import { switchOfflineSpace } from "@/offline/runtime";
import { useUiStore } from "@/stores/ui";
import {
  DAY_MS,
  formatTeamTaskUpdate,
  TEAM_TASK_UPDATE_KIND,
  TeamTaskUpdateNotificationSchema,
  type Locale,
  type Notification,
} from "@liaoran/shared";
import type { TranslationKey } from "@/locales/schema";

function groupNotifications(
  rows: Notification[],
): Record<"now" | "today" | "earlier", Notification[]> {
  const now: Notification[] = [];
  const today: Notification[] = [];
  const earlier: Notification[] = [];
  const t = Date.now();
  for (const r of rows) {
    const ts = new Date(r.createdAt).getTime();
    if (t - ts < DAY_MS) today.push(r);
    else earlier.push(r);
  }
  return { now, today, earlier };
}

export function NotificationBell() {
  const { locale, t } = useI18n();
  const { user } = useProtectedSession();
  const { data: allRows = [] } = useNotifications();

  const rows = allRows.filter((n) => n.kind !== "agent_run");
  const dismissAll = useDismissAllNotifications();
  const dismiss = useDismissNotification();
  const openTaskDetail = useUiStore((s) => s.openTaskDetail);

  const hasDot = rows.some((r) => r.readAt == null);

  const groups = groupNotifications(rows);

  async function onClickRow(n: Notification) {
    const update = TeamTaskUpdateNotificationSchema.safeParse(n);
    if (update.success && update.data.payload.spaceId !== pageSpaceId) {
      try {
        const params = new URLSearchParams({ openTask: update.data.taskId });
        await switchOfflineSpace(
          user.id,
          update.data.payload.spaceId,
          false,
          `/inbox?${params}`,
          () => dismiss.mutateAsync(n).catch(() => undefined),
        );
      } catch (error) {
        toast.error(formatApiError(error, t("spaces.switchFailed")));
      }
      return;
    }
    dismiss.mutate(n);
    if (n.taskId) openTaskDetail(n.taskId);
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t("liaoran.bell.title")}
            className="relative"
          />
        }
      >
        <Bell className="h-4 w-4" />
        {hasDot && (
          <span
            data-testid="notification-bell-dot"
            className="absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-success-solid ring-2 ring-background"
          />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-80 max-h-[420px] overflow-auto p-0"
      >
        <div className="flex items-center justify-between border-b px-3 py-2 text-xs">
          <span className="font-semibold">{t("liaoran.bell.title")}</span>
          {rows.length > 0 && (
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground"
              onClick={() => dismissAll.mutate(rows)}
            >
              {t("liaoran.bell.clearAll")}
            </button>
          )}
        </div>
        {rows.length === 0 && (
          <div className="px-3 py-4 text-xs text-muted-foreground">
            {t("liaoran.bell.empty")}
          </div>
        )}
        {(["now", "today", "earlier"] as const).map((g) =>
          groups[g].length === 0 ? null : (
            <div key={g}>
              <div className="px-3 py-1 text-[10px] uppercase tracking-widest text-muted-foreground">
                {t(`liaoran.bell.group.${g}` as never)}
              </div>
              {groups[g].map((n) => (
                <NotificationRow
                  key={n.id}
                  notification={n}
                  onClick={() => void onClickRow(n)}
                  onDismiss={() => dismiss.mutate(n)}
                  locale={locale}
                  t={t}
                />
              ))}
            </div>
          ),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function NotificationRow({
  notification,
  onClick,
  onDismiss,
  locale,
  t,
}: {
  notification: Notification;
  onClick: () => void;
  onDismiss: () => void;
  locale: Locale;
  t: (key: TranslationKey) => string;
}) {
  const payload = (notification.payload ?? {}) as Record<string, unknown>;
  const Icon = pickIcon(notification);
  const update = TeamTaskUpdateNotificationSchema.safeParse(notification);
  const formatted = update.success ? formatTeamTaskUpdate(locale, update.data.payload) : null;
  const title = formatted?.title ?? pickTitle(notification, payload, t);

  const preview = formatted?.preview ?? (
    notification.kind === "agent_comment" || notification.kind === "mention"
      ? String(payload.preview ?? "")
      : "");
  const unread = notification.readAt == null;
  return (
    <div className="flex border-t text-xs hover:bg-muted/40">
      <button type="button" onClick={onClick} className="flex min-w-0 flex-1 items-start gap-2 py-2 pl-3 text-left">
        <Icon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">
          <span className={`block truncate ${unread ? "font-medium" : "text-muted-foreground"}`}>
            {title}
          </span>
          {preview && (
            <span className={formatted ? "block break-words text-muted-foreground" : "block truncate text-muted-foreground/80"}>
              {preview}
            </span>
          )}
        </span>
      </button>
      <button
        type="button"
        aria-label={t("liaoran.bell.dismiss")}
        className="self-start px-3 py-2 text-muted-foreground hover:text-foreground"
        onClick={onDismiss}
      >
        ×
      </button>
    </div>
  );
}

function pickIcon(n: Notification) {
  if (n.kind === "agent_comment" || n.kind === "mention") return MessageSquare;
  if (n.kind === "task_assigned") return UserCheck;
  if (n.kind === TEAM_TASK_UPDATE_KIND) return History;
  return Bell;
}

function pickTitle(
  n: Notification,
  payload: Record<string, unknown>,
  t: (key: TranslationKey) => string,
): string {
  const tr = (key: string) => t(key as TranslationKey);
  if (n.kind === "task_reminder") {
    return tr("liaoran.bell.reminder").replace(
      "{title}",
      String(payload.title ?? ""),
    );
  }
  const taskTitle = String(payload.taskTitle ?? "");
  const agentName =
    localizeDefaultAgentName(
      typeof payload.agentName === "string" ? payload.agentName : "Agent",
      tr("brand.agentName"),
    ) ?? tr("brand.agentName");
  const fill = (key: string) =>
    tr(key)
      .replace("{agent}", agentName)
      .replace("{title}", taskTitle)
      .replace("{count}", String(Number(payload.count) || 1));
  if (n.kind === "agent_comment") {
    return fill(
      (Number(payload.count) || 1) > 1
        ? "liaoran.bell.comment.many"
        : "liaoran.bell.comment.one",
    );
  }
  if (n.kind === "mention") return fill("liaoran.bell.mention");
  if (n.kind === "task_assigned") return fill("liaoran.bell.assigned");
  return n.kind;
}
