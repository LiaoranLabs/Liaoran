import { useEffect } from "react";
import { useLiveQuery } from "@tanstack/react-db";
import { eq } from "@tanstack/db";
import { useCollections } from "./use-collections-context";

// One-shot dev warning: if an app forgets to wire `loaders.loadCommentsForTask`,
// comments would appear permanently empty (the collection starts empty by
// design — see packages/shared/src/collections/comments.ts). Warn once so
// it's caught in development instead of looking like "task has no comments".
let warnedMissingLoader = false;

export function useComments(taskId: string | null | undefined) {
  const { comments: commentsCollection, loaders } = useCollections();
  const loadForTask = loaders?.loadCommentsForTask;

  // Lazy hydration: pull this task's comments into the collection
  // when the hook mounts. Idempotent — repeated mounts on the same
  // taskId just overwrite with the latest server rows.
  useEffect(() => {
    if (!taskId) return;
    if (!loadForTask) {
      if (
        !warnedMissingLoader &&
        typeof process !== "undefined" &&
        process.env?.NODE_ENV !== "production"
      ) {
        warnedMissingLoader = true;
        // eslint-disable-next-line no-console
        console.warn(
          "[useComments] No loaders.loadCommentsForTask wired in CollectionProvider — " +
            "comments will not hydrate. Pass `loaders: { loadCommentsForTask: bundle.loadCommentsForTask }` " +
            "when constructing the Collections value in main.tsx / _layout.tsx.",
        );
      }
      return;
    }
    loadForTask(taskId).catch(() => {
      /* silenced — the comment thread surfaces its own empty state */
    });
  }, [taskId, loadForTask]);

  const live = useLiveQuery(
    (q) =>
      q
        .from({ comments: commentsCollection })
        .where(({ comments }) => eq(comments.taskId, taskId ?? "__none__"))
        .orderBy(({ comments }) => comments.createdAt),
    [taskId, commentsCollection],
  );

  return {
    data: taskId ? live.data : undefined,
    isLoading: !!taskId && (live.status === "loading" || live.status === "idle"),
    isError: live.status === "error",
  };
}
