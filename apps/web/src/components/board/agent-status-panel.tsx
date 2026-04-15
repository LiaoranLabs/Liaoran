import { useProjectAgents } from "@/hooks/use-project-agents";
import { type Agent, useProviders } from "@/hooks/use-agents";
import { useUiStore } from "@/stores/ui";
import { AgentFormDialog } from "@/components/project/agent-team-list";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  AlertTriangle, Bot, ChevronDown, ChevronUp,
  LayoutList, MessageSquare, Settings,
} from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/api/client";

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

// ─── Sub-components ──────────────────────────────────────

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
  providerConfigured,
  compact = false,
}: {
  agent: Agent;
  projectId: string;
  providerConfigured: boolean;
  compact?: boolean;
}) {
  const { boardId } = useParams();
  const navigate = useNavigate();
  const openNewChat = useUiStore((s) => s.openNewChat);
  const [editOpen, setEditOpen] = useState(false);
  const { data: assignedCards = [] } = useAgentCards(agent.id);

  const activeCards = assignedCards.filter((c) => c.status !== "done");
  const hasWork = activeCards.length > 0;
  const isWorking = activeCards.some((c) => c.status === "in_progress");

  const statusColor = !providerConfigured
    ? "bg-orange-500"
    : isWorking
      ? "bg-green-500"
      : hasWork
        ? "bg-blue-400"
        : "bg-muted-foreground/40";

  return (
    <div
      className={`rounded-md border overflow-hidden cursor-pointer transition-colors hover:bg-muted/50 ${
        providerConfigured ? "border-border bg-background" : "border-orange-500/40 bg-orange-500/5"
      }`}
      onClick={() => navigate(`/projects/${projectId}/agents/${agent.id}`)}
    >
      {/* Header */}
      <div className="flex items-center gap-1.5 px-2 py-1.5">
        <div className="relative shrink-0">
          {providerConfigured ? (
            <Bot className="h-3.5 w-3.5 text-muted-foreground" />
          ) : (
            <Tooltip>
              <TooltipTrigger>
                <AlertTriangle className="h-3.5 w-3.5 text-orange-500" />
              </TooltipTrigger>
              <TooltipContent>
                Provider not configured — click settings to fix
              </TooltipContent>
            </Tooltip>
          )}
          <span className={`absolute -bottom-0.5 -right-0.5 h-1.5 w-1.5 rounded-full border border-background ${statusColor}`} />
        </div>
        <span className={`flex-1 min-w-0 truncate text-[13px] font-[510] ${!providerConfigured ? "text-orange-400" : ""}`}>{agent.name}</span>
        <div className="flex shrink-0 items-center" onClick={(e) => e.stopPropagation()}>
          {boardId && (
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => openNewChat(agent.id, agent.name)}
              title={`Chat with ${agent.name}`}
            >
              <MessageSquare className="h-3 w-3" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={() => setEditOpen(true)}
            title="Agent settings"
          >
            <Settings className="h-3 w-3" />
          </Button>
        </div>
      </div>
      {editOpen && (
        <AgentFormDialog
          agent={agent}
          projectId={projectId}
          mode="edit"
          open
          onOpenChange={(open) => { if (!open) setEditOpen(false); }}
        />
      )}

      {/* Assigned cards */}
      {activeCards.length > 0 && (
        <div className="border-t border-border px-2 py-1.5 space-y-0.5 min-w-0 overflow-hidden">
          {activeCards.map((card) => (
            <CardRow key={card.id} card={card} compact={compact} />
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Panel ───────────────────────────────────────────────

export function AgentStatusPanel({ projectId, variant = "panel" }: { projectId: string; variant?: "panel" | "sidebar" }) {
  const { data: assignments = [] } = useProjectAgents(projectId);
  const { data: providers = [] } = useProviders();
  const [collapsed, setCollapsed] = useState(false);

  const configuredProviders = new Set(
    providers.filter((p) => p.configured).map((p) => p.name)
  );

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
              agent={a.agent as Agent}
              projectId={projectId}
              providerConfigured={configuredProviders.has((a.agent as Agent).botConfig?.provider ?? "")}
              compact={isSidebar}
            />
          ))}
        </div>
      )}
    </div>
  );
}
