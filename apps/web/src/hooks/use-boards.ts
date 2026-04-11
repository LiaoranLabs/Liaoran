import type { Board } from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

export function useBoards(projectId: string, includeArchived = false) {
  return useQuery({
    queryKey: ["boards", { projectId, includeArchived }],
    queryFn: () => api.get<Board[]>(`/boards?projectId=${projectId}${includeArchived ? "&includeArchived=true" : ""}`),
    enabled: !!projectId,
  });
}

export function useCreateBoard() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      projectId,
      ...data
    }: {
      projectId: string;
      name?: string;
      position: number;
    }) => api.post<Board>(`/boards/in/${projectId}`, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["boards"] }),
  });
}

export function useUpdateBoard() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      boardId,
      ...data
    }: {
      boardId: string;
      name?: string;
      position?: number;
      archived?: boolean;
    }) => api.patch<Board>(`/boards/${boardId}`, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["boards"] }),
  });
}

export function useDeleteBoard() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (boardId: string) => api.delete(`/boards/${boardId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["boards"] }),
  });
}
