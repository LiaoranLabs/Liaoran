import { useLocalDbSelector } from "./use-local-first-context";

export function useComments(taskId: string | null | undefined) {
  const data = useLocalDbSelector(
    (db) =>
      taskId
        ? db
            .listCommentsForTask(taskId)
            .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        : undefined,
    [taskId],
  );
  return { data, isLoading: false, isError: false };
}
