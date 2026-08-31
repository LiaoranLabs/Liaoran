import { useLocalDbSelector } from "./use-local-first-context";
export type { ProjectWithRole } from "../local-db/types";

export function useProjects(includeArchived = false) {
  const data = useLocalDbSelector(
    (db) =>
      db
        .listProjects()
        .filter((project) => includeArchived || project.status !== "archived"),
    [includeArchived],
  );
  return { data, isLoading: false, isError: false };
}

export function useProject(projectId: string | null | undefined) {
  const data = useLocalDbSelector(
    (db) =>
      projectId
        ? db.listProjects().find((project) => project.id === projectId)
        : undefined,
    [projectId],
  );
  return {
    data: projectId ? data : undefined,
    isLoading: false,
    isError: false,
  };
}
