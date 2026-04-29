import type { Section } from "@liaoran/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/api/client";

export function useSections(projectId: string | null | undefined) {
  return useQuery({
    queryKey: ["sections", { projectId }],
    queryFn: () => api.get<Section[]>(`/sections?projectId=${projectId}`),
    enabled: !!projectId,
  });
}
