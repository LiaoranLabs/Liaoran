import type { Card } from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

type CardWithMembers = Card & { memberIds: string[] };

export function useCards(listId: string) {
  return useQuery({
    queryKey: ["cards", { listId }],
    queryFn: () => api.get<Card[]>(`/cards?listId=${listId}`),
    enabled: !!listId,
  });
}

export function useCard(cardId: string) {
  return useQuery({
    queryKey: ["cards", cardId],
    queryFn: () => api.get<CardWithMembers>(`/cards/${cardId}`),
    enabled: !!cardId,
  });
}

export function useCreateCard() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      listId,
      ...data
    }: {
      listId: string;
      name: string;
      position: number;
    }) => api.post<Card>(`/cards/in/${listId}`, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["cards"] }),
  });
}

export function useUpdateCard() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      cardId,
      ...data
    }: {
      cardId: string;
      name?: string;
      description?: string | null;
      position?: number;
      listId?: string;
      dueDate?: Date | null;
      status?: "draft" | "ready" | "in_progress" | "done";
      archived?: boolean;
    }) => api.patch<Card>(`/cards/${cardId}`, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["cards"] }),
  });
}

export function useDeleteCard() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (cardId: string) => api.delete(`/cards/${cardId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["cards"] }),
  });
}

export function useAddCardMember() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ cardId, userId }: { cardId: string; userId: string }) =>
      api.post(`/cards/${cardId}/members`, { userId }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["cards"] }),
  });
}

export function useRemoveCardMember() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ cardId, userId }: { cardId: string; userId: string }) =>
      api.delete(`/cards/${cardId}/members/${userId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["cards"] }),
  });
}
