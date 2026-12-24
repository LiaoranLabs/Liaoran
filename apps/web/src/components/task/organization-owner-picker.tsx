import { useRef, useState, type ComponentProps } from "react";
import { Check, UserRound } from "lucide-react";
import { TASK_EVENTS, TASK_EVENT_MENU_KEYS, type TaskEvent } from "@liaoran/shared";
import { getAgentDisplayName } from "@liaoran/shared/agent/display-name";
import { LiaoranIcon } from "@/components/logo-mark";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { useAgentTasks, type AgentSummary } from "@/hooks/use-agents";
import {
  useTaskOwnerLabel,
  useTaskOwnerMembers,
} from "@/hooks/use-task-owners";
import { useProtectedSession } from "@/lib/session-context";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const OPTION_CLASS =
  "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-accent/40 disabled:cursor-not-allowed disabled:opacity-50";

function LiaoranOwnerHint() {
  return (
    <span className="shrink-0 border-l border-border pl-1.5">
      <LiaoranIcon className="size-3.5" />
    </span>
  );
}

export function TaskOwnerButton({
  label,
  isBot,
  hasSecretary,
  highlighted,
  organization,
  className,
  ...props
}: ComponentProps<"button"> & {
  label: string;
  isBot: boolean;
  hasSecretary: boolean;
  highlighted: boolean;
  organization: boolean;
}) {
  const { t } = useI18n();
  const showMember = organization && !isBot;
  return (
    <button
      {...props}
      type="button"
      aria-label={
        organization ? `${t("task.owner.assign")}: ${label}` : undefined
      }
      className={cn(
        "inline-flex h-7 max-w-64 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition disabled:opacity-50",
        highlighted
          ? "border-primary/40 bg-primary/10 text-primary hover:bg-primary/20"
          : "border-dashed border-border bg-transparent text-muted-foreground hover:bg-accent/30",
        className,
      )}
    >
      {showMember ? (
        <UserRound className="size-3.5 shrink-0" />
      ) : (
        <LiaoranIcon className="size-3.5 shrink-0" />
      )}
      <span className="min-w-0 truncate">{label}</span>
      {showMember && hasSecretary && <LiaoranOwnerHint />}
    </button>
  );
}

export function TaskMemberOwnerOptions({
  assigneeId,
  disabled,
  onSelect,
  taskId,
}: {
  assigneeId: string | null | undefined;
  disabled: boolean;
  onSelect: (id: string | null) => void;
  taskId?: string;
}) {
  const { t } = useI18n();
  const { user } = useProtectedSession();
  const members = useTaskOwnerMembers(true);
  const runs = useAgentTasks(taskId);
  const loadingRuns = Boolean(taskId) && (runs.isPending || runs.isFetching);
  const failedRuns = Boolean(taskId) && runs.isError;
  const selectionDisabled = disabled || loadingRuns || failedRuns;
  return (
    <div className="space-y-1">
      <p className="px-2 py-1 text-xs font-medium text-muted-foreground">
        {t("task.owner.members")}
      </p>
      <button
        type="button"
        className={OPTION_CLASS}
        aria-pressed={!assigneeId}
        disabled={selectionDisabled}
        onClick={() => onSelect(null)}
      >
        <UserRound className="size-4 shrink-0" />
        <span className="flex-1">{t("task.owner.unassigned")}</span>
        {!assigneeId ? <Check className="size-3.5" /> : null}
      </button>
      {members.isPending || loadingRuns ? (
        <p role="status" className="px-2 py-1 text-xs text-muted-foreground">
          {t("common.loading")}
        </p>
      ) : null}
      {failedRuns ? (
        <Button variant="ghost" size="sm" onClick={() => void runs.refetch()}>
          {t("spaces.retry")}
        </Button>
      ) : null}
      {members.isError ? (
        <div
          className="space-y-1 px-2 py-1 text-xs text-muted-foreground"
          role="alert"
        >
          <p>{t("spaces.loadFailed")}</p>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void members.refetch()}
          >
            {t("spaces.retry")}
          </Button>
        </div>
      ) : null}
      <div className="max-h-52 overflow-y-auto">
        {members.data?.map((member) => {
          const name = member.name || member.email;
          const label =
            member.id === user.id
              ? t("task.owner.self").replace("{name}", name)
              : name;
          return (
            <button
              key={member.id}
              type="button"
              className={OPTION_CLASS}
              aria-pressed={member.id === assigneeId}
              disabled={
                selectionDisabled || members.isFetching || members.isError
              }
              onClick={() => onSelect(member.id)}
            >
              <UserRound className="size-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{label}</span>
              {member.id === assigneeId ? <Check className="size-3.5" /> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function OrganizationOwnerChip({
  assigneeId,
  agents,
  disabled,
  onChange,
  onSelectionComplete,
}: {
  assigneeId: string | null;
  agents: readonly AgentSummary[];
  disabled: boolean;
  onChange: (id: string | null) => void;
  onSelectionComplete: (id: string | null) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const selectionRef = useRef<string | null | undefined>(undefined);
  const { label, isBot } = useTaskOwnerLabel(assigneeId, agents);
  const bots = agents.filter((agent) => agent.botConfig != null);
  const select = (id: string | null) => {
    if (disabled) return;
    selectionRef.current = id;
    onChange(id);
    setOpen(false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={(open) => {
        if (open || selectionRef.current === undefined) return;
        const id = selectionRef.current;
        selectionRef.current = undefined;
        onSelectionComplete(id);
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            disabled={disabled}
            aria-label={`${t("task.owner.assign")}: ${label}`}
            className="inline-flex h-8 max-w-64 items-center gap-1.5 rounded-full border border-border bg-accent/20 px-3 text-sm text-foreground hover:bg-accent/40 disabled:opacity-50"
          />
        }
      >
        {isBot ? (
          <LiaoranIcon className="size-4 shrink-0" />
        ) : (
          <UserRound className="size-4 shrink-0" />
        )}
        <span className="truncate">{label}</span>
        {!isBot && bots.length > 0 && <LiaoranOwnerHint />}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-2">
        <TaskMemberOwnerOptions
          assigneeId={assigneeId}
          disabled={disabled}
          onSelect={select}
        />
        <div className="border-t border-border pt-1">
          {bots.map((agent) => (
            <button
              key={agent.id}
              type="button"
              aria-pressed={agent.id === assigneeId}
              disabled={disabled}
              className={OPTION_CLASS}
              onClick={() => select(agent.id)}
            >
              <LiaoranIcon className="size-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">
                {getAgentDisplayName(agent, t("brand.agentName"))}
              </span>
              {agent.id === assigneeId ? (
                <Check className="size-3.5" />
              ) : null}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function TaskAgentOwnerActions({
  assignedToBot, hasSecretary, disabled, runPending, blockedReason, runName,
  onRun, onUnassign, onHandover, onSchedule, onEvent,
}: {
  assignedToBot: boolean;
  hasSecretary: boolean;
  disabled: boolean;
  runPending: boolean;
  blockedReason: string | null;
  runName: string;
  onRun: () => void;
  onUnassign: () => void;
  onHandover: () => void;
  onSchedule: () => void;
  onEvent: (event: TaskEvent) => void;
}) {
  const { t } = useI18n();
  const label = t("task.detail.agent.run").replace("{name}", runName);
  const className = "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm text-foreground hover:bg-accent/40 disabled:cursor-not-allowed disabled:opacity-60";
  if (assignedToBot) return (
    <>
      <button type="button" disabled={disabled || runPending || Boolean(blockedReason)} title={blockedReason ?? undefined} className={className} onClick={onRun}><LiaoranIcon className="size-4 shrink-0" /><span className="min-w-0 truncate">{label}</span></button>
      <button type="button" disabled={disabled} className={className} onClick={onUnassign}>{t("task.owner.takeBack")}</button>
    </>
  );
  if (!hasSecretary) return null;
  return (
    <>
      <button type="button" disabled={disabled} className={className} onClick={onHandover}><LiaoranIcon className="size-4 shrink-0" /><span className="min-w-0 truncate">{label}</span></button>
      {TASK_EVENTS.map((event) => (
        <button
          key={event}
          type="button"
          disabled={disabled}
          className={className}
          onClick={() => onEvent(event)}
        >
          <LiaoranIcon className="size-4 shrink-0" />
          <span className="min-w-0 truncate">
            {t(TASK_EVENT_MENU_KEYS[event])}
          </span>
        </button>
      ))}
      <button
        type="button"
        disabled={disabled}
        className={className}
        onClick={onSchedule}
      >
        <LiaoranIcon className="size-4 shrink-0" />
        <span className="min-w-0 truncate">{t("task.owner.menuSchedule")}</span>
      </button>
    </>
  );
}
