import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

export interface Label {
  id: string;
  projectId: string;
  name: string;
  color: string;
  createdAt: string;
}

export function useProjectLabels(projectId: string) {
  return useQuery({
    queryKey: ["labels", projectId],
    queryFn: () => api.get<Label[]>(`/labels/${projectId}`),
    enabled: !!projectId,
  });
}

export function useCardLabels(cardId: string) {
  return useQuery({
    queryKey: ["card-labels", cardId],
    queryFn: () => api.get<Label[]>(`/cards/${cardId}/labels`),
    enabled: !!cardId,
  });
}

export function useCreateLabel(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { name: string }) =>
      api.post<Label>(`/labels/${projectId}`, data),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["labels", projectId] }),
  });
}

export function useDeleteLabel(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (labelId: string) =>
      api.delete(`/labels/${projectId}/${labelId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["labels", projectId] });
      queryClient.invalidateQueries({ queryKey: ["card-labels"] });
    },
  });
}

export function useAddCardLabel(cardId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { labelId: string }) =>
      api.post(`/cards/${cardId}/labels`, data),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["card-labels", cardId] }),
  });
}

export function useRemoveCardLabel(cardId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (labelId: string) =>
      api.delete(`/cards/${cardId}/labels/${labelId}`),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["card-labels", cardId] }),
  });
}

export const LABEL_COLORS: Record<string, { bg: string; text: string }> = {
  red:     { bg: "bg-red-500/20", text: "text-red-400" },
  orange:  { bg: "bg-orange-500/20", text: "text-orange-400" },
  amber:   { bg: "bg-amber-500/20", text: "text-amber-400" },
  green:   { bg: "bg-green-500/20", text: "text-green-400" },
  teal:    { bg: "bg-teal-500/20", text: "text-teal-400" },
  blue:    { bg: "bg-blue-500/20", text: "text-blue-400" },
  indigo:  { bg: "bg-indigo-500/20", text: "text-indigo-400" },
  purple:  { bg: "bg-purple-500/20", text: "text-purple-400" },
};

export function getLabelClasses(color: string) {
  return LABEL_COLORS[color] ?? LABEL_COLORS["blue"];
}
