import type { Board } from "@liaoran/shared";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

export function getBoardsQueryOptions(projectId: string, includeArchived = false) {
  return queryOptions({
    queryKey: ["boards", { projectId, includeArchived }],
    queryFn: () => api.get<Board[]>(`/boards?projectId=${projectId}${includeArchived ? "&includeArchived=true" : ""}`),
    enabled: !!projectId,
  });
}

export function useBoards(projectId: string, includeArchived = false) {
  return useQuery(getBoardsQueryOptions(projectId, includeArchived));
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
