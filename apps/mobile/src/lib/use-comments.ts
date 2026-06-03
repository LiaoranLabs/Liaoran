import type {
  CommentAuthor,
  CommentWithAuthor,
} from "@liaoran/shared";
import { randomUUID } from "@liaoran/shared/util/uuid";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import { api } from "../api/client";
import { commentsCollection } from "../collections/comments";

export { useComments } from "@liaoran/shared/hooks/use-comments";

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

function useCurrentUser() {
  return useQuery({
    queryKey: ["users", "me"],
    queryFn: () => api.get<CurrentUser>("/users/me"),
  });
}

export function useCreateComment() {
  const { data: me } = useCurrentUser();
  const [isPending, setIsPending] = useState(false);
  const userId = me?.id ?? "self";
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
        const id = randomUUID();
        const tx = commentsCollection.insert(
          buildOptimisticComment({ id, userId, author, ...vars }),
        );
        await tx.isPersisted.promise;
        return commentsCollection.get(id) as CommentWithAuthor;
      } finally {
        setIsPending(false);
      }
    },
    [author, userId],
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
