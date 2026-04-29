import type { Section } from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

export function useSections(projectId: string | null | undefined) {
  return useQuery({
    queryKey: ["sections", { projectId }],
    queryFn: () => api.get<Section[]>(`/sections?projectId=${projectId}`),
    enabled: !!projectId,
  });
}

export function useCreateSection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      projectId: string;
      title: string;
      description?: string | null;
      orderNum?: number;
    }) => api.post<Section>("/sections", body),
    onSuccess: (_data, vars) =>
      qc.invalidateQueries({ queryKey: ["sections", { projectId: vars.projectId }] }),
  });
}

export function useUpdateSection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      sectionId,
      ...body
    }: {
      sectionId: string;
      projectId: string;
      title?: string;
      description?: string | null;
      orderNum?: number | null;
      isCollapsed?: boolean | null;
    }) => api.patch<Section>(`/sections/${sectionId}`, body),
    onSuccess: (_data, vars) =>
      qc.invalidateQueries({ queryKey: ["sections", { projectId: vars.projectId }] }),
  });
}

export function useDeleteSection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ sectionId }: { sectionId: string; projectId: string }) =>
      api.delete(`/sections/${sectionId}`),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["sections", { projectId: vars.projectId }] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
}
