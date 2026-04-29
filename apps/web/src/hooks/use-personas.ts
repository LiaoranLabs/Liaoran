import { useQuery } from "@tanstack/react-query";
import { api } from "@/api/client";

export interface Persona {
  key: string;
  persona: string;
  systemPrompt: string;
  tools: string[];
}

export function usePersonas() {
  return useQuery({
    queryKey: ["personas"],
    queryFn: async () => {
      const raw = await api.get<Record<string, Omit<Persona, "key">>>("/agents/personas");
      return Object.entries(raw).map(([key, value]) => ({ key, ...value }));
    },
    staleTime: Infinity,
  });
}
