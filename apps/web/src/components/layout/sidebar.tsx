import {
  ArrowRight,
  ChevronRight,
  Clock,
  FileText,
  Folder,
  FolderKanban,
  FolderOpen,
  Inbox,
  ListTodo,
  Plus,
  Settings,
  Sparkles,
  Star,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router";
import { ProjectCreateDialog } from "@/components/projects/project-create-dialog";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useProjects } from "@/hooks/use-projects";
import { useSections } from "@/hooks/use-sections";
import { useTasks } from "@/hooks/use-tasks";
import {
  useOpenWorkspaceDir,
  useProjectWorkspaces,
} from "@/hooks/use-workspaces";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";

const SIDEBAR_MIN_WIDTH = 240;
const SIDEBAR_MAX_WIDTH = 480;
const SIDEBAR_DEFAULT_WIDTH = 280;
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

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

function ProjectItem({
  project,
  isExpanded,
  onToggle,
  currentProjectId,
}: {
  project: { id: string; name: string };
  isExpanded: boolean;
  onToggle: () => void;
  currentProjectId?: string;
}) {
  const { data: sections = [] } = useSections(isExpanded ? project.id : null);
  const { data: tasks = [] } = useTasks(
    isExpanded ? { projectId: project.id } : undefined,
  );
  const sectionCounts = new Map<string | null, number>();
  for (const t of tasks) {
    if (t.status === "archived") continue;
    const key = t.sectionId ?? null;
    sectionCounts.set(key, (sectionCounts.get(key) ?? 0) + 1);
  }

  return (
    <div>
      <div className="group flex items-center">
        <button
          type="button"
          onClick={onToggle}
          className="rounded-[4px] p-1 hover:bg-accent/40"
          aria-label={isExpanded ? "Collapse" : "Expand"}
        >
          <ChevronRight
            className={cn(
              "h-3 w-3 transition-transform text-muted-foreground",
              isExpanded && "rotate-90",
            )}
          />
        </button>
        <Link
          to={`/projects/${project.id}`}
          className={cn(
            "flex flex-1 items-center gap-2 rounded-[6px] px-2 py-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground",
            currentProjectId === project.id && "bg-accent/40 text-foreground",
          )}
        >
          <FolderKanban className="h-4 w-4" />
          <span className="flex-1 truncate">{project.name}</span>
        </Link>
      </div>
      {isExpanded && (
        <div className="ml-6 mt-1 space-y-0.5">
          {sections.length === 0 ? (
            <p className="px-2 py-1 text-[11px] text-muted-foreground">—</p>
          ) : (
            <>
              {(sectionCounts.get(null) ?? 0) > 0 && (
                <Link
                  to={`/projects/${project.id}`}
                  className="flex items-center justify-between rounded-[6px] px-2 py-1 text-[12px] text-muted-foreground hover:bg-accent/40 hover:text-foreground"
                >
                  <span className="truncate">Unsorted</span>
                  <span className="text-[10px] text-muted-foreground/70">
                    {sectionCounts.get(null)}
                  </span>
                </Link>
              )}
              {[...sections]
                .sort((a, b) => (a.orderNum ?? 0) - (b.orderNum ?? 0))
                .map((section) => (
                  <Link
                    key={section.id}
                    to={`/projects/${project.id}`}
                    className="flex items-center justify-between rounded-[6px] px-2 py-1 text-[12px] text-muted-foreground hover:bg-accent/40 hover:text-foreground"
                  >
                    <span className="truncate">{section.title}</span>
                    <span className="text-[10px] text-muted-foreground/70">
                      {sectionCounts.get(section.id) ?? 0}
                    </span>
                  </Link>
                ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function WorkspacesSection({ projectId }: { projectId: string }) {
  const { t } = useI18n();
  const { data: workspaces } = useProjectWorkspaces(projectId);
  const openDir = useOpenWorkspaceDir(projectId);

  if (!workspaces || workspaces.length === 0) return null;

  return (
    <div className="mb-4">
      <div className="mb-2 flex items-center justify-between px-2">
        <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {t("sidebar.workspaces")}
        </span>
      </div>
      <div className="space-y-0.5">
        {workspaces.map((ws) => (
          <button
            key={ws.id}
            type="button"
            onClick={() => openDir.mutate(ws.id)}
            title={ws.path}
            className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[13px] font-medium text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground"
          >
            <FolderOpen className="h-4 w-4" />
            <span className="flex-1 truncate">{ws.name}</span>
            {ws.isDefault === 1 && (
              <Star className="h-2.5 w-2.5 shrink-0 text-muted-foreground/70" />
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Sidebar() {
  const { pathname } = useLocation();
  const { projectId } = useParams<{ projectId?: string }>();
  const { t } = useI18n();
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const { data: projects = [] } = useProjects();
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() =>
    projectId ? new Set([projectId]) : new Set(),
  );
  const [createOpen, setCreateOpen] = useState(false);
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
    if (!projectId) return;
    setExpandedIds((prev) => {
      if (prev.has(projectId)) return prev;
      return new Set(prev).add(projectId);
    });
  }, [projectId]);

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
    const stop = () => {
      resizeState.current = null;
      setIsResizing(false);
    };
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    return () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
  }, [isResizing]);

  function toggleProject(id: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const gtdItems: NavItem[] = [
    { to: "/inbox", label: t("sidebar.inbox"), icon: Inbox },
    { to: "/next", label: t("sidebar.next"), icon: ArrowRight },
    { to: "/waiting", label: t("sidebar.waiting"), icon: Clock },
    { to: "/someday", label: t("sidebar.someday"), icon: Sparkles },
    { to: "/reference", label: t("sidebar.reference"), icon: FileText },
  ];

  return (
    <aside
      className={cn(
        "relative flex shrink-0 flex-col border-r border-border bg-background overflow-hidden",
        isResizing
          ? "select-none transition-none"
          : "transition-[width,opacity] duration-200 ease-out",
        sidebarOpen ? "opacity-100" : "opacity-0 border-r-0",
      )}
      style={{ width: sidebarOpen ? sidebarWidth : 0 }}
    >
      {sidebarOpen && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t("sidebar.resize")}
          className="absolute inset-y-0 right-0 z-10 flex w-2 cursor-col-resize touch-none items-center justify-center"
          onDoubleClick={() => persistSidebarWidth(SIDEBAR_DEFAULT_WIDTH)}
          onPointerDown={(event) => {
            event.preventDefault();
            resizeState.current = {
              startX: event.clientX,
              startWidth: sidebarWidth,
            };
            setIsResizing(true);
          }}
        >
          <span className="h-10 w-px rounded-full bg-border/60" />
        </div>
      )}

      <div className="flex items-center gap-2 px-4 py-3">
        <ListTodo className="h-5 w-5 text-primary" />
        <span className="font-semibold">Liaoran</span>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="p-2">
          <nav className="mb-3">
            {gtdItems.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.to;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={cn(
                    "mb-1 flex items-center gap-2 rounded-md px-3 py-2 text-sm",
                    active
                      ? "bg-accent text-foreground"
                      : "text-muted-foreground hover:bg-accent/50",
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="mb-3">
            <div className="mb-1 flex items-center justify-between px-2">
              <Link
                to="/projects"
                className={cn(
                  "text-[11px] font-medium uppercase tracking-wide transition-colors",
                  pathname === "/projects"
                    ? "text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Folder className="mr-1 inline h-3 w-3 align-[-2px]" />
                {t("sidebar.projects")}
              </Link>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => setCreateOpen(true)}
                  >
                    <Plus className="h-3 w-3" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="right">
                  {t("sidebar.newProject")}
                </TooltipContent>
              </Tooltip>
            </div>
            <div className="space-y-0.5">
              {projects.length === 0 ? (
                <p className="px-2 py-1 text-[11px] text-muted-foreground">
                  {t("projects.empty")}
                </p>
              ) : (
                projects.map((project) => (
                  <ProjectItem
                    key={project.id}
                    project={project}
                    isExpanded={expandedIds.has(project.id)}
                    onToggle={() => toggleProject(project.id)}
                    currentProjectId={projectId}
                  />
                ))
              )}
            </div>
          </div>

          {projectId && <WorkspacesSection projectId={projectId} />}
        </div>
      </ScrollArea>

      <div className="border-t border-border p-2">
        <Link
          to="/settings"
          className={cn(
            "flex items-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-accent/50",
            pathname === "/settings" && "bg-accent text-foreground",
          )}
        >
          <Settings className="h-4 w-4" />
          {t("sidebar.settings")}
        </Link>
      </div>

      <ProjectCreateDialog open={createOpen} onOpenChange={setCreateOpen} />
    </aside>
  );
}
