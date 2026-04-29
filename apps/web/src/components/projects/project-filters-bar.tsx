import type { TaskStatus } from "@liaoran/shared";
import { Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useProjectAgents } from "@/hooks/use-project-agents";
import { useI18n } from "@/lib/i18n";

export type ProjectFilterStatus =
  | "all"
  | "inbox"
  | "next"
  | "waiting"
  | "in_progress"
  | "blocked"
  | "someday"
  | "reference"
  | "done";

export type ProjectAssigneeFilter = "all" | "none" | string;

export interface ProjectFilters {
  search: string;
  status: ProjectFilterStatus;
  assigneeId: ProjectAssigneeFilter;
  showArchived: boolean;
}

export const defaultProjectFilters: ProjectFilters = {
  search: "",
  status: "all",
  assigneeId: "all",
  showArchived: false,
};

const STATUS_OPTIONS: ProjectFilterStatus[] = [
  "all",
  "inbox",
  "next",
  "waiting",
  "in_progress",
  "blocked",
  "someday",
  "reference",
  "done",
];

const STATUS_LABEL: Record<ProjectFilterStatus, string> = {
  all: "All",
  inbox: "Inbox",
  next: "Next",
  waiting: "Waiting",
  in_progress: "In progress",
  blocked: "Blocked",
  someday: "Someday",
  reference: "Reference",
  done: "Done",
};

export function matchesProjectFilters(
  task: { title: string; status: TaskStatus; assigneeId: string | null | undefined },
  filters: ProjectFilters,
): boolean {
  if (!filters.showArchived && task.status === "archived") return false;
  if (filters.status !== "all" && task.status !== filters.status) return false;
  if (filters.assigneeId === "none" && task.assigneeId) return false;
  if (
    filters.assigneeId !== "all" &&
    filters.assigneeId !== "none" &&
    task.assigneeId !== filters.assigneeId
  ) {
    return false;
  }
  if (filters.search.trim()) {
    const q = filters.search.trim().toLowerCase();
    if (!task.title.toLowerCase().includes(q)) return false;
  }
  return true;
}

export function ProjectFiltersBar({
  projectId,
  filters,
  onChange,
}: {
  projectId: string;
  filters: ProjectFilters;
  onChange: (next: ProjectFilters) => void;
}) {
  const { t } = useI18n();
  const { data: members = [] } = useProjectAgents(projectId);
  const isFiltered =
    filters.search.trim() !== "" ||
    filters.status !== "all" ||
    filters.assigneeId !== "all" ||
    filters.showArchived;

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-6 py-2">
      <div className="relative flex-1 min-w-[180px] max-w-md">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={filters.search}
          onChange={(e) => onChange({ ...filters, search: e.target.value })}
          placeholder={t("projectFilters.searchPlaceholder")}
          className="h-8 pl-8 text-sm"
        />
      </div>

      <Select
        value={filters.status}
        onValueChange={(v) =>
          onChange({ ...filters, status: v as ProjectFilterStatus })
        }
      >
        <SelectTrigger className="h-8 w-[140px] text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {STATUS_OPTIONS.map((s) => (
            <SelectItem key={s} value={s}>
              {STATUS_LABEL[s]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select
        value={filters.assigneeId}
        onValueChange={(v) =>
          onChange({ ...filters, assigneeId: v as ProjectAssigneeFilter })
        }
      >
        <SelectTrigger className="h-8 w-[180px] text-xs">
          <SelectValue placeholder={t("projectFilters.assignee")} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{t("projectFilters.assigneeAll")}</SelectItem>
          <SelectItem value="none">{t("projectFilters.assigneeNone")}</SelectItem>
          {members.map((m) => (
            <SelectItem key={m.agentId} value={m.agentId}>
              {m.agent.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-accent/40">
        <input
          type="checkbox"
          checked={filters.showArchived}
          onChange={(e) =>
            onChange({ ...filters, showArchived: e.target.checked })
          }
          className="h-3.5 w-3.5"
        />
        {t("projectFilters.showArchived")}
      </label>

      {isFiltered && (
        <button
          type="button"
          onClick={() => onChange(defaultProjectFilters)}
          className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
          title={t("projectFilters.clear")}
        >
          <X className="h-3 w-3" />
          {t("projectFilters.clear")}
        </button>
      )}
    </div>
  );
}
