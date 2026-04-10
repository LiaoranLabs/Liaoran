import { useBoards } from "@/hooks/use-boards";
import { useCreateProject, useProjects } from "@/hooks/use-projects";
import { useProjectAgents } from "@/hooks/use-project-agents";
import { AgentTemplatePicker, type TemplateOverride } from "@/components/agent/agent-template-picker";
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
import { Bot, ChevronRight, FolderKanban, LayoutDashboard, Loader2, MessageSquare, Plus } from "lucide-react";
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
