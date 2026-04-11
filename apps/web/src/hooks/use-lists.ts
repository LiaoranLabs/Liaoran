import type { List } from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

export function useLists(boardId: string, includeArchived = false) {
  return useQuery({
    queryKey: ["lists", { boardId, includeArchived }],
    queryFn: () => api.get<List[]>(`/lists?boardId=${boardId}${includeArchived ? "&includeArchived=true" : ""}`),
    enabled: !!boardId,
  });
}

export function useCreateList() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      boardId,
      ...data
    }: {
      boardId: string;
      name: string;
      position: number;
      kind?: "standard" | "chat";
    }) => api.post<List>(`/lists/in/${boardId}`, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["lists"] }),
  });
}

export function useUpdateList() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      listId,
      ...data
    }: {
      listId: string;
      name?: string;
      position?: number;
      archived?: boolean;
    }) => api.patch<List>(`/lists/${listId}`, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["lists"] }),
  });
}

export function useDeleteList() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (listId: string) => api.delete(`/lists/${listId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["lists"] }),
  });
}
