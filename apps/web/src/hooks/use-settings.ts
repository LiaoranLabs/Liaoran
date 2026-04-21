import type { AppSettings } from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

export function useSettings() {
  return useQuery({
    queryKey: ["app-settings"],
    queryFn: () => api.get<AppSettings>("/ai/settings"),
  });
}

export function useUpdateSettings() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (data: Partial<AppSettings>) =>
      api.put<AppSettings>("/ai/settings", data),
    onSuccess: (settings) => {
      queryClient.setQueryData(["app-settings"], settings);
      queryClient.invalidateQueries({ queryKey: ["app-settings"] });
    },
  });
}
