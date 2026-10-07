import type { TaskStatus } from "../schemas/index.ts";
import { useLocalDbSelector } from "./use-local-first-context.ts";

export function useTasks(filter?: {
  status?: TaskStatus;
  projectId?: string;
  includeArchived?: boolean;
  kind?: "user" | "all";
}) {
  const data = useLocalDbSelector(
    (db) =>
      db
        .listTasks()
        .filter(
          (task) =>
            (!filter?.status || task.status === filter.status) &&
            (!filter?.projectId || task.projectId === filter.projectId) &&
            ((filter?.kind ?? "user") !== "user" || task.kind === "user") &&
            (filter?.includeArchived || task.status !== "archived"),
        )
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
    [filter?.status, filter?.projectId, filter?.kind, filter?.includeArchived],
  );
  return { data, isLoading: false, isError: false };
}

export function useTask(taskId: string | null | undefined) {
  const result = useLocalDbSelector(
    (db) => {
      const row = taskId ? db.getEntityRow("tasks", [taskId]) : null;
      return {
        data: taskId
          ? db.listTasks().find((task) => task.id === taskId)
          : undefined,
        isDeleted: row?.deletedAt != null,
      };
    },
    [taskId],
  );
  return {
    ...result,
    isLoading: false,
    isError: false,
  };
}
