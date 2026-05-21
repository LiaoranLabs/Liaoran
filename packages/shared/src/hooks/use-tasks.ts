import { useLiveQuery } from "@tanstack/react-db";
import { eq, not } from "@tanstack/db";
import type { TaskStatus } from "../schemas/index.ts";
import { NONE_ID, toQueryState } from "./internal.ts";
import { useCollections } from "./use-collections-context.ts";

export function useTasks(filter?: {
  status?: TaskStatus;
  projectId?: string;
  includeArchived?: boolean;
  kind?: "user" | "all";
}) {
  const { tasks: tasksCollection } = useCollections();
  const live = useLiveQuery(
    (q) => {
      let chain = q.from({ tasks: tasksCollection });
      if (filter?.status) {
        const status = filter.status;
        chain = chain.where(({ tasks }) => eq(tasks.status, status));
      }
      if (filter?.projectId) {
        const projectId = filter.projectId;
        chain = chain.where(({ tasks }) => eq(tasks.projectId, projectId));
      }
      if ((filter?.kind ?? "user") === "user") {
        chain = chain.where(({ tasks }) => eq(tasks.kind, "user"));
      }
      if (!filter?.includeArchived) {
        chain = chain.where(({ tasks }) => not(eq(tasks.status, "archived")));
      }
      // Sort by orderNum (kanban / section ordering), createdAt as
      // tiebreaker for tasks with no orderNum. Live queries re-emit
      // by entity key, so we re-establish the order explicitly.
      return chain
        .orderBy(({ tasks }) => tasks.orderNum)
        .orderBy(({ tasks }) => tasks.createdAt);
    },
    [
      filter?.status,
      filter?.projectId,
      filter?.kind,
      filter?.includeArchived,
      tasksCollection,
    ],
  );
  return { ...toQueryState(live), data: live.data ?? [] };
}

export function useTask(taskId: string | null | undefined) {
  const { tasks: tasksCollection } = useCollections();
  const live = useLiveQuery(
    (q) =>
      q
        .from({ tasks: tasksCollection })
        .where(({ tasks }) => eq(tasks.id, taskId ?? NONE_ID))
        .findOne(),
    [taskId, tasksCollection],
  );
  return toQueryState(live, !!taskId);
}
