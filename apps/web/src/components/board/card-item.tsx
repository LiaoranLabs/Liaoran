import { parseUTC } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import type { Card, ChecklistItem } from "@liaoran/shared";
import { useCardLabels, getLabelClasses } from "@/hooks/use-labels";
import { useUpdateCard, type CardWithMembers } from "@/hooks/use-cards";
import { useProjectUsers } from "@/hooks/use-users";
import { useUiStore } from "@/stores/ui";
import { useSession } from "@/lib/auth";
import { useAgentLogStore } from "@/stores/agent-logs";
import { useSortable } from "@dnd-kit/react/sortable";
import { SORTABLE_PLUGINS } from "@/components/board/dnd";
import { useParams } from "react-router";
import { Bot, Calendar, Link2, MessageSquare, RotateCw, CheckSquare } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { api } from "@/api/client";
import {
  BOARD_AGENT_STATUS_LABEL_KEYS,
  BOARD_STATUS_LABEL_KEYS,
  getBoardCardAgentStatus,
  getBoardCardTypeLabelKey,
  isCardDragDisabled,
} from "./card-item.helpers";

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
      <div className="mb-1 flex items-center gap-1.5 text-[10px] text-[#98a1ad]">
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
          >
            <Checkbox
              size="sm"
              checked={item.done}
              onChange={() => toggleItem(item.id)}
            />
            <span className={item.done ? "text-[#8f97a3] line-through" : "text-[#b8bec8]"}>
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
  const openCardDetail = useUiStore((s) => s.openCardDetail);
  if (!labels || labels.length === 0) return null;

  return (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {labels.map((label) => {
        const colors = getLabelClasses(label.color);
        return (
          <button
            key={label.id}
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              openCardDetail(cardId);
            }}
            className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${colors.bg} ${colors.text}`}
          >
            {label.name}
          </button>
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

const WORKFLOW_STATUS_BADGE_STYLES: Record<string, string> = {
  draft: "border-white/10 bg-white/[0.05] text-[#c2c7cf]",
  ready: "border-blue-500/30 bg-blue-500/10 text-blue-300",
  in_progress: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  discussion: "border-violet-500/30 bg-violet-500/10 text-violet-300",
  blocked: "border-red-500/30 bg-red-500/10 text-red-300",
  done: "border-emerald-500/25 bg-emerald-500/10 text-emerald-300",
  drop: "border-slate-500/30 bg-slate-500/10 text-slate-300",
};

const AGENT_STATUS_BADGE_STYLES: Record<string, string> = {
  queued: "border-blue-500/30 bg-blue-500/10 text-blue-300",
  running: "border-amber-500/30 bg-amber-500/10 text-amber-300",
};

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
  const isArchived = !!card.archivedAt;
  const agentStatus = getBoardCardAgentStatus({
    isAgentPending,
    isAgentRunning,
  });
  const statusKey = BOARD_STATUS_LABEL_KEYS[card.status] ?? "board.status.draft";
  const agentStatusKey = agentStatus ? BOARD_AGENT_STATUS_LABEL_KEYS[agentStatus] : null;
  const isChatCard = card.kind === "chat";
  const typeKey = isChatCard ? getBoardCardTypeLabelKey(card.kind) : null;
  const unreadComments = hasUnreadComments(card, currentUserId, lastReadAt);
  const hasMembers = (card.memberIds?.length ?? 0) > 0;

  return (
    <div
      data-card-id={card.id}
      className={`rounded-[7px] border border-white/[0.06] bg-[#141516] p-2.5 ${isDragOverlay ? "cursor-grabbing rotate-[2deg] scale-[1.02] shadow-2xl shadow-black/50 ring-1 ring-primary/30" : "cursor-pointer transition-all duration-[400ms] [transition-timing-function:cubic-bezier(0.16,1,0.3,1)] hover:bg-[#1c1d1f] hover:border-white/[0.1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 active:scale-[0.98]"} ${agentError ? "border-red-500/40" : isAgentRunning ? "border-amber-500/40" : isAgentPending ? "border-[#5e6ad2]/30" : ""} ${isArchived ? "border-dashed bg-[#101112]" : ""}`}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {typeKey && (
          <span className="inline-flex shrink-0 items-center rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-semibold text-[#d8dde5]">
            {t(typeKey)}
          </span>
        )}
        <span
          className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${WORKFLOW_STATUS_BADGE_STYLES[card.status] ?? "border-white/10 bg-white/[0.05] text-[#c2c7cf]"}`}
          title={t(statusKey)}
        >
          {t(statusKey)}
        </span>
        {agentStatusKey && agentStatus && (
          <span
            className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${AGENT_STATUS_BADGE_STYLES[agentStatus] ?? "border-white/10 bg-white/[0.05] text-[#c2c7cf]"}`}
            title={t(agentStatusKey)}
          >
            {t(agentStatusKey)}
          </span>
        )}
        {unreadComments && (
          <span
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-[10px] font-semibold text-red-300"
            title={t("board.unreadComments")}
            aria-label={t("board.unreadComments")}
          >
            <MessageSquare className="h-3 w-3" />
            {t("board.unreadComments")}
          </span>
        )}
        {isArchived && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-dashed border-muted-foreground/50 px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
            {t("board.archived")}
          </span>
        )}
      </div>

      <div className="mt-2 flex items-start gap-2">
        <p className={`line-clamp-2 flex-1 text-sm font-[510] leading-[1.4] text-[#d0d6e0] ${isArchived ? "line-through decoration-muted-foreground/60" : ""}`}>{card.name}</p>
      </div>

      {card.status === "blocked" && card.blockerReason && (
        <p className="mt-1.5 line-clamp-2 text-[11px] font-medium text-red-400">{card.blockerReason}</p>
      )}

      {agentError && (
        <div className="mt-1.5 flex items-start gap-1.5">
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

      {hasMembers && (
        <div className="mt-1.5">
          <CardMembers
            memberIds={card.memberIds ?? []}
            activeAgentId={isAgentRunning ? card.assigneeId : null}
          />
        </div>
      )}

      {card.kind !== "chat" && <CardChecklist card={card} items={checklistItems} />}

      {(blockedByIds.length > 0 || blocksIds.length > 0) && (
        <div className="mt-1.5 flex items-center gap-2 text-[10px] text-[#98a1ad]">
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

      {card.dueDate && (
        <div className="mt-2 flex items-center gap-1 text-[11px] text-[#98a1ad]">
          <Calendar className="h-3 w-3" />
          {parseUTC(card.dueDate).toLocaleDateString(locale)}
        </div>
      )}

    </div>
  );
}

export function CardItem({ card, index }: { card: CardWithMembers; index: number }) {
  const openCardDetail = useUiStore((s) => s.openCardDetail);

  const { ref, isDragging } = useSortable({
    id: card.id,
    index,
    type: "card",
    accept: "card",
    group: card.listId,
    data: { type: "card", card },
    disabled: isCardDragDisabled(card),
    plugins: SORTABLE_PLUGINS,
  });

  return (
    <div
      ref={ref}
      style={{ opacity: isDragging ? 0.5 : 1 }}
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
