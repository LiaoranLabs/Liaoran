import type { Area } from "@liaoran/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/api/client";

export function useAreas() {
  return useQuery({
    queryKey: ["areas"],
    queryFn: () => api.get<Area[]>("/areas"),
  });
}
