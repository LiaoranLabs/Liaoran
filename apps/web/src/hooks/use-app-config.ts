import { useQuery } from "@tanstack/react-query";
import { api } from "@/api/client";

interface AppConfig {
  isDev: boolean;
}


export function useIsDevMode(): boolean {
  const { data } = useQuery({
    queryKey: ["app-config"],
    queryFn: () => api.get<AppConfig>("/app-config"),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    retry: 1,
  });
  return data?.isDev ?? false;
}
