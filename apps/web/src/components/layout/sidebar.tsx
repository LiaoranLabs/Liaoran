import { useBoards } from "@/hooks/use-boards";
import { useCreateProject, useProjects } from "@/hooks/use-projects";
import { useProjectAgents } from "@/hooks/use-project-agents";
import { type Agent } from "@/hooks/use-agents";
import { AgentTemplatePicker, type TemplateOverride } from "@/components/agent/agent-template-picker";
import { AgentFormDialog } from "@/components/project/agent-team-list";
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
import { Bot, ChevronRight, FolderKanban, LayoutDashboard, MessageSquare, Pencil, Plus, Settings } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router";

const SIDEBAR_MIN_WIDTH = 288;
const SIDEBAR_MAX_WIDTH = 480;
const SIDEBAR_DEFAULT_WIDTH = 320;
const SIDEBAR_WIDTH_STORAGE_KEY = "liaoran-sidebar-width";

function clampSidebarWidth(width: number) {
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, width));
}

function getInitialSidebarWidth() {
  if (typeof window === "undefined") return SIDEBAR_DEFAULT_WIDTH;
  try {
    const raw = window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
    return raw ? clampSidebarWidth(Number(raw)) : SIDEBAR_DEFAULT_WIDTH;
  } catch {
    return SIDEBAR_DEFAULT_WIDTH;
  }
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
      {isExpanded && boards && (
        <div className="ml-6 mt-1 space-y-0.5">
          {boards.map((board) => (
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
        </div>
      )}
    </div>
  );
}

function SidebarAgentList({ projectId }: { projectId: string }) {
  const { data: assignments = [] } = useProjectAgents(projectId);
  const { boardId } = useParams();
  const openNewChat = useUiStore((s) => s.openNewChat);
  const [editingAgentId, setEditingAgentId] = useState<string | null>(null);

  if (assignments.length === 0) return null;

  return (
    <div className="mb-4">
      <div className="mb-2 px-2">
        <span className="text-[11px] font-[510] uppercase tracking-wide text-[#62666d]">
          Agents ({assignments.length})
        </span>
      </div>
      <div className="space-y-0.5">
        {assignments.map((a) => (
          <div
            key={a.agentId}
            className="group flex items-center gap-2 rounded-[6px] px-2 py-1.5 text-[13px] font-[510] text-[#d0d6e0] hover:bg-[rgba(255,255,255,0.05)]"
          >
            <Bot className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="flex-1 truncate">{a.agent.name}</span>
            <div className="flex shrink-0 gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
              {boardId && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => openNewChat(a.agentId, a.agent.name)}
                    >
                      <MessageSquare className="h-3 w-3" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="right">Chat</TooltipContent>
                </Tooltip>
              )}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => setEditingAgentId(a.agentId)}
                  >
                    <Pencil className="h-3 w-3" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="right">Settings</TooltipContent>
              </Tooltip>
            </div>
          </div>
        ))}
      </div>
      {editingAgentId && (() => {
        const assignment = assignments.find((a) => a.agentId === editingAgentId);
        if (!assignment) return null;
        return (
          <AgentFormDialog
            agent={assignment.agent as Agent}
            projectId={projectId}
            mode="edit"
            open
            onOpenChange={(open) => { if (!open) setEditingAgentId(null); }}
          />
        );
      })()}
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
  const [sidebarWidth, setSidebarWidth] = useState(getInitialSidebarWidth);
  const [isResizing, setIsResizing] = useState(false);
  const resizeState = useRef<{ startX: number; startWidth: number } | null>(null);

  function persistSidebarWidth(width: number) {
    const clamped = clampSidebarWidth(width);
    setSidebarWidth(clamped);
    try {
      window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(clamped));
    } catch {
      // ignore storage errors
    }
  }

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

  useEffect(() => {
    if (!isResizing) return;

    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const handlePointerMove = (event: PointerEvent) => {
      if (!resizeState.current) return;
      const deltaX = event.clientX - resizeState.current.startX;
      persistSidebarWidth(resizeState.current.startWidth + deltaX);
    };

    const stopResizing = () => {
      resizeState.current = null;
      setIsResizing(false);
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", stopResizing);
    window.addEventListener("pointercancel", stopResizing);

    return () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", stopResizing);
      window.removeEventListener("pointercancel", stopResizing);
    };
  }, [isResizing]);

  return (
    <aside
      className={cn(
        "relative flex shrink-0 flex-col border-r border-[#1c1d1f] bg-[#0f1011] overflow-hidden",
        isResizing ? "select-none transition-none" : "transition-[width,opacity] duration-200 ease-out",
        sidebarOpen ? "opacity-100" : "opacity-0 border-r-0"
      )}
      style={{ width: sidebarOpen ? sidebarWidth : 0 }}
    >
      {sidebarOpen && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          className="absolute inset-y-0 right-0 z-10 flex w-2 cursor-col-resize touch-none items-center justify-center"
          onDoubleClick={() => persistSidebarWidth(SIDEBAR_DEFAULT_WIDTH)}
          onPointerDown={(event) => {
            event.preventDefault();
            resizeState.current = { startX: event.clientX, startWidth: sidebarWidth };
            setIsResizing(true);
          }}
        >
          <span className="h-10 w-px rounded-full bg-border/80" />
        </div>
      )}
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
          {projectId && <SidebarAgentList projectId={projectId} />}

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
      <div className="shrink-0 border-t border-[rgba(255,255,255,0.05)] p-2">
        <Link
          to="/settings"
          className={cn(
            "flex items-center gap-2 rounded-[6px] px-2 py-1.5 text-[13px] font-[510] text-[#8a8f98] transition-colors hover:bg-[rgba(255,255,255,0.05)] hover:text-[#f7f8f8]",
            pathname === "/settings" && "bg-[rgba(255,255,255,0.05)] text-[#f7f8f8]"
          )}
        >
          <Settings className="h-4 w-4" />
          Settings
        </Link>
      </div>
    </aside>
  );
}
