import {
  createLocalComment,
  deleteLocalComment,
  updateLocalComment,
  type Comment,
  type CommentAuthor,
  type CommentWithAuthor,
} from "@liaoran/shared";
import { localFirstClient } from "@/lib/local-first";
import { useLocalMutation } from "@/lib/local-mutation";
import { useCurrentUser } from "@/hooks/use-users";

export { useComments } from "@liaoran/shared/hooks/use-comments";

type OptimisticCommentAuthor = CommentAuthor | null;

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

  return useLocalMutation<
    { taskId: string; text: string; agentTaskId?: string | null },
    CommentWithAuthor
  >({
    run: async (vars) => {
      return createLocalComment(localFirstClient, { userId, author, ...vars });
    },
    errorToast: "Couldn't post comment.",
  });
}

export const useUpdateComment = () =>
  useLocalMutation<{ commentId: string; text: string }, Comment>({
    run: async ({ commentId, text }) => {
      return updateLocalComment(localFirstClient, commentId, text);
    },
    errorToast: "Couldn't update comment.",
  });

export const useDeleteComment = () =>
  useLocalMutation<{ commentId: string }>({
    run: async ({ commentId }) => {
      await deleteLocalComment(localFirstClient, commentId);
    },
    errorToast: "Couldn't delete comment.",
  });
