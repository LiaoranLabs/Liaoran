import {
  Bot,
  Calendar,
  CalendarCheck,
  ChevronRight,
  Columns3,
  Filter,
  Folder,
  FolderKanban,
  FolderTree,
  Inbox,
  Keyboard,
  Loader2,
  Map,
  MessageSquare,
  Plus,
  Search,
  Settings,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { sortProjectsByOrder } from "@liaoran/shared";
import { getAgentDisplayName } from "@liaoran/shared/agent/display-name";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router";
import { ProjectCreateDialog } from "@/components/projects/project-create-dialog";
import { ProjectFileTree } from "@/components/projects/project-file-tree";
import { AgentFormDialog } from "@/components/settings/agent-form-dialog";
import { TaskCreateDialog } from "@/components/task-create-dialog";
import { ShortcutHint } from "@/components/keyboard-shortcuts";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useAgents, useStartAgentChat } from "@/hooks/use-agents";
import { useClarifyReviewCount } from "@/hooks/use-clarify";
import { useProjectFiles } from "@/hooks/use-project-files";
import { useProjects } from "@/hooks/use-projects";
import { useTasks } from "@/hooks/use-tasks";
import { useSections } from "@/hooks/use-sections";
import { useI18n } from "@/lib/i18n";
import { showQuotaAwareErrorToast } from "@/lib/billing-errors";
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

type ProjectSectionTask = {
  projectId: string | null;
  sectionId?: string | null;
};

function ProjectSections({
  projectId,
  tasks,
}: {
  projectId: string;
  tasks: ProjectSectionTask[];
}) {
  const { t } = useI18n();
  const { data: sections = [] } = useSections(projectId);
  const hasUnsortedTasks = tasks.some(
    (task) => task.projectId === projectId && !task.sectionId,
  );

  return (
    <div>
      {hasUnsortedTasks && (
        <Link
          to={`/projects/${projectId}?view=list&section=unsorted`}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground"
        >
          <Columns3 className="h-3.5 w-3.5" />
          <span className="flex-1 truncate italic">{t("kanban.unsorted")}</span>
        </Link>
      )}
      {sections.map((section) => (
        <Link
          key={section.id}
          to={`/projects/${projectId}?view=list&section=${section.id}`}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground"
        >
          <Columns3 className="h-3.5 w-3.5" />
          <span className="flex-1 truncate">{section.title}</span>
        </Link>
      ))}
    </div>
  );
}

function ProjectItem({
  project,
  tasks,
  isExpanded,
  onToggle,
  currentProjectId,
  fileSelectedPath,
  onSelectFile,
  onFileDeleted,
}: {
  project: { id: string; name: string };
  tasks: ProjectSectionTask[];
  isExpanded: boolean;
  onToggle: () => void;
  currentProjectId?: string;
  /** Currently-open file path (for highlight). Forwarded only to the
   *  current project's file tree; passing it for non-current projects
   *  is harmless since their tree never mounts. */
  fileSelectedPath: string | null;
  onSelectFile: (projectId: string, path: string) => void;
  /** Called after a successful delete so the parent can clear the
   *  `?file=` query when the open file/dir was the one removed. */
  onFileDeleted: (projectId: string, deletedPath: string) => void;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const isCurrent = currentProjectId === project.id;
  const rootFiles = useProjectFiles(project.id, "/", {
    enabled: isExpanded && isCurrent,
  });
  const showFilesTree =
    isCurrent && (rootFiles.data?.entries.length ?? 0) > 0;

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
          // The project root link navigates and can open the subtree, but
          // collapsing is reserved for the chevron so section -> root
          // navigation does not hide the current project tree.
          onClick={() => {
            if (!isExpanded) onToggle();
          }}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground",
            isCurrent && "bg-accent/40 text-foreground",
          )}
        >
          <FolderKanban className="h-4 w-4 shrink-0" />
          <span className="flex min-w-0 flex-1 items-center gap-1">
            <span className="flex flex-1 items-center gap-1 min-w-0">
              <span className="flex-1 truncate">{project.name}</span>
            </span>
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      navigate(`/projects/${project.id}/settings`);
                    }}
                    aria-label={t("projectSettings.title")}
                    className="shrink-0 rounded p-1 text-muted-foreground transition hover:bg-accent/40 hover:text-foreground"
                  />
                }
              >
                <Settings className="h-3.5 w-3.5" />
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
          <ProjectSections projectId={project.id} tasks={tasks} />
          {/* Workspace tree only renders for the current project —
              there's no use case for browsing another project's files
              from outside it, and it'd waste D1 reads on every
              expand. */}
          {showFilesTree && (
            <ProjectFileTree
              projectId={project.id}
              selectedPath={fileSelectedPath}
              onSelectFile={(path) => onSelectFile(project.id, path)}
              onDeleted={(path) => onFileDeleted(project.id, path)}
              showHeader
            />
          )}
        </div>
      )}
    </div>
  );
}

function AgentRow({
  agent,
  active,
}: {
  agent: { id: string; name: string; botConfig: { persona?: string } | null };
  active: boolean;
}) {
  const { t } = useI18n();
  const startChat = useStartAgentChat();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);
  const displayName = getAgentDisplayName(agent, t("brand.agentName"));

  function handleChat(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (startChat.isPending) return;
    startChat.mutate(agent.id, {
      onSuccess: ({ agentTaskId }) => openAgentTerminal(agentTaskId),
      onError: (err) =>
        showQuotaAwareErrorToast(
          t,
          err,
          err instanceof Error ? err.message : String(err),
        ),
    });
  }

  return (
    <div
      className={cn(
        "group flex items-center gap-2 rounded-md pr-1 transition-colors hover:bg-accent/40",
        active && "bg-accent/40",
      )}
    >
      <Link
        to={`/agent/${agent.id}`}
        title={agent.botConfig?.persona ?? displayName}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-2 rounded-md py-1.5 pl-2 text-sm font-medium text-muted-foreground hover:text-foreground",
          active && "text-foreground",
        )}
      >
        <Bot className="h-4 w-4 shrink-0" />
        <span className="flex-1 truncate">{displayName}</span>
      </Link>
      <button
        type="button"
        onClick={handleChat}
        disabled={startChat.isPending}
        title={t("sidebar.chatWithAgent").replace("{name}", displayName)}
        className="rounded p-1 text-muted-foreground transition hover:bg-accent/60 hover:text-foreground disabled:cursor-wait"
      >
        {startChat.isPending ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <MessageSquare className="h-3.5 w-3.5" />
        )}
      </button>
    </div>
  );
}

export function Sidebar() {
  const { pathname } = useLocation();
  const { projectId } = useParams<{ projectId?: string }>();
  const { t } = useI18n();
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const openCommand = useUiStore((s) => s.openCommand);
  const openQuickAdd = useUiStore((s) => s.openQuickAdd);
  const openShortcuts = useUiStore((s) => s.openShortcuts);
  const { data: projects = [] } = useProjects();
  // Mirror the /projects page sort so drag-to-reorder there re-flows
  // the sidebar within the same live-query tick.
  const sortedProjects = useMemo(
    () => sortProjectsByOrder(projects),
    [projects],
  );
  const { data: tasks = [] } = useTasks({ includeArchived: false });
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() =>
    projectId ? new Set([projectId]) : new Set(),
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [createAgentOpen, setCreateAgentOpen] = useState(false);
  // Selected file lives in URL `?file=<path>` so the project detail
  // route can read it directly to render the viewer in its main
  // area, and so back/forward + deep-links work without extra
  // wiring.
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedFilePath = projectId ? searchParams.get("file") : null;
  function selectFile(pid: string, path: string) {
    // Tree only mounts for the current project, so pid === projectId
    // here. Updating the search param triggers a same-route re-render
    // and the project page picks it up.
    if (pid !== projectId) return;
    const next = new URLSearchParams(searchParams);
    next.set("file", path);
    setSearchParams(next);
  }
  function fileDeleted(pid: string, deletedPath: string) {
    if (pid !== projectId) return;
    if (!selectedFilePath) return;
    // Clear ?file= if the open file IS the deleted path, OR if the
    // open file lives under a deleted directory (the dir's `path`
    // doesn't carry a trailing slash, hence the explicit "/" check
    // to avoid matching `/foo` against `/foobar/baz`).
    const hit =
      selectedFilePath === deletedPath ||
      selectedFilePath.startsWith(`${deletedPath}/`);
    if (!hit) return;
    const next = new URLSearchParams(searchParams);
    next.delete("file");
    setSearchParams(next, { replace: true });
  }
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

  const { data: toReviewCount = 0 } = useClarifyReviewCount();

  const gtdItems: NavItem[] = [
    {
      to: "/inbox",
      label: t("sidebar.inbox"),
      icon: Inbox,
    },
    {
      to: "/today",
      label: t("sidebar.today"),
      icon: CalendarCheck,
    },
    {
      to: "/calendar",
      label: t("sidebar.calendar"),
      icon: Calendar,
    },
    {
      to: "/filters",
      label: t("sidebar.filters"),
      icon: Filter,
    },
    {
      to: "/workspace",
      label: t("sidebar.workspace"),
      icon: FolderTree,
    },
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
        <button
          type="button"
          aria-label={t("sidebar.resize")}
          className="absolute inset-y-0 right-0 z-10 flex w-2 cursor-col-resize touch-none items-center justify-center bg-transparent p-0 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          onDoubleClick={() => persistSidebarWidth(SIDEBAR_DEFAULT_WIDTH)}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault();
              persistSidebarWidth(
                sidebarWidth + (event.key === "ArrowRight" ? 16 : -16),
              );
            } else if (event.key === "Home") {
              event.preventDefault();
              persistSidebarWidth(SIDEBAR_DEFAULT_WIDTH);
            }
          }}
          onPointerDown={(event) => {
            event.preventDefault();
            resizeState.current = {
              startX: event.clientX,
              startWidth: sidebarWidth,
            };
            setIsResizing(true);
          }}
        >
          <span aria-hidden="true" className="h-10 w-px rounded-full bg-border/60" />
        </button>
      )}

      <ScrollArea className="min-h-0 flex-1">
        <div className="p-2">
          <nav className="mb-3">
            <button
              type="button"
              onClick={openQuickAdd}
              className="mb-2 flex w-full items-center gap-2 rounded-md border border-primary/30 bg-primary/10 px-3 py-2 text-sm font-medium text-primary shadow-sm transition-colors hover:border-primary/50 hover:bg-primary/15"
            >
              <Plus className="h-4 w-4" />
              <span className="flex-1 text-left">{t("quickAdd.button")}</span>
            </button>
            <button
              type="button"
              onClick={openCommand}
              className="mb-1 flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-accent/50"
            >
              <Search className="h-4 w-4" />
              <span className="flex-1 text-left">{t("sidebar.search")}</span>
              <ShortcutHint shortcutId="command" />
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
                      className="inline-flex min-w-5 items-center justify-center rounded-full bg-success-hover px-1.5 text-[10px] font-semibold leading-4 text-success-foreground"
                    >
                      {toReviewCount}
                    </span>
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
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => setCreateOpen(true)}
                    />
                  }
                >
                  <Plus className="h-3 w-3" />
                </TooltipTrigger>
                <TooltipContent side="right">
                  {t("sidebar.newProject")}
                </TooltipContent>
              </Tooltip>
            </div>
            <div className="space-y-0.5">
              {sortedProjects.length === 0 ? (
                <p className="px-2 py-1 text-xs text-muted-foreground">
                  {t("projects.empty")}
                </p>
              ) : (
                sortedProjects.map((project) => (
                  <ProjectItem
                    key={project.id}
                    project={project}
                    tasks={tasks}
                    isExpanded={expandedIds.has(project.id)}
                    onToggle={() => toggleProject(project.id)}
                    currentProjectId={projectId}
                    fileSelectedPath={
                      project.id === projectId ? selectedFilePath : null
                    }
                    onSelectFile={selectFile}
                    onFileDeleted={fileDeleted}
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
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => setCreateAgentOpen(true)}
                    />
                  }
                >
                  <Plus className="h-3 w-3" />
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
                agents.map((agent) => (
                  <AgentRow
                    key={agent.id}
                    agent={agent}
                    active={pathname === `/agent/${agent.id}`}
                  />
                ))
              )}
            </div>
          </div>

        </div>
      </ScrollArea>

      <div className="border-t border-border p-2">
        <button
          type="button"
          onClick={openShortcuts}
          className="mb-1 flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-accent/50"
        >
          <Keyboard className="h-4 w-4" />
          <span className="flex-1 text-left">{t("shortcuts.title")}</span>
        </button>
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
          <span className="flex-1">{t("sidebar.settings")}</span>
        </Link>
      </div>

      <ProjectCreateDialog open={createOpen} onOpenChange={setCreateOpen} />
      <AgentFormDialog
        open={createAgentOpen}
        onOpenChange={setCreateAgentOpen}
        mode="create"
      />
      <TaskCreateDialog />
    </aside>
  );
}
