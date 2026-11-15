import {
  createLocalComment,
  hydrateCommentAuthors,
  PENDING_COMMENT_AUTHOR_ID,
  type CommentAuthor,
  type CommentWithAuthor,
} from "@liaoran/shared";
import { useComments as useLocalComments } from "@liaoran/shared/hooks/use-comments";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import { personalApi as api } from "../api/client";
import { useSpaceLocalFirstClient } from "./local-first";
import { useAgents } from "./use-agents";

interface CurrentUser {
  id: string;
  email: string;
  name: string;
  image: string | null;
  avatarUrl: string | null;
  isBot?: boolean;
}

type OptimisticCommentAuthor = CommentAuthor | null;

interface CreateCommentVars {
  taskId: string;
  text: string;
  agentTaskId?: string | null;
}

interface CreateCommentMutationOptions {
  onSuccess?: (comment: CommentWithAuthor) => void;
  onError?: (error: unknown) => void;
}

function useCurrentUser() {
  return useQuery({
    queryKey: ["users", "me"],
    queryFn: () => api.get<CurrentUser>("/users/me"),
  });
}

export function useComments(taskId: string | null | undefined) {
  const result = useLocalComments(taskId);
  const { data: agents = [] } = useAgents({ includeHumans: true });
  const data = useMemo(
    () =>
      result.data ? hydrateCommentAuthors(result.data, agents) : result.data,
    [agents, result.data],
  );
  return { ...result, data };
}

export function useCreateComment() {
  const localFirstClient = useSpaceLocalFirstClient();
  const { data: me } = useCurrentUser();
  const [isPending, setIsPending] = useState(false);
  const userId = me?.id ?? PENDING_COMMENT_AUTHOR_ID;
  const author: OptimisticCommentAuthor = useMemo(() => {
    const name = me?.name.trim();
    if (!me || !name) return null;
    return {
      id: me.id,
      name,
      avatarUrl: me.avatarUrl ?? me.image ?? null,
      isBot: me.isBot ?? false,
    };
  }, [me]);

  const mutateAsync = useCallback(
    async (vars: CreateCommentVars) => {
      setIsPending(true);
      try {
        return await createLocalComment(localFirstClient, {
          userId,
          author,
          ...vars,
        });
      } finally {
        setIsPending(false);
      }
    },
    [author, userId, localFirstClient],
  );

  const mutate = useCallback(
    (vars: CreateCommentVars, options?: CreateCommentMutationOptions) => {
      void mutateAsync(vars)
        .then((comment) => {
          options?.onSuccess?.(comment);
        })
        .catch((error: unknown) => {
          options?.onError?.(error);
        });
    },
    [mutateAsync],
  );

  return {
    isPending,
    mutate,
    mutateAsync,
  };
}
