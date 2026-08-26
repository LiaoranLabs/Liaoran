import {
  createLocalComment,
  deleteLocalComment,
  hydrateCommentAuthors,
  PENDING_COMMENT_AUTHOR_ID,
  updateLocalComment,
  type Comment,
  type CommentAuthor,
  type CommentWithAuthor,
} from "@liaoran/shared";
import { useComments as useLocalComments } from "@liaoran/shared/hooks/use-comments";
import { useMemo } from "react";
import { localFirstClient } from "@/lib/local-first";
import { useLocalMutation } from "@/lib/local-mutation";
import { useAgents } from "@/hooks/use-agents";
import { useCurrentUser } from "@/hooks/use-users";

type OptimisticCommentAuthor = CommentAuthor | null;

export function useComments(taskId: string | null | undefined) {
  const result = useLocalComments(taskId);
  const { data: agents = [] } = useAgents({ includeHumans: true });
  const data = useMemo(
    () =>
      result.data
        ? hydrateCommentAuthors(result.data, agents)
        : result.data,
    [agents, result.data],
  );
  return { ...result, data };
}

export function useCreateComment() {
  const { data: me } = useCurrentUser();
  const userId = me?.id ?? PENDING_COMMENT_AUTHOR_ID;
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
