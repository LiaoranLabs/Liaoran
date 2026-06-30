import {
  applyTaskFilters,
  sortTasksByKeys,
  type Task,
  type TaskQueryInput,
} from "@liaoran/shared";

interface TaskQueryContext {
  projects: Array<{ id: string; name: string }>;
  sections: Array<{ id: string; title: string }>;
}

export function filterTaskQueryTasks(
  tasks: Task[],
  input: TaskQueryInput,
  { projects, sections }: TaskQueryContext,
): Task[] {
  const projectsById = new Map(projects.map((project) => [project.id, project]));
  const sectionsById = new Map(sections.map((section) => [section.id, section]));
  const filtered = applyTaskFilters(
    tasks,
    {},
    {
      search: input.search ?? "",
      statuses: input.statuses ?? [],
      priorities: input.priorities ?? [],
      projectIds: input.projectIds ?? [],
      builtInFilterKey: input.builtInFilterKey ?? null,
      labelName: input.labelName ?? null,
      contextName: input.contextName ?? null,
      labels: input.labels ?? [],
      contexts: input.contexts ?? [],
    },
    new Date(),
    { projectsById, sectionsById },
  );

  return sortTasksByKeys(
    filtered,
    input.sort ? [input.sort.replace("-desc", "") as never] : undefined,
  );
}
