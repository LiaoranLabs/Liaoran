import type { Comment, CommentWithAuthor } from "@liaoran/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/api/client";
import {
  insertEntityInto,
  patchEntityIn,
  removeEntityFrom,
  type Snapshot,
} from "@/lib/cache-deltas";
import { createOptimisticMutation } from "@/lib/optimistic-mutation";
import { randomUUID } from "@/lib/uuid";
import { useCurrentUser } from "@/hooks/use-users";

export function useComments(taskId: string | null | undefined) {
  // Push-driven: use-ws invalidates ["comments"] on every comment.* event.
  // Cross-client comment edits/deletes don't broadcast yet — those clients
  // catch up on window-focus refetch (RQ default).
  return useQuery({
    queryKey: ["comments", { taskId }],
    queryFn: () => api.get<CommentWithAuthor[]>(`/comments?taskId=${taskId}`),
    enabled: !!taskId,
  });
}

function makeOptimisticComment(input: {
  id: string;
  taskId: string;
  text: string;
  userId: string;
  agentTaskId?: string | null;
}): CommentWithAuthor {
  const now = new Date();
  return {
    id: input.id,
    taskId: input.taskId,
    userId: input.userId,
    text: input.text,
    agentTaskId: input.agentTaskId ?? null,
    createdAt: now,
    updatedAt: now,
    author: null,
  };
}

const commentCachePredicate = (taskId: string) => (key: readonly unknown[]) =>
  key[0] === "comments" &&
  typeof key[1] === "object" &&
  key[1] !== null &&
  (key[1] as { taskId?: string }).taskId === taskId;

// ─── useCreateComment ────────────────────────────────────────────────────────

const useCreateCommentInner = createOptimisticMutation<
  {
    taskId: string;
    text: string;
    agentTaskId?: string | null;
    id: string;
    userId: string;
  },
  Comment,
  { snapshots: Snapshot[] }
>({
  mutationFn: ({ taskId, text, agentTaskId, id }) =>
    api.post<Comment>(`/comments/on/${taskId}`, {
      id,
      text,
      ...(agentTaskId ? { agentTaskId } : {}),
    }),
  apply: (qc, { taskId, text, agentTaskId, id, userId }) => {
    const optimistic = makeOptimisticComment({
      id,
      taskId,
      text,
      userId,
      agentTaskId,
    });
    const snapshots = insertEntityInto<CommentWithAuthor>(qc, {
      predicate: commentCachePredicate(taskId),
      entity: optimistic,
      position: "append",
    });
    return { snapshots };
  },
  errorToast: "Couldn't post comment.",
});

export function useCreateComment() {
  const inner = useCreateCommentInner();
  const { data: me } = useCurrentUser();
  return {
    ...inner,
    mutate: (
      vars: { taskId: string; text: string; agentTaskId?: string | null },
      options?: Parameters<typeof inner.mutate>[1],
    ) =>
      inner.mutate(
        {
          ...vars,
          id: randomUUID(),
          userId: me?.id ?? "self",
        },
        options,
      ),
    mutateAsync: (
      vars: { taskId: string; text: string; agentTaskId?: string | null },
      options?: Parameters<typeof inner.mutateAsync>[1],
    ) =>
      inner.mutateAsync(
        {
          ...vars,
          id: randomUUID(),
          userId: me?.id ?? "self",
        },
        options,
      ),
  };
}

// ─── useUpdateComment ─────────────────────────────────────────────────────────

export const useUpdateComment = createOptimisticMutation<
  { commentId: string; text: string; taskId: string },
  Comment,
  { snapshots: Snapshot[] }
>({
  mutationFn: ({ commentId, text }) =>
    api.patch<Comment>(`/comments/${commentId}`, { text }),
  apply: (qc, { commentId, text, taskId }) => {
    const snapshots = patchEntityIn<CommentWithAuthor>(qc, {
      listPredicate: commentCachePredicate(taskId),
      detailKey: ["comments", commentId],
      id: commentId,
      patch: { text, updatedAt: new Date() },
    });
    return { snapshots };
  },
  errorToast: "Couldn't update comment.",
});

// ─── useDeleteComment ─────────────────────────────────────────────────────────

export const useDeleteComment = createOptimisticMutation<
  { commentId: string; taskId: string },
  { ok: boolean },
  { snapshots: Snapshot[] }
>({
  mutationFn: ({ commentId }) =>
    api.delete<{ ok: boolean }>(`/comments/${commentId}`),
  apply: (qc, { commentId, taskId }) => {
    const snapshots = removeEntityFrom<CommentWithAuthor>(qc, {
      predicate: commentCachePredicate(taskId),
      id: commentId,
    });
    return { snapshots };
  },
  errorToast: "Couldn't delete comment.",
});
