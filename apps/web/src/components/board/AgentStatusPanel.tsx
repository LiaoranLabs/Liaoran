import { useProjectAgents } from "@/hooks/use-project-agents";
import { type AgentTask } from "@/hooks/use-agents";
import { useCreateCard, useUpdateCard } from "@/hooks/use-cards";
import { useLists, useCreateList } from "@/hooks/use-lists";
import { useAgentLogStore } from "@/stores/agent-logs";
import { useUiStore } from "@/stores/ui";
import { POSITION_GAP } from "@liaoran/shared";
import type { Card } from "@liaoran/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Bot, ChevronDown, ChevronUp, Loader2, CheckCircle2, XCircle,
  Clock, Terminal, LayoutList, MessageSquare,
} from "lucide-react";
import { useState } from "react";
import { useParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";


function relativeTime(timestamp: string | null): string {
  if (!timestamp) return "";
  const diff = Date.now() - new Date(timestamp).getTime();
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

const STATUS_COLORS: Record<string, string> = {
  draft: "text-muted-foreground",
  ready: "text-blue-400",
  in_progress: "text-primary",
  blocked: "text-orange-400",
  done: "text-green-500",
  discussion: "text-yellow-400",
};

// ─── Hooks ───────────────────────────────────────────────

interface AgentCard {
  id: string;
  name: string;
  status: string;
  listId: string;
}

function useAgentCards(agentId: string) {
  return useQuery({
    queryKey: ["agent-cards", agentId],
    queryFn: () => api.get<AgentCard[]>(`/agents/${agentId}/cards`),
    enabled: !!agentId,
    refetchInterval: 10000,
  });
}

function useAgentTasksByAgent(agentId: string) {
  return useQuery({
    queryKey: ["agent-tasks-by-agent", agentId],
    queryFn: () => api.get<AgentTask[]>(`/agents/tasks?agentId=${agentId}`),
    enabled: !!agentId,
    refetchInterval: 5000,
  });
}

// ─── Sub-components ──────────────────────────────────────

function AgentTaskRow({
  task,
  cardName,
  compact = false,
}: {
  task: AgentTask;
  cardName?: string;
  compact?: boolean;
}) {
  const openTerminal = useAgentLogStore((s) => s.openTerminal);
  const openCardDetail = useUiStore((s) => s.openCardDetail);

  const statusIcon = {
    running: <Loader2 className="h-3 w-3 shrink-0 animate-spin text-primary" />,
    pending: <Clock className="h-3 w-3 shrink-0 text-muted-foreground" />,
    completed: <CheckCircle2 className="h-3 w-3 shrink-0 text-green-500" />,
    failed: <XCircle className="h-3 w-3 shrink-0 text-destructive" />,
  }[task.status];

  const label = task.summary
    ?? cardName
    ?? `${task.status === "running" ? "Working" : task.status === "pending" ? "Queued" : task.status}${task.startedAt ? ` ${relativeTime(task.startedAt)}` : ""}`;

  const canClick = cardName && task.cardId;
  const handleClick = canClick ? () => openCardDetail(task.cardId!) : undefined;
  const tooltip = task.summary ? `${task.summary}${cardName ? ` — ${cardName}` : ""}` : cardName;

  if (compact) {
    return (
      <div className="rounded px-2 py-1 text-[11px] hover:bg-muted/50 min-w-0">
        <div className="flex items-start gap-1.5 min-w-0">
          {statusIcon}
          <div
            className={`min-w-0 flex-1 break-words leading-tight ${canClick ? "cursor-pointer hover:text-foreground" : ""} text-muted-foreground`}
            onClick={handleClick}
            title={tooltip}
          >
            {label}
          </div>
          {(task.status === "running" || task.status === "completed" || task.status === "failed") && (
            <Button
              variant="ghost"
              size="icon-xs"
              className="shrink-0"
              onClick={(e) => { e.stopPropagation(); openTerminal(task.id); }}
              title="Open terminal"
            >
              <Terminal className="h-3 w-3" />
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="rounded px-2 py-0.5 text-[11px] hover:bg-muted/50 min-w-0">
      <div className="flex items-center gap-1.5 min-w-0">
        {statusIcon}
        <span
          className={`flex-1 min-w-0 truncate ${canClick ? "cursor-pointer hover:text-foreground" : ""} text-muted-foreground`}
          onClick={handleClick}
          title={tooltip}
        >
          {label}
        </span>
        {(task.status === "running" || task.status === "completed" || task.status === "failed") && (
          <Button
            variant="ghost"
            size="icon-xs"
            className="shrink-0"
            onClick={(e) => { e.stopPropagation(); openTerminal(task.id); }}
            title="Open terminal"
          >
            <Terminal className="h-3 w-3" />
          </Button>
        )}
      </div>
    </div>
  );
}

function CardRow({ card, compact = false }: { card: AgentCard; compact?: boolean }) {
  const openCardDetail = useUiStore((s) => s.openCardDetail);

  if (compact) {
    return (
      <div
        className="flex items-start gap-1.5 rounded px-2 py-1 text-[11px] cursor-pointer hover:bg-muted/50 min-w-0"
        onClick={() => openCardDetail(card.id)}
      >
        <LayoutList className="h-3 w-3 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <div className="break-words leading-tight" title={card.name}>{card.name}</div>
          <div className={`mt-0.5 text-[10px] ${STATUS_COLORS[card.status] ?? "text-muted-foreground"}`}>
            {card.status}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="flex items-center gap-1.5 rounded px-2 py-0.5 text-[11px] cursor-pointer hover:bg-muted/50 min-w-0"
      onClick={() => openCardDetail(card.id)}
    >
      <LayoutList className="h-3 w-3 shrink-0 text-muted-foreground" />
      <span className="flex-1 min-w-0 truncate" title={card.name}>{card.name}</span>
      <span className={`text-[10px] ${STATUS_COLORS[card.status] ?? "text-muted-foreground"}`}>
        {card.status}
      </span>
    </div>
  );
}

// ─── Agent row ───────────────────────────────────────────

function AgentRow({
  agent,
  projectId,
  compact = false,
}: {
  agent: { id: string; name: string };
  projectId: string;
  compact?: boolean;
}) {
  const { boardId } = useParams();
  const queryClient = useQueryClient();
  const createList = useCreateList();
  const createCard = useCreateCard();
  const updateCard = useUpdateCard();
  const openCardDetail = useUiStore((s) => s.openCardDetail);
  const { data: lists = [] } = useLists(boardId ?? "");
  const [showHistory, setShowHistory] = useState(false);

  const { data: allTasks = [] } = useAgentTasksByAgent(agent.id);
  const { data: assignedCards = [] } = useAgentCards(agent.id);

  async function handleStartChat() {
    if (!boardId) return;

    let chatList = lists.find((l) => l.kind === "chat");
    if (!chatList) {
      const lastPosition = lists.length > 0 ? lists[lists.length - 1].position : 0;
      chatList = await createList.mutateAsync({
        boardId,
        name: "Chat",
        position: lastPosition + POSITION_GAP,
        kind: "chat",
      });
    }

    const chatCards = queryClient.getQueryData<Card[]>(["cards", { listId: chatList.id }]) ?? [];
    const lastCardPosition = chatCards.length > 0 ? chatCards[chatCards.length - 1].position : 0;

    const card = await createCard.mutateAsync({
      listId: chatList.id,
      name: `Chat with ${agent.name}`,
      position: lastCardPosition + POSITION_GAP,
    });

    await updateCard.mutateAsync({
      cardId: card.id,
      assigneeId: agent.id,
      status: "discussion",
    });

    openCardDetail(card.id);
  }

  const runningTask = allTasks.find((t) => t.status === "running");
  const pendingTask = allTasks.find((t) => t.status === "pending");
  const recentCompleted = allTasks
    .filter((t) => t.status === "completed" || t.status === "failed")
    .slice(0, 3);

  const status = runningTask ? "working" : pendingTask ? "queued" : "idle";
  const activeTask = runningTask ?? pendingTask;

  const statusColor = {
    working: "bg-green-500",
    queued: "bg-blue-400",
    idle: "bg-muted-foreground/40",
  }[status];

  const activeCards = assignedCards.filter((c) => c.status !== "done");

  return (
    <div className="rounded-md border border-border bg-background overflow-hidden min-w-0">
      {/* Header */}
      <div className="flex items-center gap-2.5 px-3 py-2 min-w-0">
        <div className="relative shrink-0">
          <Bot className="h-4 w-4 text-muted-foreground" />
          <span className={`absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full border border-background ${statusColor}`} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-sm font-medium truncate min-w-0">{agent.name}</span>
            {status === "working" && (
              <Badge variant="default" className="text-[10px] px-1.5 py-0">
                <Loader2 className="mr-1 h-2.5 w-2.5 animate-spin" />
                Working
              </Badge>
            )}
            {status === "queued" && (
              <Badge variant="secondary" className="text-[10px] px-1.5 py-0">Queued</Badge>
            )}
            {status === "idle" && (
              <Badge variant="outline" className="text-[10px] px-1.5 py-0 text-muted-foreground">Idle</Badge>
            )}
          </div>
        </div>
        {boardId && (
          <Button
            variant="ghost"
            size="icon-xs"
            className="shrink-0"
            onClick={handleStartChat}
            title={`Chat with ${agent.name}`}
          >
            <MessageSquare className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>

      {/* Always visible: assigned cards + active task */}
      {(activeCards.length > 0 || activeTask) && (
        <div className="border-t border-border px-2 py-1.5 space-y-0.5 min-w-0 overflow-hidden">
          {/* Active task with card name from API */}
          {activeTask && (
            <AgentTaskRow task={activeTask} cardName={activeTask.cardName ?? undefined} compact={compact} />
          )}

          {/* Other assigned cards (not the one being worked on) */}
          {activeCards
            .filter((c) => c.id !== activeTask?.cardId)
            .map((card) => (
              <CardRow key={card.id} card={card} compact={compact} />
            ))}
        </div>
      )}

      {/* Expandable: recent task history with card names */}
      {recentCompleted.length > 0 && (
        <div className="border-t border-border">
          <div
            className="flex cursor-pointer items-center gap-1 px-3 py-1 text-[10px] text-muted-foreground hover:text-foreground"
            onClick={() => setShowHistory(!showHistory)}
          >
            {showHistory ? <ChevronUp className="h-2.5 w-2.5" /> : <ChevronDown className="h-2.5 w-2.5" />}
            <span className="uppercase tracking-wider">History ({recentCompleted.length})</span>
          </div>
          {showHistory && (
            <div className="px-2 pb-1.5 space-y-0.5">
              {recentCompleted.map((task) => (
                <AgentTaskRow key={task.id} task={task} cardName={task.cardName ?? undefined} compact={compact} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Panel ───────────────────────────────────────────────

export function AgentStatusPanel({ projectId, variant = "panel" }: { projectId: string; variant?: "panel" | "sidebar" }) {
  const { data: assignments = [] } = useProjectAgents(projectId);
  const [collapsed, setCollapsed] = useState(false);

  if (assignments.length === 0) return null;

  const isSidebar = variant === "sidebar";

  return (
    <div className={isSidebar ? "w-full overflow-hidden" : "flex flex-col border-l border-border bg-background/50"}>
      <div
        className={`flex cursor-pointer items-center gap-2 ${isSidebar ? "px-2" : "px-3"} py-2 ${isSidebar ? "" : "border-b border-border"}`}
        onClick={() => setCollapsed(!collapsed)}
      >
        <Bot className="h-4 w-4 text-muted-foreground" />
        <span className={`${isSidebar ? "text-[11px] font-[510] text-[#62666d]" : "text-xs font-medium text-muted-foreground"} uppercase tracking-wider flex-1`}>
          Agents ({assignments.length})
        </span>
        {collapsed ? (
          <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
        ) : (
          <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
        )}
      </div>
      {!collapsed && (
        <div className={isSidebar ? "space-y-1.5 mt-1 overflow-hidden" : "w-64 overflow-y-auto p-2 space-y-2"}>
          {assignments.map((a) => (
            <AgentRow
              key={a.agentId}
              agent={{ id: a.agentId, name: a.agent.name }}
              projectId={projectId}
              compact={isSidebar}
            />
          ))}
        </div>
      )}
    </div>
  );
}
