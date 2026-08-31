import type { Task } from "./schemas/index";
import { contextNamesFromLabels } from "./util/label-kind.ts";

export interface TaskSearchProject {
  name?: string | null;
}

export interface TaskSearchSection {
  title?: string | null;
}

export interface TaskSearchOptions {
  projectsById?: ReadonlyMap<string, TaskSearchProject>;
  sectionsById?: ReadonlyMap<string, TaskSearchSection>;
}

export function normalizeTaskSearchQuery(query: string): string {
  return query.trim().toLowerCase();
}

function includesQuery(
  value: string | null | undefined,
  query: string,
): boolean {
  return value?.toLowerCase().includes(query) ?? false;
}

export function taskMatchesSearch(
  task: Task,
  query: string,
  options: TaskSearchOptions = {},
): boolean {
  const normalizedQuery = normalizeTaskSearchQuery(query);
  if (!normalizedQuery) return true;

  if (includesQuery(task.title, normalizedQuery)) return true;

  const projectName = task.projectId
    ? options.projectsById?.get(task.projectId)?.name
    : null;
  if (includesQuery(projectName, normalizedQuery)) return true;

  const sectionTitle = task.sectionId
    ? options.sectionsById?.get(task.sectionId)?.title
    : null;
  if (includesQuery(sectionTitle, normalizedQuery)) return true;

  if (
    contextNamesFromLabels(task.labels).some((context) =>
      includesQuery(context, normalizedQuery),
    )
  ) {
    return true;
  }

  return (task.labels ?? []).some((label) =>
    includesQuery(label.name, normalizedQuery),
  );
}
