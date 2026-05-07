import type { Project, Task } from "@liaoran/shared";
import {
  CalendarCheck,
  CornerDownLeft,
  Filter,
  FolderKanban,
  Inbox,
  ListTodo,
  Search,
  Settings,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useProjects } from "@/hooks/use-projects";
import { useTasks } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import type { TranslationKey } from "@/locales/schema";
import { useUiStore } from "@/stores/ui";
import { cn } from "@/lib/utils";

const TASK_LIMIT = 6;
const PROJECT_LIMIT = 6;

type GotoItem = {
  type: "goto";
  id: string;
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
};

type TaskItem = {
  type: "task";
  id: string;
  title: string;
  projectName?: string;
};

type ProjectItem = {
  type: "project";
  id: string;
  name: string;
};

type CommandItem = TaskItem | ProjectItem | GotoItem;

type Section = {
  titleKey: TranslationKey;
  items: CommandItem[];
};

function score(haystack: string, needle: string): number {
  if (!needle) return 0;
  const h = haystack.toLowerCase();
  const n = needle.toLowerCase();
  if (h === n) return 100;
  if (h.startsWith(n)) return 80;
  const idx = h.indexOf(n);
  if (idx >= 0) return 60 - Math.min(idx, 40);
  return -1;
}

function buildSections(
  query: string,
  tasks: Task[],
  projects: Project[],
  t: (k: TranslationKey) => string,
): Section[] {
  const projectsById = new Map(projects.map((p) => [p.id, p]));
  const sections: Section[] = [];

  if (query.trim()) {
    const q = query.trim();
    const taskMatches = tasks
      .map((task) => ({ task, score: score(task.title, q) }))
      .filter((m) => m.score >= 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, TASK_LIMIT)
      .map<TaskItem>((m) => ({
        type: "task",
        id: m.task.id,
        title: m.task.title,
        projectName: m.task.projectId
          ? projectsById.get(m.task.projectId)?.name
          : undefined,
      }));
    if (taskMatches.length > 0) {
      sections.push({ titleKey: "command.section.tasks", items: taskMatches });
    }

    const projectMatches = projects
      .map((project) => ({ project, score: score(project.name, q) }))
      .filter((m) => m.score >= 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, PROJECT_LIMIT)
      .map<ProjectItem>((m) => ({
        type: "project",
        id: m.project.id,
        name: m.project.name,
      }));
    if (projectMatches.length > 0) {
      sections.push({
        titleKey: "command.section.projects",
        items: projectMatches,
      });
    }
  }

  const gotoBase: GotoItem[] = [
    {
      type: "goto",
      id: "goto-inbox",
      to: "/inbox",
      label: t("command.goto.inbox"),
      icon: Inbox,
    },
    {
      type: "goto",
      id: "goto-today",
      to: "/today",
      label: t("command.goto.today"),
      icon: CalendarCheck,
    },
    {
      type: "goto",
      id: "goto-filters",
      to: "/filters",
      label: t("command.goto.filters"),
      icon: Filter,
    },
    {
      type: "goto",
      id: "goto-settings",
      to: "/settings",
      label: t("command.goto.settings"),
      icon: Settings,
    },
  ];
  const gotoFiltered = query.trim()
    ? gotoBase.filter(
        (g) => score(g.label, query.trim()) >= 0 || score(g.to, query.trim()) >= 0,
      )
    : gotoBase;
  if (gotoFiltered.length > 0) {
    sections.push({ titleKey: "command.section.goto", items: gotoFiltered });
  }

  return sections;
}

function Row({
  item,
  active,
  onActivate,
  onHover,
}: {
  item: CommandItem;
  active: boolean;
  onActivate: () => void;
  onHover: () => void;
}) {
  let icon: React.ReactNode = null;
  let primary = "";
  let secondary: string | undefined;

  if (item.type === "task") {
    icon = <ListTodo className="h-4 w-4 text-muted-foreground" />;
    primary = item.title;
    secondary = item.projectName;
  } else if (item.type === "project") {
    icon = <FolderKanban className="h-4 w-4 text-muted-foreground" />;
    primary = item.name;
  } else {
    const Icon = item.icon;
    icon = <Icon className="h-4 w-4 text-muted-foreground" />;
    primary = item.label;
  }

  return (
    <button
      type="button"
      role="option"
      aria-selected={active}
      onMouseEnter={onHover}
      onClick={onActivate}
      className={cn(
        "flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm",
        active ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/40",
      )}
    >
      {icon}
      <span className="flex-1 truncate text-foreground">{primary}</span>
      {secondary && (
        <span className="shrink-0 truncate text-xs text-muted-foreground">
          {secondary}
        </span>
      )}
      {active && (
        <CornerDownLeft className="h-3 w-3 shrink-0 text-muted-foreground" />
      )}
    </button>
  );
}

export function CommandPalette() {
  const open = useUiStore((s) => s.commandOpen);
  const closeCommand = useUiStore((s) => s.closeCommand);
  const openCommand = useUiStore((s) => s.openCommand);
  const openTaskDetail = useUiStore((s) => s.openTaskDetail);
  const navigate = useNavigate();
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const { data: tasks = [] } = useTasks();
  const { data: projects = [] } = useProjects();

  const sections = useMemo(
    () => buildSections(query, tasks, projects, t),
    [query, tasks, projects, t],
  );
  const flat = useMemo(() => sections.flatMap((s) => s.items), [sections]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      // focus the input after the dialog finishes opening
      const id = window.setTimeout(() => inputRef.current?.focus(), 50);
      return () => window.clearTimeout(id);
    }
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const meta = e.metaKey || e.ctrlKey;
      if (!meta) return;
      const key = e.key.toLowerCase();
      // Ctrl/Cmd+K is the canonical trigger; Ctrl/Cmd+S is the
      // search alias (preventDefault swallows the browser's "save
      // page" dialog).
      if (key !== "k" && key !== "s") return;
      e.preventDefault();
      const state = useUiStore.getState();
      if (state.commandOpen) state.closeCommand();
      else state.openCommand();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function activate(item: CommandItem) {
    if (item.type === "task") openTaskDetail(item.id);
    else if (item.type === "project") navigate(`/projects/${item.id}`);
    else navigate(item.to);
    closeCommand();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, Math.max(0, flat.length - 1)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const item = flat[activeIndex];
      if (item) activate(item);
    }
  }

  let cursor = 0;

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? openCommand() : closeCommand())}>
      <DialogContent
        className="top-[20%] flex max-h-[60vh] w-full translate-y-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
        showCloseButton={false}
        aria-describedby={undefined}
      >
        <div className="flex items-center gap-2 border-b border-border px-4">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t("command.placeholder")}
            className="flex-1 bg-transparent py-3 text-sm outline-none placeholder:text-muted-foreground"
            aria-label={t("command.placeholder")}
          />
          <kbd className="rounded border border-border px-1.5 py-0.5 text-xs text-muted-foreground">
            Esc
          </kbd>
        </div>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-2">
          {flat.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-muted-foreground">
              {t("command.empty")}
            </div>
          ) : (
            sections.map((section) => (
              <div key={section.titleKey}>
                <div className="px-3 pt-1 pb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {t(section.titleKey)}
                </div>
                <div className="flex flex-col gap-0.5">
                  {section.items.map((item) => {
                    const idx = cursor++;
                    return (
                      <Row
                        key={`${item.type}-${item.id}`}
                        item={item}
                        active={idx === activeIndex}
                        onActivate={() => activate(item)}
                        onHover={() => setActiveIndex(idx)}
                      />
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
