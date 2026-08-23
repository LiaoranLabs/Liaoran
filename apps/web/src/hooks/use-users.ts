import { useQuery } from "@tanstack/react-query";
import { api } from "@/api/client";

type UserPublic = {
  id: string;
  email: string;
  name: string;
  image: string | null;
  avatarUrl: string | null;
  isAdmin: boolean;
  isBot: boolean;
  createdAt?: string | Date;
  updatedAt?: string | Date;
};

export function useUsers() {
  return useQuery({
    queryKey: ["users"],
    queryFn: () => api.get<UserPublic[]>("/users"),
    enabled: false,
  });
}

export function useProjectUsers(projectId: string) {
  return useQuery({
    queryKey: ["users", projectId],
    queryFn: () => api.get<UserPublic[]>(`/users?projectId=${projectId}`),
    enabled: !!projectId,
  });
}

export function useCurrentUser() {
  return useQuery({
    queryKey: ["users", "me"],
    queryFn: () => api.get<UserPublic & { isAdmin: boolean }>("/users/me"),
  });
}
