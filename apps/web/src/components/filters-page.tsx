import type { Task, TaskStatus } from "@liaoran/shared";
import { AtSign, Plus, Search, Tag, X } from "lucide-react";
import { useMemo, useState } from "react";
import { TaskDetailDialog } from "./task-detail-dialog";
import { LabelCreateDialog } from "./label-create-dialog";
import { FILTERS, type FilterKey } from "./filters";
import { TaskItem } from "./task-item";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useLabelTasks,
  useLabelsWithCounts,
} from "@/hooks/use-labels";
import { useProjects } from "@/hooks/use-projects";
import { useTasks } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type StatusOption = TaskStatus | "all";
type PriorityOption = "low" | "medium" | "high" | "urgent" | "all";

const STATUS_OPTIONS: StatusOption[] = [
  "all",
  "inbox",
  "next",
  "in_progress",
  "waiting",
  "blocked",
  "someday",
  "reference",
  "done",
  "archived",
];

const PRIORITY_OPTIONS: PriorityOption[] = [
  "all",
  "urgent",
  "high",
  "medium",
  "low",
];

export function FiltersPage() {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusOption>("all");
  const [priority, setPriority] = useState<PriorityOption>("all");
  const [projectId, setProjectId] = useState<string>("all");
  const [filterKey, setFilterKey] = useState<FilterKey | null>(null);
  const [labelName, setLabelName] = useState<string | null>(null);
  const [contextName, setContextName] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [includeArchived, setIncludeArchived] = useState(false);

  // Server hides archived by default. Either the toggle, or picking
  // status=archived in the dropdown, has to opt them in.
  // Server also defaults to kind=user; the "GTD meta" chip flips that.
  const activeFilter = filterKey
    ? FILTERS.find((f) => f.key === filterKey)
    : null;
  const serverKind: "gtd-meta" | undefined =
    activeFilter?.serverScope === "gtd-meta" ? "gtd-meta" : undefined;
  const { data: allTasks = [], isLoading: tasksLoading } = useTasks({
    includeArchived: includeArchived || status === "archived",
    kind: serverKind,
  });
  const { data: labelTasks = [], isLoading: labelTasksLoading } = useLabelTasks(
    labelName,
  );
  const { data: contextTasks = [], isLoading: contextTasksLoading } =
    useLabelTasks(contextName);
  const { data: labels = [] } = useLabelsWithCounts(undefined);
  const { data: contextLabels = [] } = useLabelsWithCounts(undefined, "context");
  const { data: projects = [] } = useProjects();

  const baseTasks: Task[] = labelName
    ? labelTasks
    : contextName
      ? contextTasks
      : allTasks;
  const contextTaskIds = useMemo(
    () => new Set(contextTasks.map((task) => task.id)),
    [contextTasks],
  );
  const projectsById = useMemo(() => {
    const m = new Map<string, { id: string; name: string }>();
    for (const p of projects) m.set(p.id, { id: p.id, name: p.name });
    return m;
  }, [projects]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filterDef = filterKey
      ? FILTERS.find((f) => f.key === filterKey)
      : null;
    return baseTasks.filter((task) => {
      if (labelName && contextName && !contextTaskIds.has(task.id)) {
        return false;
      }
      if (status !== "all" && task.status !== status) return false;
      if (priority !== "all" && task.priority !== priority) return false;
      if (projectId === "none" && task.projectId) return false;
      if (
        projectId !== "all" &&
        projectId !== "none" &&
        task.projectId !== projectId
      ) {
        return false;
      }
      if (filterDef && !filterDef.match(task)) return false;
      if (q) {
        // Search matches the task's title OR the name of its project.
        const titleHit = task.title.toLowerCase().includes(q);
        const proj = task.projectId
          ? projectsById.get(task.projectId)?.name.toLowerCase()
          : null;
        const projectHit = proj ? proj.includes(q) : false;
        if (!titleHit && !projectHit) return false;
      }
      return true;
    });
  }, [
    baseTasks,
    search,
    status,
    priority,
    projectId,
    filterKey,
    projectsById,
    labelName,
    contextName,
    contextTaskIds,
  ]);

  const builtInCounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const f of FILTERS) {
      out[f.key] = baseTasks.filter(f.match).length;
    }
    return out;
  }, [baseTasks]);

  const isFiltered =
    search.trim() !== "" ||
    status !== "all" ||
    priority !== "all" ||
    projectId !== "all" ||
    filterKey !== null ||
    labelName !== null ||
    contextName !== null ||
    includeArchived;

  function clearAll() {
    setSearch("");
    setStatus("all");
    setPriority("all");
    setProjectId("all");
    setFilterKey(null);
    setLabelName(null);
    setContextName(null);
    setIncludeArchived(false);
  }

  const isLoading =
    tasksLoading ||
    (labelName && labelTasksLoading) ||
    (contextName && contextTasksLoading);

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-border px-6 py-4">
        <h1 className="text-xl font-semibold">{t("filters.title")}</h1>
      </div>

      {/* Filter controls */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-6 py-2">
        <div className="relative min-w-[200px] max-w-md flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("filters.searchPlaceholder")}
            className="h-8 pl-8 text-sm"
          />
        </div>
        <Select value={status} onValueChange={(v) => setStatus(v as StatusOption)}>
          <SelectTrigger className="h-8 w-[140px] text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STATUS_OPTIONS.map((s) => (
              <SelectItem key={s} value={s}>
                {s === "all" ? t("filters.statusAll") : s.replace("_", " ")}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={priority}
          onValueChange={(v) => setPriority(v as PriorityOption)}
        >
          <SelectTrigger className="h-8 w-[140px] text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PRIORITY_OPTIONS.map((p) => (
              <SelectItem key={p} value={p}>
                {p === "all" ? t("filters.priorityAll") : p}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={projectId} onValueChange={setProjectId}>
          <SelectTrigger className="h-8 w-[180px] text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("filters.projectAll")}</SelectItem>
            <SelectItem value="none">{t("filters.projectNone")}</SelectItem>
            {projects.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div
          className={cn(
            "inline-flex items-center gap-1.5 rounded px-1.5 py-1 text-xs transition-colors",
            includeArchived
              ? "text-foreground"
              : "text-muted-foreground",
          )}
        >
          <Checkbox
            checked={includeArchived}
            onChange={setIncludeArchived}
            size="sm"
            aria-label={t("filters.includeArchived")}
          />
          <button
            type="button"
            onClick={() => setIncludeArchived((v) => !v)}
            className="hover:text-foreground"
          >
            {t("filters.includeArchived")}
          </button>
        </div>
        {isFiltered && (
          <button
            type="button"
            onClick={clearAll}
            className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <X className="h-3 w-3" />
            {t("filters.clearAll")}
          </button>
        )}
      </div>

      {/* Built-in filter chips */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-6 py-2">
        <span className="mr-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {t("filters.section.builtIn")}
        </span>
        {FILTERS.map((f) => {
          const Icon = f.icon;
          const active = filterKey === f.key;
          // Server-scope chips swap the dataset, so a precomputed count from
          // the current dataset would always read 0 when inactive — hide it.
          const showCount = !f.serverScope;
          const count = builtInCounts[f.key] ?? 0;
          return (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilterKey(active ? null : f.key)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition",
                active
                  ? "border-primary/40 bg-primary/10 text-foreground"
                  : "border-border text-muted-foreground hover:bg-accent/40 hover:text-foreground",
              )}
            >
              <Icon className="h-3 w-3" />
              <span>{t(f.labelKey)}</span>
              {showCount && (
                <span className="text-muted-foreground/70">{count}</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Label chips */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-6 py-2">
        <span className="mr-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {t("filters.section.labels")}
        </span>
        <button
          type="button"
          onClick={() => setLabelName(null)}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition",
            labelName === null
              ? "border-primary/40 bg-primary/10 text-foreground"
              : "border-border text-muted-foreground hover:bg-accent/40 hover:text-foreground",
          )}
        >
          {t("filters.allLabels")}
        </button>
        {labels.map((label) => {
          const active = labelName === label.name;
          return (
            <button
              key={label.name}
              type="button"
              onClick={() => setLabelName(active ? null : label.name)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition",
                active
                  ? "border-primary/40 bg-primary/10 text-foreground"
                  : "border-border text-muted-foreground hover:bg-accent/40 hover:text-foreground",
              )}
            >
              <Tag
                className="h-3 w-3"
                style={label.color ? { color: label.color } : undefined}
              />
              <span>{label.name}</span>
              <span className="text-muted-foreground/70">{label.taskCount}</span>
            </button>
          );
        })}
        <Button
          variant="ghost"
          size="icon-xs"
          onClick={() => setCreateOpen(true)}
          aria-label={t("filters.addLabel")}
          className="ml-auto"
        >
          <Plus className="h-3 w-3" />
        </Button>
      </div>

      {/* Context chips */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-6 py-2">
        <span className="mr-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {t("filters.section.contexts")}
        </span>
        <button
          type="button"
          onClick={() => setContextName(null)}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition",
            contextName === null
              ? "border-primary/40 bg-primary/10 text-foreground"
              : "border-border text-muted-foreground hover:bg-accent/40 hover:text-foreground",
          )}
        >
          {t("filters.allContexts")}
        </button>
        {contextLabels.length === 0 ? (
          <span className="text-xs text-muted-foreground">
            {t("filters.contextsEmpty")}
          </span>
        ) : (
          contextLabels.map((context) => {
            const active = contextName === context.name;
            return (
              <button
                key={context.name}
                type="button"
                onClick={() => setContextName(active ? null : context.name)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition",
                  active
                    ? "border-primary/40 bg-primary/10 text-foreground"
                    : "border-border text-muted-foreground hover:bg-accent/40 hover:text-foreground",
                )}
              >
                <AtSign
                  className="h-3 w-3"
                  style={context.color ? { color: context.color } : undefined}
                />
                <span>@{context.name.replace(/^@+/, "")}</span>
                <span className="text-muted-foreground/70">
                  {context.taskCount}
                </span>
              </button>
            );
          })
        )}
      </div>

      {/* Task list */}
      <div className="flex-1 overflow-y-auto px-6 py-4">
        <div className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {t("filters.section.tasks")}
          <Badge variant="secondary">{filtered.length}</Badge>
        </div>
        {isLoading ? (
          <div className="text-sm text-muted-foreground">{t("common.loading")}</div>
        ) : filtered.length === 0 ? (
          <div className="rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
            {t("filters.empty")}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {filtered.map((task) => (
              <TaskItem key={task.id} task={task} />
            ))}
          </div>
        )}
      </div>

      <LabelCreateDialog open={createOpen} onOpenChange={setCreateOpen} />
      <TaskDetailDialog />
    </div>
  );
}
