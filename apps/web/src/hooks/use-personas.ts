import { useQuery } from "@tanstack/react-query";
import { api } from "@/api/client";

export interface Persona {
  key: string;
  displayName: string;
  systemPrompt: string;
  tools: string[];
}

export function usePersonas() {
  return useQuery({
    queryKey: ["personas"],
    queryFn: async () => {
      const res = await api.get<{ personas: Persona[] }>("/personas");
      return res.personas;
    },
    staleTime: Infinity,
  });
}
