import { useEffect } from "react";
import { useLiveQuery } from "@tanstack/react-db";
import { eq } from "@tanstack/db";
import { NONE_ID, toQueryState } from "./internal";
import { useCollections } from "./use-collections-context";

export function useComments(taskId: string | null | undefined) {
  const {
    comments: commentsCollection,
    loaders: { loadCommentsForTask },
  } = useCollections();

  // Lazy hydration: pull this task's comments into the collection
  // when the hook mounts. The factory dedupes concurrent calls for
  // the same taskId so multiple subscribers don't fan out N requests.
  useEffect(() => {
    if (!taskId) return;
    loadCommentsForTask(taskId).catch(() => {
      /* silenced — the comment thread surfaces its own empty state */
    });
  }, [taskId, loadCommentsForTask]);

  const live = useLiveQuery(
    (q) =>
      q
        .from({ comments: commentsCollection })
        .where(({ comments }) => eq(comments.taskId, taskId ?? NONE_ID))
        .orderBy(({ comments }) => comments.createdAt),
    [taskId, commentsCollection],
  );
  return toQueryState(live, !!taskId);
}
