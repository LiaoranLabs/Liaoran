import { useProjectAgents } from "@/hooks/use-project-agents";
import { type AgentTask } from "@/hooks/use-agents";
import { useAgentLogStore } from "@/stores/agent-logs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Bot, ChevronDown, ChevronUp, Loader2, CheckCircle2, XCircle, Clock, Terminal } from "lucide-react";
import { useState } from "react";
import { ContextMeter } from "@/components/agent/ContextMeter";

function relativeTime(timestamp: string | null): string {
  if (!timestamp) return "";
  const diff = Date.now() - new Date(timestamp).getTime();
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

function AgentTaskRow({ task }: { task: AgentTask }) {
  const openTerminal = useAgentLogStore((s) => s.openTerminal);
  const tokens = (task.totalInputTokens ?? 0) + (task.totalOutputTokens ?? 0);

  return (
    <div className="flex items-center gap-2 rounded px-2 py-1 text-xs hover:bg-muted/50">
      {task.status === "running" && <Loader2 className="h-3 w-3 shrink-0 animate-spin text-primary" />}
      {task.status === "pending" && <Clock className="h-3 w-3 shrink-0 text-muted-foreground" />}
      {task.status === "completed" && <CheckCircle2 className="h-3 w-3 shrink-0 text-green-500" />}
      {task.status === "failed" && <XCircle className="h-3 w-3 shrink-0 text-destructive" />}

      <span className="flex-1 truncate text-muted-foreground">
        {task.status === "running" ? "Working..." : task.status === "pending" ? "Queued" : task.status}
        {task.startedAt && ` ${relativeTime(task.startedAt)}`}
      </span>

      {tokens > 0 && task.contextWindow && (
        <ContextMeter usedTokens={tokens} maxTokens={task.contextWindow} />
      )}

      {(task.status === "running" || task.status === "completed" || task.status === "failed") && (
        <Button
          variant="ghost"
          size="icon-xs"
          className="shrink-0"
          onClick={() => openTerminal(task.id)}
          title="Open terminal"
        >
          <Terminal className="h-3 w-3" />
        </Button>
      )}
    </div>
  );
}

function AgentRowInner({ agent }: { agent: { id: string; name: string } }) {
  // Fetch recent tasks for this agent (poll every 5s via the existing hook behavior)
  // We reuse useAgentTasks but it's per-card — we need a per-agent query instead
  // For now, query all tasks and filter client-side
  const [expanded, setExpanded] = useState(false);

  // We'll use a dedicated query for agent tasks
  const { data: allTasks = [] } = useAgentTasksByAgent(agent.id);

  const runningTask = allTasks.find((t) => t.status === "running");
  const pendingTask = allTasks.find((t) => t.status === "pending");
  const recentCompleted = allTasks
    .filter((t) => t.status === "completed" || t.status === "failed")
    .slice(0, 3);

  const status = runningTask ? "working" : pendingTask ? "queued" : "idle";

  const statusColor = {
    working: "bg-green-500",
    queued: "bg-blue-400",
    idle: "bg-muted-foreground/40",
  }[status];

  const activeTask = runningTask ?? pendingTask;

  return (
    <div className="rounded-md border border-border bg-background">
      <div
        className="flex cursor-pointer items-center gap-2.5 px-3 py-2"
        onClick={() => setExpanded(!expanded)}
      >
        <div className="relative">
          <Bot className="h-4 w-4 text-muted-foreground" />
          <span className={`absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full border border-background ${statusColor}`} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium truncate">{agent.name}</span>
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
        {expanded ? (
          <ChevronUp className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        )}
      </div>

      {expanded && (
        <div className="border-t border-border px-2 py-1.5 space-y-0.5">
          {activeTask && <AgentTaskRow task={activeTask} />}
          {recentCompleted.length > 0 && (
            <>
              {!activeTask && recentCompleted.length > 0 && (
                <p className="px-2 pt-1 text-[10px] text-muted-foreground uppercase tracking-wider">Recent</p>
              )}
              {recentCompleted.map((task) => (
                <AgentTaskRow key={task.id} task={task} />
              ))}
            </>
          )}
          {!activeTask && recentCompleted.length === 0 && (
            <p className="px-2 py-2 text-xs text-muted-foreground">No recent tasks</p>
          )}
        </div>
      )}
    </div>
  );
}

// Hook to fetch tasks for a specific agent
import { useQuery } from "@tanstack/react-query";
import { api } from "@/api/client";

function useAgentTasksByAgent(agentId: string) {
  return useQuery({
    queryKey: ["agent-tasks-by-agent", agentId],
    queryFn: () => api.get<AgentTask[]>(`/agents/tasks?agentId=${agentId}`),
    enabled: !!agentId,
    refetchInterval: 5000,
  });
}

export function AgentStatusPanel({ projectId }: { projectId: string }) {
  const { data: assignments = [] } = useProjectAgents(projectId);
  const [collapsed, setCollapsed] = useState(false);

  if (assignments.length === 0) return null;

  return (
    <div className="flex flex-col border-l border-border bg-background/50">
      <div
        className="flex cursor-pointer items-center gap-2 px-3 py-2 border-b border-border"
        onClick={() => setCollapsed(!collapsed)}
      >
        <Bot className="h-4 w-4 text-muted-foreground" />
        <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider flex-1">
          Agents ({assignments.length})
        </span>
        {collapsed ? (
          <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
        ) : (
          <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
        )}
      </div>
      {!collapsed && (
        <div className="w-64 overflow-y-auto p-2 space-y-2">
          {assignments.map((a) => (
            <AgentRowInner
              key={a.agentId}
              agent={{ id: a.agentId, name: a.agent.name }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
