import { parseUTC } from "@/lib/utils";
import type { Card } from "@liaoran/shared";
import { useCardLabels, getLabelClasses } from "@/hooks/use-labels";
import { useUiStore } from "@/stores/ui";
import { useAgentLogStore } from "@/stores/agent-logs";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { AlertTriangle, Bot, Clock, Calendar, Link2, RotateCw } from "lucide-react";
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
            className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-medium ${colors.bg} ${colors.text}`}
          >
            {label.name}
          </span>
        );
      })}
    </div>
  );
}

const STATUS_STYLES: Record<string, { dot: string; label: string }> = {
  draft:       { dot: "bg-[#62666d]", label: "Draft" },
  ready:       { dot: "bg-[#5e6ad2]", label: "Ready" },
  in_progress: { dot: "bg-amber-500 animate-pulse", label: "In Progress" },
  discussion:  { dot: "bg-violet-500 animate-pulse", label: "Discussion" },
  blocked:     { dot: "bg-red-500 animate-pulse", label: "Blocked" },
  done:        { dot: "bg-[#10b981]", label: "Done" },
};

export function CardItem({ card }: { card: Card }) {
  const openCardDetail = useUiStore((s) => s.openCardDetail);
  const blockedByIds = parseJsonArray(card.blockedBy);
  const blocksIds = parseJsonArray(card.blocks);
  const isAgentPending = useAgentLogStore((s) => s.pendingCardIds.has(card.id));
  const isAgentRunning = useAgentLogStore((s) => s.runningCardIds.has(card.id));
  const failedInfo = useAgentLogStore((s) => s.failedCards.get(card.id));
  const agentError = failedInfo?.error;

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: card.id, data: { type: "card", card }, disabled: card.status === "in_progress" });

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
      data-card-id={card.id}
      className={`cursor-pointer rounded-[8px] border border-[#1c1d1f] bg-[#141516] p-3 transition-all duration-200 hover:bg-[#1c1d1f] hover:border-[#2a2b2f] hover:shadow-md hover:shadow-black/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 active:scale-[0.98] ${agentError ? "border-red-500/40" : isAgentRunning ? "border-amber-500/40" : isAgentPending ? "border-[#5e6ad2]/30" : ""} ${card.archivedAt ? "opacity-50" : ""}`}
    >
      <div className="flex items-center gap-2">
        <span
          className={`h-2 w-2 shrink-0 rounded-full ${STATUS_STYLES[card.status ?? "draft"]?.dot ?? "bg-zinc-500"}`}
          title={STATUS_STYLES[card.status ?? "draft"]?.label ?? "Draft"}
        />
        <p className="flex-1 min-w-0 truncate text-sm font-medium">{card.name}</p>
        {card.kind === "execution" && (
          <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
            execution
          </span>
        )}
        {isAgentRunning && (
          <span className="flex items-center gap-1 shrink-0 rounded-full bg-amber-500/10 px-1.5 py-0.5 text-amber-500" title="Agent running">
            <Bot className="h-3 w-3 animate-pulse" />
          </span>
        )}
        {isAgentPending && !isAgentRunning && (
          <span className="flex items-center gap-1 shrink-0 rounded-full bg-blue-500/10 px-1.5 py-0.5 text-blue-500" title="Agent queued">
            <Clock className="h-3 w-3" />
          </span>
        )}
        {agentError && (
          <span className="flex items-center gap-1 shrink-0 rounded-full bg-red-500/10 px-1.5 py-0.5 text-red-500" title={agentError}>
            <AlertTriangle className="h-3 w-3" />
          </span>
        )}
        {card.archivedAt && (
          <span className="text-[10px] text-muted-foreground">(archived)</span>
        )}
      </div>
      {card.status === "blocked" && card.blockerReason && (
        <p className="mt-1 text-[11px] text-red-400 line-clamp-2">{card.blockerReason}</p>
      )}
      {agentError && (
        <div className="mt-1 flex items-start gap-1.5">
          <p className="flex-1 text-[11px] text-red-400 line-clamp-2">Agent failed: {agentError}</p>
          {failedInfo?.agentId && (
            <button
              className="shrink-0 rounded p-0.5 text-red-400 hover:bg-red-500/10 hover:text-red-300"
              title="Retry agent"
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
            <span className="text-orange-400">← {blockedByIds.length} blocker{blockedByIds.length !== 1 ? "s" : ""}</span>
          )}
          {blocksIds.length > 0 && (
            <span className="text-blue-400">→ blocks {blocksIds.length}</span>
          )}
        </div>
      )}
      <CardLabels cardId={card.id} />
      {card.dueDate && (
        <div className="mt-2 flex items-center gap-1 text-xs text-muted-foreground">
          <Calendar className="h-3 w-3" />
          {parseUTC(card.dueDate).toLocaleDateString()}
        </div>
      )}
    </div>
  );
}
