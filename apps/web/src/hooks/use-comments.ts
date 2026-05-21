import type { Comment, CommentWithAuthor } from "@liaoran/shared";
import { commentsCollection } from "@/collections/comments";
import { useCollectionMutation } from "@/lib/collection-mutation";
import { randomUUID } from "@/lib/uuid";
import { useCurrentUser } from "@/hooks/use-users";

export { useComments } from "@liaoran/shared/hooks/use-comments";

function buildOptimisticComment(input: {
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

export function useCreateComment() {
  const { data: me } = useCurrentUser();
  const userId = me?.id ?? "self";
  return useCollectionMutation<
    { taskId: string; text: string; agentTaskId?: string | null },
    Comment
  >({
    run: async (vars) => {
      const id = randomUUID();
      await commentsCollection.insert(
        buildOptimisticComment({ id, userId, ...vars }),
      ).isPersisted.promise;
      return commentsCollection.get(id) as Comment;
    },
    errorToast: "Couldn't post comment.",
  });
}

export const useUpdateComment = () =>
  useCollectionMutation<{ commentId: string; text: string }, Comment>({
    run: async ({ commentId, text }) => {
      await commentsCollection.update(commentId, (draft) => {
        draft.text = text;
        draft.updatedAt = new Date();
      }).isPersisted.promise;
      return commentsCollection.get(commentId) as Comment;
    },
    errorToast: "Couldn't update comment.",
  });

export const useDeleteComment = () =>
  useCollectionMutation<{ commentId: string }>({
    run: async ({ commentId }) => {
      await commentsCollection.delete(commentId).isPersisted.promise;
    },
    errorToast: "Couldn't delete comment.",
  });
