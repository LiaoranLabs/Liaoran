import { useQuery } from "@tanstack/react-query";
import { api } from "@/api/client";

interface AppConfig {
  isDev: boolean;
}

/** Deployment-level dev flag (wrangler IS_DEV), served by
 * /api/app-config — the one channel through which the static web
 * bundle learns deployment facts. Defaults to false until loaded, so
 * dev-only affordances appear late rather than flashing in prod. */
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
