import type { TaskStatus } from "@liaoran/shared";
import type { UserFilterState } from "@/lib/task-filters";

function sorted(values: readonly string[] | undefined): string[] {
  return [...(values ?? [])].sort();
}

export const taskOrderScope = {
  status(status: TaskStatus): string {
    return `status:${status}`;
  },
  today(): string {
    return "today";
  },
  filter(key: string): string {
    return `filter:${key}`;
  },
  label(name: string): string {
    return `label:${name}`;
  },
  projectList(projectId: string): string {
    return `project:${projectId}:list`;
  },
  projectKanban(projectId: string, sectionId: string | null): string {
    return `project:${projectId}:kanban:${sectionId ?? "unsorted"}`;
  },
  calendarDay(iso: string): string {
    return `calendar:day:${iso}`;
  },
  filterState(user: UserFilterState): string {
    return `filters:${JSON.stringify({
      search: user.search || null,
      statuses: sorted(user.statuses),
      priorities: sorted(user.priorities),
      projectIds: sorted(user.projectIds),
      builtInFilterKey: user.builtInFilterKey ?? null,
      labelName: user.labelName ?? null,
      contextName: user.contextName ?? null,
      labels: sorted(user.labels),
      contexts: sorted(user.contexts),
    })}`;
  },
};
