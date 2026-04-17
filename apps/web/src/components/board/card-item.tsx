import { parseUTC } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import type { Card, ChecklistItem } from "@liaoran/shared";
import { useCardLabels, getLabelClasses } from "@/hooks/use-labels";
import { useUpdateCard, type CardWithMembers } from "@/hooks/use-cards";
import { useProjectUsers } from "@/hooks/use-users";
import { useUiStore } from "@/stores/ui";
import { useSession } from "@/lib/auth";
import { useAgentLogStore } from "@/stores/agent-logs";
import { defaultAnimateLayoutChanges, useSortable, type AnimateLayoutChanges } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useParams } from "react-router";
import { AlertTriangle, Bot, Clock, Calendar, Link2, RotateCw, Check, Loader2, CheckSquare } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { api } from "@/api/client";

function parseJsonArray(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseChecklist(value: string | null | undefined): ChecklistItem[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function CardChecklist({
  card,
  items = parseChecklist(card.checklist),
}: {
  card: Card;
  items?: ChecklistItem[];
}) {
  const { t } = useI18n();
  if (items.length === 0) return null;

  const doneCount = items.filter((i) => i.done).length;
  const updateCard = useUpdateCard();

  function toggleItem(itemId: string) {
    const updated = items.map((i) =>
      i.id === itemId ? { ...i, done: !i.done } : i
    );
    updateCard.mutate({
      cardId: card.id,
      checklist: JSON.stringify(updated),
    });
  }

  return (
    <div className="mt-2 border-t border-white/[0.06] pt-2">
      <div className="mb-1 flex items-center gap-1.5 text-[10px] text-[#62666d]">
        <CheckSquare className="h-3 w-3" />
        <span>
          {t("board.checklist")} {doneCount}/{items.length}
        </span>
        <div className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/[0.04]">
          <div
            className="h-full rounded-full bg-[#10b981] transition-all duration-500"
            style={{ width: `${(doneCount / items.length) * 100}%` }}
          />
        </div>
      </div>
      <div className="flex flex-col gap-0.5">
        {items.map((item) => (
          <div
            key={item.id}
            className="flex items-center gap-1.5 rounded px-1 py-0.5 text-[11px] hover:bg-white/[0.03]"
            onClick={(e) => e.stopPropagation()}
          >
            <Checkbox
              size="sm"
              checked={item.done}
              onChange={() => toggleItem(item.id)}
            />
            <span className={item.done ? "text-[#62666d] line-through" : "text-[#8a8f98]"}>
              {item.text}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function CardMembers({
  memberIds,
  activeAgentId,
}: {
  memberIds: string[];
  activeAgentId?: string | null;
}) {
  const { projectId } = useParams();
  const { t } = useI18n();
  const { data: users = [] } = useProjectUsers(projectId ?? "");

  if (memberIds.length === 0) return null;

  const members = memberIds
    .map((id) => users.find((u) => u.id === id))
    .filter((u): u is NonNullable<typeof u> => !!u);

  if (members.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1">
      {members.map((u) => {
        const isActiveAgent = u.id === activeAgentId;

        return (
          <span
            key={u.id}
            title={isActiveAgent ? `${u.name} · ${t("board.agentActivity")}` : u.name}
            className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold transition-colors ${isActiveAgent ? "bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/40" : "bg-white/[0.05] text-[#d0d6e0]"}`}
          >
            {u.isBot && <Bot className={`h-2.5 w-2.5 ${isActiveAgent ? "text-amber-300" : "text-primary"}`} />}
            {u.name}
          </span>
        );
      })}
    </div>
  );
}

function CardLabels({ cardId }: { cardId: string }) {
  const { data: labels } = useCardLabels(cardId);
  if (!labels || labels.length === 0) return null;

  return (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {labels.map((label) => {
        const colors = getLabelClasses(label.color);
        return (
          <span
            key={label.id}
            className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${colors.bg} ${colors.text}`}
          >
            {label.name}
          </span>
        );
      })}
    </div>
  );
}

function hasUnreadComments(
  card: Pick<CardWithMembers, "latestCommentAt" | "latestCommentUserId">,
  currentUserId: string | undefined,
  lastReadAt: string | null,
) {
  if (!currentUserId || !card.latestCommentAt) return false;
  if (card.latestCommentUserId === currentUserId) return false;
  if (!lastReadAt) return true;

  return new Date(card.latestCommentAt).getTime() > new Date(lastReadAt).getTime();
}

const animateLayoutChanges: AnimateLayoutChanges = (args) =>
  defaultAnimateLayoutChanges({ ...args, wasDragging: true });

const STATUS_STYLE_KEYS = {
  draft: "board.status.draft",
  ready: "board.status.ready",
  in_progress: "board.status.in_progress",
  discussion: "board.status.discussion",
  blocked: "board.status.blocked",
  done: "board.status.done",
} as const;

const STATUS_DOT_STYLES: Record<string, string> = {
  draft: "bg-[#62666d]",
  ready: "bg-[#5e6ad2]",
  in_progress: "bg-amber-500 animate-pulse",
  discussion: "bg-violet-500 animate-pulse",
  blocked: "bg-red-500 animate-pulse",
  done: "bg-[#10b981]",
};

function TypingDots() {
  return (
    <span className="inline-flex items-center gap-[3px] py-0.5">
      <span className="h-1 w-1 rounded-full bg-[#3a3d42] animate-[typingBounce_1.4s_infinite]" />
      <span className="h-1 w-1 rounded-full bg-[#3a3d42] animate-[typingBounce_1.4s_infinite_0.2s]" />
      <span className="h-1 w-1 rounded-full bg-[#3a3d42] animate-[typingBounce_1.4s_infinite_0.4s]" />
    </span>
  );
}

function AgentActivity({ cardId }: { cardId: string }) {
  const taskInfo = useAgentLogStore((s) => s.cardTaskMap.get(cardId));
  const logs = useAgentLogStore((s) => taskInfo ? s.logs[taskInfo.taskId] : undefined);

  if (!taskInfo || !logs || logs.length === 0) return null;

  const entries: { icon: "done" | "running" | "info"; text: string }[] = [];
  for (let i = logs.length - 1; i >= 0 && entries.length < 3; i--) {
    const log = logs[i];
    if (log.type === "tool_result" && log.toolName) {
      entries.unshift({ icon: "done", text: `${log.toolName}` });
    } else if (log.type === "tool_call" && log.toolName) {
      entries.unshift({ icon: i === logs.length - 1 ? "running" : "done", text: log.toolName });
    } else if (log.type === "text" && log.text) {
      const short = log.text.length > 40 ? log.text.slice(0, 40) + "…" : log.text;
      entries.unshift({ icon: "info", text: short });
    }
  }

  if (entries.length === 0) return null;

  return (
    <div className="mt-2 flex flex-col gap-1 border-t border-white/[0.06] pt-2">
      {entries.map((entry, i) => (
        <div key={i} className="flex items-center gap-1.5 text-[11px] text-[#62666d]">
          {entry.icon === "done" && (
            <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded bg-emerald-500/15 text-emerald-500">
              <Check className="h-2 w-2" />
            </span>
          )}
          {entry.icon === "running" && (
            <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded bg-amber-500/15 text-amber-500">
              <Loader2 className="h-2 w-2 animate-spin" />
            </span>
          )}
          {entry.icon === "info" && (
            <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded bg-[#5e6ad2]/15 text-[#7170ff]">
              <span className="text-[8px]">→</span>
            </span>
          )}
          <span className="truncate">{entry.text}</span>
          {entry.icon === "running" && <TypingDots />}
        </div>
      ))}
    </div>
  );
}

export function CardContent({
  card,
  isDragOverlay = false,
}: {
  card: CardWithMembers;
  isDragOverlay?: boolean;
}) {
  const { t, locale } = useI18n();
  const { data: session } = useSession();
  const currentUserId = session?.user?.id;
  const lastReadAt = useUiStore((s) =>
    currentUserId ? s.cardReadAtByUser[currentUserId]?.[card.id] ?? null : null,
  );
  const blockedByIds = parseJsonArray(card.blockedBy);
  const blocksIds = parseJsonArray(card.blocks);
  const isAgentPending = useAgentLogStore((s) => s.pendingCardIds.has(card.id));
  const isAgentRunning = useAgentLogStore((s) => s.runningCardIds.has(card.id));
  const failedInfo = useAgentLogStore((s) => s.failedCards.get(card.id));
  const agentError = failedInfo?.error;
  const checklistItems = parseChecklist(card.checklist);
  const hasChecklist = checklistItems.length > 0;
  const isDone = card.status === "done";
  const statusKey = STATUS_STYLE_KEYS[card.status as keyof typeof STATUS_STYLE_KEYS] ?? "board.status.draft";
  const unreadComments = hasUnreadComments(card, currentUserId, lastReadAt);

  return (
    <div
      data-card-id={card.id}
      className={`rounded-[7px] border border-white/[0.06] bg-[#141516] p-2.5 ${isDragOverlay ? "cursor-grabbing rotate-[2deg] scale-[1.02] shadow-2xl shadow-black/50 ring-1 ring-primary/30" : "cursor-pointer transition-all duration-[400ms] [transition-timing-function:cubic-bezier(0.16,1,0.3,1)] hover:bg-[#1c1d1f] hover:border-white/[0.1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 active:scale-[0.98]"} ${agentError ? "border-red-500/40" : isAgentRunning ? "border-amber-500/40" : isAgentPending ? "border-[#5e6ad2]/30" : ""} ${card.archivedAt || isDone ? "opacity-55" : ""}`}
    >
      <div className="flex items-start gap-2">
        <p className="line-clamp-2 flex-1 text-sm font-[510] leading-[1.4] text-[#d0d6e0]">{card.name}</p>
        {unreadComments && (
          <span
            className="mt-0.5 inline-flex h-2.5 w-2.5 shrink-0 rounded-full bg-red-500 ring-2 ring-[#141516] shadow-[0_0_0_1px_rgba(239,68,68,0.35)]"
            title={t("board.unreadComments")}
            aria-label={t("board.unreadComments")}
          />
        )}
      </div>

      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        <span
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${STATUS_DOT_STYLES[card.status ?? "draft"] ?? "bg-zinc-500"}`}
          title={t(statusKey)}
        />
        {card.kind === "execution" && (
          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
            {t("board.execution")}
          </span>
        )}
        {isAgentPending && !isAgentRunning && (
          <span className="flex shrink-0 items-center gap-1 rounded-full bg-blue-500/10 px-2 py-0.5 text-[10px] font-semibold text-blue-500" title={t("board.agentQueued")}>
            <Clock className="h-2.5 w-2.5" /> {t("board.agentQueued")}
          </span>
        )}
        {agentError && (
          <span className="flex shrink-0 items-center gap-1 rounded-full bg-red-500/10 px-2 py-0.5 text-[10px] font-semibold text-red-500" title={agentError}>
            <AlertTriangle className="h-2.5 w-2.5" />
          </span>
        )}
        {card.archivedAt && (
          <span className="text-[10px] text-muted-foreground">({t("board.archived")})</span>
        )}
        <CardMembers
          memberIds={card.memberIds ?? []}
          activeAgentId={isAgentRunning ? card.assigneeId : null}
        />
      </div>

      {card.status === "blocked" && card.blockerReason && (
        <p className="mt-1 line-clamp-2 text-[11px] text-red-400">{card.blockerReason}</p>
      )}

      {agentError && (
        <div className="mt-1 flex items-start gap-1.5">
          <p className="flex-1 line-clamp-2 text-[11px] text-red-400">{t("board.agentFailed")} {agentError}</p>
          {failedInfo?.agentId && (
            <button
              className="shrink-0 rounded p-0.5 text-red-400 hover:bg-red-500/10 hover:text-red-300"
              title={t("board.retryAgent")}
              onClick={(e) => {
                e.stopPropagation();
                useAgentLogStore.getState().clearCardFailed(card.id);
                api.post(`/agents/${failedInfo.agentId}/run`, { cardId: card.id });
              }}
            >
              <RotateCw className="h-3 w-3" />
            </button>
          )}
        </div>
      )}

      {(blockedByIds.length > 0 || blocksIds.length > 0) && (
        <div className="mt-1.5 flex items-center gap-2 text-[10px] text-muted-foreground">
          <Link2 className="h-3 w-3" />
          {blockedByIds.length > 0 && (
            <span className="text-orange-400">← {t("board.blockedBy")} {blockedByIds.length}</span>
          )}
          {blocksIds.length > 0 && (
            <span className="text-blue-400">→ {t("board.blocks")} {blocksIds.length}</span>
          )}
        </div>
      )}

      <CardLabels cardId={card.id} />
      <CardChecklist card={card} items={checklistItems} />

      {card.dueDate && (
        <div className="mt-2 flex items-center gap-1 text-xs text-muted-foreground">
          <Calendar className="h-3 w-3" />
          {parseUTC(card.dueDate).toLocaleDateString(locale)}
        </div>
      )}

      {isAgentRunning && !hasChecklist && <AgentActivity cardId={card.id} />}
    </div>
  );
}

export function CardItem({ card }: { card: CardWithMembers }) {
  const openCardDetail = useUiStore((s) => s.openCardDetail);

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: card.id,
    data: { type: "card", card },
    disabled: card.status === "in_progress",
    animateLayoutChanges,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      role="button"
      tabIndex={0}
      onClick={() => openCardDetail(card.id)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openCardDetail(card.id);
        }
      }}
    >
      <CardContent card={card} />
    </div>
  );
}
