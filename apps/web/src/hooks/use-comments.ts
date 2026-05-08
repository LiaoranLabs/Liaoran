import type { Comment, CommentWithAuthor } from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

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

export function useCreateComment() {
  // Cache update flows through the WS comment.created broadcast — write-
  // through in use-ws.ts prepends the new comment to the cached list.
  // No onSuccess invalidate (it would just trigger a redundant GET).
  return useMutation({
    mutationFn: ({
      taskId,
      text,
      agentTaskId,
    }: {
      taskId: string;
      text: string;
      agentTaskId?: string | null;
    }) =>
      api.post<Comment>(`/comments/on/${taskId}`, {
        text,
        ...(agentTaskId ? { agentTaskId } : {}),
      }),
  });
}

export function useUpdateComment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ commentId, text }: { commentId: string; text: string }) =>
      api.patch<Comment>(`/comments/${commentId}`, { text }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["comments"] }),
  });
}

export function useDeleteComment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (commentId: string) => api.delete(`/comments/${commentId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["comments"] }),
  });
}
