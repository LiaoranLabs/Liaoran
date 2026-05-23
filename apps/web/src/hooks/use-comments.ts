import type {
  Comment,
  CommentAuthor,
  CommentWithAuthor,
} from "@liaoran/shared";
import { commentsCollection } from "@/collections/comments";
import { useCollectionMutation } from "@/lib/collection-mutation";
import { randomUUID } from "@/lib/uuid";
import { useCurrentUser } from "@/hooks/use-users";

export { useComments } from "@liaoran/shared/hooks/use-comments";

type OptimisticCommentAuthor = CommentAuthor | null;

function buildOptimisticComment(input: {
  id: string;
  taskId: string;
  text: string;
  userId: string;
  author: OptimisticCommentAuthor;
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
    author: input.author,
  };
}

export function useCreateComment() {
  const { data: me } = useCurrentUser();
  const userId = me?.id ?? "self";
  const author: OptimisticCommentAuthor = me?.name.trim()
    ? {
        id: me.id,
        name: me.name.trim(),
        avatarUrl: me.avatarUrl ?? me.image ?? null,
        isBot: me.isBot,
      }
    : null;

  return useCollectionMutation<
    { taskId: string; text: string; agentTaskId?: string | null },
    CommentWithAuthor
  >({
    run: async (vars) => {
      const id = randomUUID();
      await commentsCollection.insert(
        buildOptimisticComment({ id, userId, author, ...vars }),
      ).isPersisted.promise;
      return commentsCollection.get(id) as CommentWithAuthor;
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
