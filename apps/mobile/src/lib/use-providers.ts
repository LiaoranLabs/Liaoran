import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client";

export interface AiProviderDefault {
  provider: string;
  model: string;
}

// Read-only public view of the deployment-managed AI_PROVIDER tuple.
export function useAiProviderDefault() {
  return useQuery({
    queryKey: ["ai-provider-default"],
    queryFn: () => api.get<AiProviderDefault | null>("/ai/provider-default"),
  });
}
