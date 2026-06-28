import type { Task } from "./schemas/index";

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

export function normalizeTaskSearchContext(raw: string): string | null {
  const trimmed = raw.trim().replace(/^@+/, "");
  if (!trimmed) return null;
  return `@${trimmed}`;
}

export function parseTaskSearchContexts(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .filter((context): context is string => typeof context === "string")
      .map((context) => normalizeTaskSearchContext(context))
      .filter((context): context is string => context !== null);
  }
  if (typeof value !== "string" || value.length === 0) return [];
  try {
    return parseTaskSearchContexts(JSON.parse(value));
  } catch {
    return [];
  }
}

function includesQuery(value: string | null | undefined, query: string): boolean {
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
    parseTaskSearchContexts(task.contexts).some((context) =>
      includesQuery(context, normalizedQuery),
    )
  ) {
    return true;
  }

  return (task.labels ?? []).some((label) =>
    includesQuery(label.name, normalizedQuery),
  );
}
