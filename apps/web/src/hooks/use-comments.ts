import type { Comment, CommentWithAuthor } from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

export function useComments(
  taskId: string | null | undefined,
  options?: { live?: boolean },
) {
  return useQuery({
    queryKey: ["comments", { taskId }],
    queryFn: () => api.get<CommentWithAuthor[]>(`/comments?taskId=${taskId}`),
    enabled: !!taskId,
    refetchInterval: options?.live ? 1000 : false,
  });
}

export function useCreateComment() {
  const queryClient = useQueryClient();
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
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["comments"] }),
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
