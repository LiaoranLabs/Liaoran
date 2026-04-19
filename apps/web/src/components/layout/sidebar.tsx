import { useBoards } from "@/hooks/use-boards";
import { useCreateProject, useProjects } from "@/hooks/use-projects";
import { useOpenWorkspaceDir, useProjectWorkspaces } from "@/hooks/use-workspaces";
import { AgentTemplatePicker, type TemplateOverride } from "@/components/agent/agent-template-picker";
import { AgentStatusPanel } from "@/components/board/agent-status-panel";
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
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";
import { Bot, ChevronRight, FolderKanban, FolderOpen, LayoutDashboard, Plus, Settings, Star } from "lucide-react";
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
  const { t } = useI18n();

  return (
    <div>
      <div className="group flex items-center">
        <button
          onClick={onToggle}
          className="rounded-[4px] p-1 hover:bg-[rgba(255,255,255,0.05)]"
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
            "flex flex-1 items-center gap-2 rounded-[6px] px-2 py-1.5 text-[13px] font-[510] text-[#d0d6e0] transition-colors hover:bg-[rgba(255,255,255,0.05)] hover:text-[#f7f8f8]",
            currentProjectId === project.id &&
              !currentBoardId &&
              "bg-[rgba(255,255,255,0.05)] text-[#f7f8f8]"
          )}
        >
          <FolderKanban className="h-4 w-4" />
          <span className="flex-1 truncate">{project.name}</span>
        </Link>
        <Link
          to={`/projects/${project.id}/settings`}
          className="shrink-0 rounded-[4px] p-1 text-[#62666d] opacity-0 transition-opacity hover:bg-[rgba(255,255,255,0.05)] hover:text-[#d0d6e0] group-hover:opacity-100"
          title={t("sidebar.projectSettings")}
        >
          <Settings className="h-3 w-3" />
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

function WorkspacesSection({ projectId }: { projectId: string }) {
  const { t } = useI18n();
  const { data: workspaces } = useProjectWorkspaces(projectId);
  const openWorkspaceDir = useOpenWorkspaceDir(projectId);

  async function handleOpenWorkspace(workspaceId: string) {
    try {
      await openWorkspaceDir.mutateAsync(workspaceId);
    } catch {
      alert(t("projectSettings.openWorkspaceError"));
    }
  }

  if (!workspaces || workspaces.length === 0) return null;

  return (
    <div className="mb-4">
      <div className="mb-2 flex items-center justify-between px-2">
        <span className="text-[11px] font-[510] uppercase tracking-wide text-[#62666d]">
          {t("sidebar.workspaces")}
        </span>
      </div>
      <div className="space-y-0.5">
        {workspaces.map((ws) => (
          <button
            key={ws.id}
            type="button"
            onClick={() => handleOpenWorkspace(ws.id)}
            title={ws.path}
            className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[13px] font-[510] text-[#d0d6e0] transition-colors hover:bg-[#1a1b1d] hover:text-[#f7f8f8]"
          >
            <FolderOpen className="h-4 w-4" />
            <span className="flex-1 truncate">{ws.name}</span>
            {ws.isDefault === 1 && (
              <Star className="h-2.5 w-2.5 shrink-0 text-[#62666d]" />
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Sidebar() {
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const { t } = useI18n();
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
          aria-label={t("sidebar.resizeSidebar")}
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
      <ScrollArea className="min-h-0 flex-1">
        <div className="p-3">
          <div className="mb-4">
            <div className="mb-2 flex items-center justify-between px-2">
              <Link
                to="/projects"
                className="text-[11px] font-[510] uppercase tracking-wide text-[#62666d] transition-colors hover:text-[#d0d6e0]"
              >
                {t("sidebar.projects")}
              </Link>
              <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <DialogTrigger asChild>
                      <Button variant="ghost" size="icon-xs">
                        <Plus className="h-3 w-3" />
                      </Button>
                    </DialogTrigger>
                  </TooltipTrigger>
                  <TooltipContent side="right">{t("sidebar.newProject")}</TooltipContent>
                </Tooltip>
                <DialogContent className="max-h-[85vh] overflow-y-auto">
                  <DialogHeader>
                    <DialogTitle>{t("sidebar.createProject")}</DialogTitle>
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
                      <Label htmlFor="sidebar-project-name">{t("sidebar.projectName")}</Label>
                      <Input
                        id="sidebar-project-name"
                        placeholder={t("sidebar.projectNamePlaceholder")}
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
                      {t("sidebar.createProject")}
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
          {projectId && <WorkspacesSection projectId={projectId} />}
          {projectId && (
            <div className="mb-4">
              <AgentStatusPanel projectId={projectId} variant="sidebar" />
            </div>
          )}
          <div className="mb-4">
            <div className="mb-2 flex items-center justify-between px-2">
              <span className="text-[11px] font-[510] uppercase tracking-wide text-[#62666d]">
                {t("sidebar.agentTemplates")}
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
              {t("sidebar.templates")}
            </Link>
          </div>
        </div>
      </ScrollArea>

    </aside>
  );
}
