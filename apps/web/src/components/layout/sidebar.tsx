import {
  Bot,
  CalendarCheck,
  ChevronRight,
  Columns3,
  Filter,
  Folder,
  FolderKanban,
  FolderOpen,
  Inbox,
  Map,
  Plus,
  Search,
  Settings,
  Star,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { ProjectCreateDialog } from "@/components/projects/project-create-dialog";
import { AgentFormDialog } from "@/components/settings/agent-form-dialog";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useAgents } from "@/hooks/use-agents";
import { useLiaoranReviewCount } from "@/hooks/use-liaoran";
import { useProjects } from "@/hooks/use-projects";
import { useSections } from "@/hooks/use-sections";
import { FILTERS } from "@/lib/task-filter-defs";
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

function interpCount(template: string, count: number): string {
  return template.replace(/\{count\}/g, String(count));
}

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

function ProjectFilters({ projectId }: { projectId: string }) {
  const { t } = useI18n();
  return (
    <div>
      <div className="px-2 pt-1 pb-0.5 text-xs font-medium uppercase tracking-wide text-muted-foreground/70">
        {t("sidebar.filters")}
      </div>
      {FILTERS.map((filter) => (
        <Link
          key={filter.key}
          to={`/projects/${projectId}?filter=${filter.key}`}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground"
        >
          <Filter className="h-3.5 w-3.5" />
          <span className="flex-1 truncate">{t(filter.labelKey)}</span>
        </Link>
      ))}
    </div>
  );
}

function ProjectSections({ projectId }: { projectId: string }) {
  const { t } = useI18n();
  const { data: sections = [] } = useSections(projectId);

  if (sections.length === 0) return null;

  return (
    <div>
      <div className="px-2 pt-1 pb-0.5 text-xs font-medium uppercase tracking-wide text-muted-foreground/70">
        {t("sidebar.sections")}
      </div>
      {sections.map((section) => (
        <Link
          key={section.id}
          to={`/projects/${projectId}?section=${section.id}`}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground"
        >
          <Columns3 className="h-3.5 w-3.5" />
          <span className="flex-1 truncate">{section.title}</span>
        </Link>
      ))}
    </div>
  );
}

function ProjectWorkspaces({ projectId }: { projectId: string }) {
  const { t } = useI18n();
  const { data: workspaces = [] } = useProjectWorkspaces(projectId);
  const openDir = useOpenWorkspaceDir(projectId);

  if (workspaces.length === 0) return null;

  return (
    <div>
      <div className="px-2 pt-1 pb-0.5 text-xs font-medium uppercase tracking-wide text-muted-foreground/70">
        {t("sidebar.workspaces")}
      </div>
      {workspaces.map((ws) => (
        <button
          key={ws.id}
          type="button"
          onClick={() => openDir.mutate(ws.id)}
          title={ws.path}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground"
        >
          <FolderOpen className="h-3.5 w-3.5" />
          <span className="flex-1 truncate">{ws.name}</span>
          {ws.isDefault === 1 && (
            <Star className="h-2.5 w-2.5 shrink-0 text-muted-foreground/70" />
          )}
        </button>
      ))}
    </div>
  );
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
  const { t } = useI18n();
  const navigate = useNavigate();
  const isCurrent = currentProjectId === project.id;

  return (
    <div>
      <div className="group flex items-center">
        <button
          type="button"
          onClick={onToggle}
          className="rounded p-1 hover:bg-accent/40"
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
            "flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground",
            isCurrent && "bg-accent/40 text-foreground",
          )}
        >
          <FolderKanban className="h-4 w-4 shrink-0" />
          <span className="flex min-w-0 flex-1 items-center gap-1">
            <span className="flex-1 truncate">{project.name}</span>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    navigate(`/projects/${project.id}/settings`);
                  }}
                  aria-label={t("projectSettings.title")}
                  className="shrink-0 rounded p-1 text-muted-foreground transition hover:bg-accent/40 hover:text-foreground"
                >
                  <Settings className="h-3.5 w-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">
                {t("projectSettings.title")}
              </TooltipContent>
            </Tooltip>
          </span>
        </Link>
      </div>
      {isExpanded && (
        <div className="ml-6 mt-0.5 space-y-1">
          <ProjectFilters projectId={project.id} />
          <ProjectSections projectId={project.id} />
          <ProjectWorkspaces projectId={project.id} />
        </div>
      )}
    </div>
  );
}

export function Sidebar() {
  const { pathname } = useLocation();
  const { projectId } = useParams<{ projectId?: string }>();
  const { t } = useI18n();
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const openCommand = useUiStore((s) => s.openCommand);
  const { data: projects = [] } = useProjects();
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() =>
    projectId ? new Set([projectId]) : new Set(),
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [createAgentOpen, setCreateAgentOpen] = useState(false);
  const { data: agents = [] } = useAgents();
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

  const { data: toReviewCount = 0 } = useLiaoranReviewCount();

  const gtdItems: NavItem[] = [
    { to: "/inbox", label: t("sidebar.inbox"), icon: Inbox },
    { to: "/today", label: t("sidebar.today"), icon: CalendarCheck },
    { to: "/filters", label: t("sidebar.filters"), icon: Filter },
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

      <ScrollArea className="min-h-0 flex-1">
        <div className="p-2">
          <nav className="mb-3">
            <button
              type="button"
              onClick={openCommand}
              className="mb-1 flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-accent/50"
            >
              <Search className="h-4 w-4" />
              <span className="flex-1 text-left">{t("sidebar.search")}</span>
              <kbd className="rounded border border-border px-1.5 py-0.5 text-xs text-muted-foreground/70">
                ctrl+s
              </kbd>
            </button>
            {gtdItems.map((item) => {
              const Icon = item.icon;
              const active =
                pathname === item.to ||
                pathname.startsWith(`${item.to}/`) ||
                (item.to === "/filters" && pathname.startsWith("/labels/"));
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
                  <span className="flex-1">{item.label}</span>
                  {item.to === "/filters" && toReviewCount > 0 && (
                    <span
                      aria-label={interpCount(
                        t("sidebar.filters.reviewBadgeAria"),
                        toReviewCount,
                      )}
                      className="inline-flex min-w-5 items-center justify-center rounded-full bg-emerald-500/15 px-1.5 text-[10px] font-semibold leading-4 text-emerald-300"
                    >
                      {toReviewCount}
                    </span>
                  )}
                  {item.to === "/inbox" && (
                    <kbd className="rounded border border-border px-1.5 py-0.5 text-xs text-muted-foreground/70">
                      ctrl+g
                    </kbd>
                  )}
                </Link>
              );
            })}
          </nav>

          <div className="mb-3">
            <div className="mb-1 flex items-center justify-between px-2">
              <Link
                to="/projects"
                className={cn(
                  "text-xs font-medium uppercase tracking-wide transition-colors",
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
                <p className="px-2 py-1 text-xs text-muted-foreground">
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

          <div className="mb-3">
            <div className="mb-1 flex items-center justify-between px-2">
              <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                <Bot className="mr-1 inline h-3 w-3 align-[-2px]" />
                {t("sidebar.agents")}
              </div>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => setCreateAgentOpen(true)}
                  >
                    <Plus className="h-3 w-3" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="right">
                  {t("sidebar.newAgent")}
                </TooltipContent>
              </Tooltip>
            </div>
            <div className="space-y-0.5">
              {agents.length === 0 ? (
                <p className="px-2 py-1 text-xs text-muted-foreground">—</p>
              ) : (
                agents.map((agent) => {
                  const active = pathname === `/agents/${agent.id}`;
                  return (
                    <Link
                      key={agent.id}
                      to={`/agents/${agent.id}`}
                      title={agent.botConfig?.persona ?? agent.name}
                      className={cn(
                        "flex items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground",
                        active && "bg-accent/40 text-foreground",
                      )}
                    >
                      <Bot className="h-4 w-4 shrink-0" />
                      <span className="flex-1 truncate">{agent.name}</span>
                    </Link>
                  );
                })
              )}
            </div>
          </div>

        </div>
      </ScrollArea>

      <div className="border-t border-border p-2">
        <Link
          to="/onboarding"
          className={cn(
            "mb-1 flex items-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-accent/50",
            pathname === "/onboarding" && "bg-accent text-foreground",
          )}
        >
          <Map className="h-4 w-4" />
          {t("sidebar.onboarding")}
        </Link>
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
      <AgentFormDialog
        open={createAgentOpen}
        onOpenChange={setCreateAgentOpen}
        mode="create"
      />
    </aside>
  );
}
