import { useBoards } from "@/hooks/use-boards";
import { useProjectAgents } from "@/hooks/use-project-agents";
import { useCreateProject, useProjects } from "@/hooks/use-projects";
import { useChatStore } from "@/stores/chat";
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
import { Bot, ChevronRight, FolderKanban, LayoutDashboard, MessageSquare, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router";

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
          className="rounded p-1 hover:bg-accent"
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
            "flex flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-accent",
            currentProjectId === project.id &&
              !currentBoardId &&
              "bg-primary/10 font-medium text-primary"
          )}
        >
          <FolderKanban className="h-4 w-4" />
          {project.name}
        </Link>
      </div>
      {isExpanded && boards && (
        <div className="ml-6 mt-1 space-y-0.5">
          {boards.map((board) => (
            <Link
              key={board.id}
              to={`/projects/${project.id}/boards/${board.id}`}
              className={cn(
                "flex items-center gap-2 rounded-md px-2 py-1 text-sm transition-colors hover:bg-accent",
                currentBoardId === board.id && "bg-primary/10 font-medium text-primary"
              )}
            >
              <LayoutDashboard className="h-3 w-3" />
              {board.name}
            </Link>
          ))}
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

  if (!sidebarOpen) return null;

  return (
    <aside className="flex w-64 flex-col border-r border-border bg-sidebar-background">
      <ScrollArea className="flex-1">
        <div className="p-3">
          <div className="mb-4">
            <div className="mb-2 flex items-center justify-between px-2">
              <span className="text-xs font-medium uppercase text-muted-foreground">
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
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Create Project</DialogTitle>
                  </DialogHeader>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!newProjectName.trim()) return;
                      await createProject.mutateAsync({ name: newProjectName.trim() });
                      setNewProjectName("");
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
              <span className="text-xs font-medium uppercase text-muted-foreground">
                Agent Templates
              </span>
            </div>
            <Link
              to="/agents"
              className={cn(
                "flex items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-accent",
                pathname === "/agents" && "bg-primary/10 font-medium text-primary"
              )}
            >
              <Bot className="h-4 w-4" />
              Templates
            </Link>
          </div>
        </div>
      </ScrollArea>

      {/* Agent chat quick access */}
      <SidebarChatSection projectId={projectId} />
    </aside>
  );
}

function SidebarChatSection({ projectId }: { projectId?: string }) {
  const { data: agents = [] } = useProjectAgents(projectId ?? "");
  const activeChat = useChatStore((s) => s.activeChat);
  const openChat = useChatStore((s) => s.openChat);
  const closeChat = useChatStore((s) => s.closeChat);

  if (!projectId || agents.length === 0) return null;

  return (
    <div className="border-t border-border p-2">
      {activeChat ? (
        <div className="flex items-center justify-between rounded-md bg-primary/10 px-2 py-1.5">
          <div className="flex items-center gap-2 text-xs font-medium text-primary">
            <MessageSquare className="h-3 w-3" />
            {activeChat.agentName}
          </div>
          <Button variant="ghost" size="icon-xs" onClick={closeChat}>
            <X className="h-3 w-3" />
          </Button>
        </div>
      ) : (
        <div className="space-y-0.5">
          <span className="px-2 text-[10px] font-medium uppercase text-muted-foreground">
            Chat
          </span>
          {agents.map((a) => (
            <button
              key={a.agentId}
              onClick={() => openChat(projectId, a.agentId, a.agent.name)}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-sm transition-colors hover:bg-accent"
            >
              <Bot className="h-3 w-3" />
              {a.agent.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
