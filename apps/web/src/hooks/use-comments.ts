import type { Comment } from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

export function useComments(cardId: string) {
  return useQuery({
    queryKey: ["comments", { cardId }],
    queryFn: () => api.get<Comment[]>(`/comments?cardId=${cardId}`),
    enabled: !!cardId,
  });
}

export function useCreateComment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ cardId, text }: { cardId: string; text: string }) =>
      api.post<Comment>(`/comments/on/${cardId}`, { text }),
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
