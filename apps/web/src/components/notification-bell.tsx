import { AlertTriangle, Bell, Check, Loader2, MessageSquare, ShieldAlert, UserCheck } from "lucide-react";
import { localizeDefaultAgentName } from "@liaoran/shared/agent/display-name";
import { useNavigate } from "react-router";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import {
  useDismissAllNotifications,
  useDismissNotification,
  useNotifications,
} from "@/hooks/use-notifications";
import { useUiStore } from "@/stores/ui";
import { DAY_MS, type Notification } from "@liaoran/shared";

function groupNotifications(rows: Notification[]): Record<"now" | "today" | "earlier", Notification[]> {
  const now: Notification[] = [];
  const today: Notification[] = [];
  const earlier: Notification[] = [];
  const t = Date.now();
  for (const r of rows) {
    if (isInFlight(r)) {
      now.push(r);
      continue;
    }
    const ts = new Date(r.createdAt).getTime();
    if (t - ts < DAY_MS) today.push(r);
    else earlier.push(r);
  }
  return { now, today, earlier };
}

function isInFlight(n: Notification): boolean {
  if (n.kind !== "agent_run") return false;
  const status = String((n.payload as Record<string, unknown> | null)?.status ?? "");
  return status === "pending" || status === "running";
}

export function NotificationBell() {
  const { t } = useI18n();
  const { data: rows = [] } = useNotifications();
  const dismissAll = useDismissAllNotifications();
  const dismiss = useDismissNotification();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);
  const openTaskDetail = useUiStore((s) => s.openTaskDetail);
  const navigate = useNavigate();

  const hasDot = rows.some((r) => r.readAt == null);

  const groups = groupNotifications(rows);

  function onClickRow(n: Notification) {
    if (n.kind === "agent_run") {
      const payload = (n.payload ?? {}) as Record<string, unknown>;
      const runKind = String(payload.runKind ?? "");
      if (runKind === "gtd-inbox" && n.entityId) {
        navigate("/inbox");
        openAgentTerminal(n.entityId);
      } else if (runKind === "gtd-task-triage" && n.taskId) {
        openTaskDetail(n.taskId);
      }
      return;
    }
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
      <DropdownMenuContent align="end" className="w-80 max-h-[420px] overflow-auto p-0">
        <div className="flex items-center justify-between border-b px-3 py-2 text-xs">
          <span className="font-semibold">{t("liaoran.bell.title")}</span>
          {rows.length > 0 && (
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground"
              onClick={() => dismissAll.mutate()}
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
                  onClick={() => onClickRow(n)}
                  onDismiss={() => dismiss.mutate(n.id)}
                  inboxLabel={t("liaoran.bell.run.inbox")}
                  taskLabel={t("liaoran.bell.run.task")}
                  agentFallbackLabel={t("brand.agentName")}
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
  inboxLabel,
  taskLabel,
  agentFallbackLabel,
}: {
  notification: Notification;
  onClick: () => void;
  onDismiss: () => void;
  inboxLabel: string;
  taskLabel: string;
  agentFallbackLabel: string;
}) {
  const payload = (notification.payload ?? {}) as Record<string, unknown>;
  const Icon = pickIcon(notification, payload);
  const iconClass = pickIconClass(notification, payload);
  const title = pickTitle(notification, payload, {
    inboxLabel,
    taskLabel,
    agentFallbackLabel,
  });
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-start gap-2 border-t px-3 py-2 text-left text-xs hover:bg-muted/40"
    >
      <Icon className={`mt-0.5 h-3.5 w-3.5 ${iconClass}`} />
      <span className="flex-1 truncate">
        <span className="font-medium">{title}</span>
      </span>
      <span
        className="text-muted-foreground hover:text-foreground"
        onClick={(e) => {
          e.stopPropagation();
          onDismiss();
        }}
      >
        ×
      </span>
    </button>
  );
}

function pickIcon(n: Notification, payload: Record<string, unknown>) {
  if (n.kind === "agent_run") {
    const status = String(payload.status ?? "");
    if (status === "pending" || status === "running") return Loader2;
    if (status === "discussion") return MessageSquare;
    if (status === "awaiting_approval") return ShieldAlert;
    if (status === "failed") return AlertTriangle;
    return Check;
  }
  if (n.kind === "agent_comment" || n.kind === "mention") return MessageSquare;
  if (n.kind === "task_assigned") return UserCheck;
  return Bell;
}

function pickIconClass(n: Notification, payload: Record<string, unknown>): string {
  if (n.kind === "agent_run") {
    const status = String(payload.status ?? "");
    if (status === "running") return "animate-spin text-primary";
    if (status === "awaiting_approval") return "text-info-foreground";
    if (status === "failed") return "text-destructive";
    if (status === "stopped") return "text-muted-foreground";
    return "text-success-foreground";
  }
  return "text-muted-foreground";
}

function pickTitle(
  n: Notification,
  payload: Record<string, unknown>,
  labels: { inboxLabel: string; taskLabel: string; agentFallbackLabel: string },
): string {
  if (n.kind === "agent_run") {
    const runKind = String(payload.runKind ?? "");
    if (runKind === "gtd-inbox") return labels.inboxLabel;
    return labels.taskLabel.replace("{title}", "");
  }
  const taskTitle = String(payload.taskTitle ?? "");
  const agentName = localizeDefaultAgentName(
    typeof payload.agentName === "string" ? payload.agentName : "Agent",
    labels.agentFallbackLabel,
  );
  if (n.kind === "agent_comment") return `${agentName} commented${taskTitle ? ` on ${taskTitle}` : ""}`;
  if (n.kind === "mention") return `${agentName} mentioned you${taskTitle ? ` on ${taskTitle}` : ""}`;
  if (n.kind === "task_assigned") return `${agentName} assigned ${taskTitle || "a task"} to you`;
  return n.kind;
}
