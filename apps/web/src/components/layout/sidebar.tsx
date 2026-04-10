import { useBoards } from "@/hooks/use-boards";
import { useCreateProject, useProjects } from "@/hooks/use-projects";
import { useProjectAgents } from "@/hooks/use-project-agents";
import { type AgentTask } from "@/hooks/use-agents";
import { AgentTemplatePicker, type TemplateOverride } from "@/components/agent/agent-template-picker";
import { ContextMeter } from "@/components/agent/ContextMeter";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";
import { useChatStore } from "@/stores/chat";
import { useAgentLogStore } from "@/stores/agent-logs";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/api/client";
import {
  Bot, CheckCircle2, ChevronDown, ChevronRight, Clock, FolderKanban,
  LayoutDashboard, LayoutList, Loader2, MessageSquare, Plus, Terminal, XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router";

function SidebarAgentItem({
  agent,
  projectId,
}: {
  agent: { id: string; name: string };
  projectId: string;
}) {
  const openChat = useChatStore((s) => s.openChat);
  const runningCardIds = useAgentLogStore((s) => s.runningCardIds);
  const pendingCardIds = useAgentLogStore((s) => s.pendingCardIds);

  // Simple status detection — not per-agent accurate, but good enough for sidebar
  const isWorking = runningCardIds.size > 0;
  const isPending = pendingCardIds.size > 0;

  return (
    <div
      className="group flex items-center gap-2 rounded-[6px] px-2 py-1 text-[13px] font-[510] text-[#8a8f98] transition-colors hover:bg-[#1a1b1d] hover:text-[#d0d6e0] cursor-pointer"
      onClick={() => openChat(projectId, agent.id, agent.name)}
      title={`Chat with ${agent.name}`}
    >
      <div className="relative shrink-0">
        <Bot className="h-3 w-3" />
        {isWorking && (
          <span className="absolute -bottom-0.5 -right-0.5 h-1.5 w-1.5 rounded-full bg-green-500 border border-[#0f1011]" />
        )}
        {!isWorking && isPending && (
          <span className="absolute -bottom-0.5 -right-0.5 h-1.5 w-1.5 rounded-full bg-blue-400 border border-[#0f1011]" />
        )}
      </div>
      <span className="flex-1 truncate">{agent.name}</span>
      {isWorking && <Loader2 className="h-2.5 w-2.5 shrink-0 animate-spin text-green-500" />}
      <MessageSquare className="h-3 w-3 shrink-0 opacity-0 group-hover:opacity-100 text-muted-foreground" />
    </div>
  );
}

function SidebarAgentList({ projectId }: { projectId: string }) {
  const { data: assignments = [] } = useProjectAgents(projectId);
  if (assignments.length === 0) return null;

  return (
    <div className="mt-1 space-y-0.5">
      <span className="px-2 text-[10px] font-[510] uppercase tracking-wide text-[#62666d]">
        Agents
      </span>
      {assignments.map((a) => (
        <SidebarAgentItem
          key={a.agentId}
          agent={{ id: a.agentId, name: a.agent.name }}
          projectId={projectId}
        />
      ))}
    </div>
  );
}

// ─── Full Agents Section (all projects) ──────────────────

interface AgentCard { id: string; name: string; status: string }

function useAgentTasksByAgent(agentId: string) {
  return useQuery({
    queryKey: ["agent-tasks-by-agent", agentId],
    queryFn: () => api.get<AgentTask[]>(`/agents/tasks?agentId=${agentId}`),
    enabled: !!agentId,
    refetchInterval: 5000,
  });
}

function useAgentCards(agentId: string) {
  return useQuery({
    queryKey: ["agent-cards", agentId],
    queryFn: () => api.get<AgentCard[]>(`/agents/${agentId}/cards`),
    enabled: !!agentId,
    refetchInterval: 10000,
  });
}

function relativeTime(ts: string | null): string {
  if (!ts) return "";
  const diff = Date.now() - new Date(ts).getTime();
  if (diff < 60_000) return "now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  return `${Math.floor(diff / 86_400_000)}d`;
}

function SidebarTaskRow({ task }: { task: AgentTask }) {
  const openTerminal = useAgentLogStore((s) => s.openTerminal);
  const openCardDetail = useUiStore((s) => s.openCardDetail);
  const tokens = (task.totalInputTokens ?? 0) + (task.totalOutputTokens ?? 0);

  const icon = {
    running: <Loader2 className="h-2.5 w-2.5 shrink-0 animate-spin text-green-500" />,
    pending: <Clock className="h-2.5 w-2.5 shrink-0 text-muted-foreground" />,
    completed: <CheckCircle2 className="h-2.5 w-2.5 shrink-0 text-green-500" />,
    failed: <XCircle className="h-2.5 w-2.5 shrink-0 text-red-400" />,
  }[task.status];

  const label = task.kind === "chat"
    ? `💬 Chat`
    : (task.cardName ?? task.status);

  return (
    <div className="group rounded px-2 py-1 text-[11px] hover:bg-[#1a1b1d]">
      <div className="flex items-start gap-1.5">
        <span className="mt-0.5">{icon}</span>
        <span
          className={cn(
            "flex-1 break-words leading-[1.4] text-[#8a8f98]",
            task.cardId && task.cardName && "cursor-pointer hover:text-[#d0d6e0]"
          )}
          onClick={task.cardId ? () => openCardDetail(task.cardId!) : undefined}
          title={label}
        >
          {label}
        </span>
        <button
          className="mt-0.5 shrink-0 opacity-0 group-hover:opacity-100 text-[#62666d] hover:text-[#d0d6e0]"
          onClick={(e) => { e.stopPropagation(); openTerminal(task.id); }}
          title="Terminal"
        >
          <Terminal className="h-2.5 w-2.5" />
        </button>
      </div>
      {(tokens > 0 || task.startedAt) && (
        <div className="ml-4 mt-0.5 flex items-center gap-2 text-[10px] text-[#62666d]">
          {task.startedAt && <span>{relativeTime(task.startedAt)}</span>}
          {tokens > 0 && <span>{tokens >= 1000 ? `${(tokens / 1000).toFixed(0)}k` : tokens} tok</span>}
          {(task.totalCost ?? 0) > 0 && <span>${task.totalCost!.toFixed(2)}</span>}
          {tokens > 0 && task.contextWindow && (
            <ContextMeter usedTokens={tokens} maxTokens={task.contextWindow} className="scale-75 origin-left" />
          )}
        </div>
      )}
    </div>
  );
}

function SidebarFullAgent({ agent, projectId }: { agent: { id: string; name: string }; projectId: string }) {
  const [expanded, setExpanded] = useState(false);
  const openChat = useChatStore((s) => s.openChat);

  const { data: allTasks = [] } = useAgentTasksByAgent(agent.id);
  const { data: assignedCards = [] } = useAgentCards(agent.id);

  const runningTask = allTasks.find((t) => t.status === "running");
  const pendingTask = allTasks.find((t) => t.status === "pending");
  const recentTasks = allTasks
    .filter((t) => t.status === "completed" || t.status === "failed")
    .slice(0, 5);
  const activeTask = runningTask ?? pendingTask;
  const activeCards = assignedCards.filter((c) => c.status !== "done");

  const status = runningTask ? "working" : pendingTask ? "queued" : "idle";
  const dotColor = { working: "bg-green-500", queued: "bg-blue-400", idle: "bg-[#62666d]" }[status];

  return (
    <div>
      <div className="flex items-center">
        <button onClick={() => setExpanded(!expanded)} className="rounded-[4px] p-1 hover:bg-[#1a1b1d]">
          {expanded
            ? <ChevronDown className="h-3 w-3 text-[#62666d]" />
            : <ChevronRight className="h-3 w-3 text-[#62666d]" />}
        </button>
        <div className="flex flex-1 items-center gap-2 min-w-0 rounded-[6px] px-2 py-1 text-[13px] font-[510] text-[#d0d6e0]">
          <div className="relative shrink-0">
            <Bot className="h-3.5 w-3.5" />
            <span className={`absolute -bottom-0.5 -right-0.5 h-1.5 w-1.5 rounded-full border border-[#0f1011] ${dotColor}`} />
          </div>
          <span className="flex-1 truncate">{agent.name}</span>
          {status === "working" && <Loader2 className="h-2.5 w-2.5 animate-spin text-green-500" />}
        </div>
        <button
          onClick={() => openChat(projectId, agent.id, agent.name)}
          className="rounded-[4px] p-1 text-[#62666d] hover:bg-[#1a1b1d] hover:text-[#d0d6e0]"
          title={`Chat with ${agent.name}`}
        >
          <MessageSquare className="h-3 w-3" />
        </button>
      </div>

      {expanded && (
        <div className="ml-6 mt-0.5 space-y-1">
          {/* Active task */}
          {activeTask && <SidebarTaskRow task={activeTask} />}

          {/* Assigned cards */}
          {activeCards.filter((c) => c.id !== activeTask?.cardId).map((card) => (
            <div
              key={card.id}
              className="flex items-center gap-1.5 rounded px-2 py-0.5 text-[11px] text-[#8a8f98] cursor-pointer hover:bg-[#1a1b1d] hover:text-[#d0d6e0]"
              onClick={() => useUiStore.getState().openCardDetail(card.id)}
            >
              <LayoutList className="h-2.5 w-2.5 shrink-0" />
              <span className="flex-1 truncate">{card.name}</span>
              <span className="text-[10px] text-[#62666d]">{card.status}</span>
            </div>
          ))}

          {/* Recent task history */}
          {recentTasks.length > 0 && (
            <>
              <span className="block px-2 text-[10px] text-[#62666d]">History</span>
              {recentTasks.map((task) => (
                <SidebarTaskRow key={task.id} task={task} />
              ))}
            </>
          )}

          {!activeTask && activeCards.length === 0 && recentTasks.length === 0 && (
            <span className="block px-2 py-1 text-[11px] text-[#62666d]">No activity</span>
          )}
        </div>
      )}
    </div>
  );
}

function SidebarAgentsSection() {
  const { projectId } = useParams();
  const { data: projects } = useProjects();

  // Collect agents from all projects (or just the current one)
  const targetProjects = projectId
    ? projects?.filter((p) => p.id === projectId) ?? []
    : projects ?? [];

  return (
    <div className="mb-4">
      <div className="mb-2 flex items-center justify-between px-2">
        <span className="text-[11px] font-[510] uppercase tracking-wide text-[#62666d]">
          Agents
        </span>
      </div>
      {targetProjects.map((project) => (
        <SidebarAgentsSectionForProject key={project.id} projectId={project.id} projectName={project.name} showProjectName={targetProjects.length > 1} />
      ))}
    </div>
  );
}

function SidebarAgentsSectionForProject({ projectId, projectName, showProjectName }: { projectId: string; projectName: string; showProjectName: boolean }) {
  const { data: assignments = [] } = useProjectAgents(projectId);
  if (assignments.length === 0) return null;

  return (
    <div>
      {showProjectName && (
        <span className="block px-2 pb-1 text-[10px] text-[#62666d]">{projectName}</span>
      )}
      <div className="space-y-0.5">
        {assignments.map((a) => (
          <SidebarFullAgent key={a.agentId} agent={{ id: a.agentId, name: a.agent.name }} projectId={projectId} />
        ))}
      </div>
    </div>
  );
}

function ProjectItem({
  project,
  isExpanded,
  onToggle,
  currentProjectId,
  currentBoardId,
}: {
  project: { id: string; name: string };
  isExpanded: boolean;
  onToggle: () => void;
  currentProjectId?: string;
  currentBoardId?: string;
}) {
  const { data: boards } = useBoards(isExpanded ? project.id : "");

  return (
    <div>
      <div className="flex items-center">
        <button
          onClick={onToggle}
          className="rounded-[4px] p-1 hover:bg-[#1a1b1d]"
        >
          <ChevronRight
            className={cn(
              "h-3 w-3 transition-transform",
              isExpanded && "rotate-90"
            )}
          />
        </button>
        <Link
          to={`/projects/${project.id}`}
          className={cn(
            "flex flex-1 items-center gap-2 rounded-[6px] px-2 py-1.5 text-[13px] font-[510] text-[#d0d6e0] transition-colors hover:bg-[#1a1b1d] hover:text-[#f7f8f8]",
            currentProjectId === project.id &&
              !currentBoardId &&
              "bg-[#1e1f21] text-[#f7f8f8]"
          )}
        >
          <FolderKanban className="h-4 w-4" />
          {project.name}
        </Link>
      </div>
      {isExpanded && (
        <div className="ml-6 mt-1 space-y-0.5">
          {boards?.map((board) => (
            <Link
              key={board.id}
              to={`/projects/${project.id}/boards/${board.id}`}
              className={cn(
                "flex items-center gap-2 rounded-[6px] px-2 py-1 text-[13px] font-[510] text-[#8a8f98] transition-colors hover:bg-[#1a1b1d] hover:text-[#d0d6e0]",
                currentBoardId === board.id && "bg-[#1e1f21] text-[#f7f8f8]"
              )}
            >
              <LayoutDashboard className="h-3 w-3" />
              {board.name}
            </Link>
          ))}
          <SidebarAgentList projectId={project.id} />
        </div>
      )}
    </div>
  );
}

export function Sidebar() {
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const { data: projects } = useProjects();
  const createProject = useCreateProject();
  const { projectId, boardId } = useParams();
  const { pathname } = useLocation();
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [dialogOpen, setDialogOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [selectedTemplateIds, setSelectedTemplateIds] = useState<string[]>([]);
  const [templateOverrides, setTemplateOverrides] = useState<Record<string, TemplateOverride>>({});

  useEffect(() => {
    if (projectId) {
      setExpandedIds((prev) => {
        if (prev.has(projectId)) return prev;
        return new Set(prev).add(projectId);
      });
    }
  }, [projectId]);

  function toggleProject(id: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  return (
    <aside
      className={cn(
        "flex flex-col border-r border-[#1c1d1f] bg-[#0f1011] transition-[width,opacity] duration-200 ease-out overflow-hidden",
        sidebarOpen ? "w-60 opacity-100" : "w-0 opacity-0 border-r-0"
      )}
    >
      <ScrollArea className="flex-1">
        <div className="p-3">
          <div className="mb-4">
            <div className="mb-2 flex items-center justify-between px-2">
              <span className="text-[11px] font-[510] uppercase tracking-wide text-[#62666d]">
                Projects
              </span>
              <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <DialogTrigger asChild>
                      <Button variant="ghost" size="icon-xs">
                        <Plus className="h-3 w-3" />
                      </Button>
                    </DialogTrigger>
                  </TooltipTrigger>
                  <TooltipContent side="right">New project</TooltipContent>
                </Tooltip>
                <DialogContent className="max-h-[85vh] overflow-y-auto">
                  <DialogHeader>
                    <DialogTitle>Create Project</DialogTitle>
                  </DialogHeader>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!newProjectName.trim()) return;
                      const agentTemplateIds = selectedTemplateIds.length > 0
                        ? selectedTemplateIds.map((id) => {
                            const o = templateOverrides[id];
                            return { id, ...o };
                          })
                        : undefined;
                      await createProject.mutateAsync({
                        name: newProjectName.trim(),
                        agentTemplateIds,
                      });
                      setNewProjectName("");
                      setSelectedTemplateIds([]);
                      setTemplateOverrides({});
                      setDialogOpen(false);
                    }}
                    className="flex flex-col gap-4"
                  >
                    <div className="flex flex-col gap-2">
                      <Label htmlFor="sidebar-project-name">Project name</Label>
                      <Input
                        id="sidebar-project-name"
                        placeholder="My project"
                        value={newProjectName}
                        onChange={(e) => setNewProjectName(e.target.value)}
                        autoFocus
                      />
                    </div>
                    <AgentTemplatePicker
                      selectedIds={selectedTemplateIds}
                      onToggle={(id) =>
                        setSelectedTemplateIds((prev) =>
                          prev.includes(id) ? prev.filter((k) => k !== id) : [...prev, id]
                        )
                      }
                      overrides={templateOverrides}
                      onOverrideChange={(id, o) => setTemplateOverrides((prev) => ({ ...prev, [id]: o }))}
                      compact
                    />
                    <Button type="submit" disabled={createProject.isPending}>
                      Create
                    </Button>
                  </form>
                </DialogContent>
              </Dialog>
            </div>
            {projects?.map((project) => (
              <ProjectItem
                key={project.id}
                project={project}
                isExpanded={expandedIds.has(project.id)}
                onToggle={() => toggleProject(project.id)}
                currentProjectId={projectId}
                currentBoardId={boardId}
              />
            ))}
          </div>
          <SidebarAgentsSection />
          <div className="mb-4">
            <div className="mb-2 flex items-center justify-between px-2">
              <span className="text-[11px] font-[510] uppercase tracking-wide text-[#62666d]">
                Agent Templates
              </span>
            </div>
            <Link
              to="/agents"
              className={cn(
                "flex items-center gap-2 rounded-[6px] px-2 py-1.5 text-[13px] font-[510] text-[#d0d6e0] transition-colors hover:bg-[#1a1b1d] hover:text-[#f7f8f8]",
                pathname === "/agents" && "bg-[#1e1f21] text-[#f7f8f8]"
              )}
            >
              <Bot className="h-4 w-4" />
              Templates
            </Link>
          </div>
        </div>
      </ScrollArea>

    </aside>
  );
}
