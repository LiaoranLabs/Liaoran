import {
  applyTaskFilterState,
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
  const filtered = applyTaskFilterState(
    tasks,
    {},
    {
      search: input.search ?? "",
      statuses: input.statuses ?? [],
      priorities: input.priorities ?? [],
      projectIds: input.projectIds ?? [],
      sectionIds: [],
      assigneeIds: input.assigneeIds ?? [],
      energyLevels: input.energyLevels ?? [],
      labels: input.labels ?? [],
      contexts: input.contexts ?? [],
      sortKeys: [],
    },
    new Date(),
    { projectsById, sectionsById },
  );

  return sortTasksByKeys(
    filtered,
    input.sort ? [input.sort.replace("-desc", "") as never] : undefined,
  );
}
