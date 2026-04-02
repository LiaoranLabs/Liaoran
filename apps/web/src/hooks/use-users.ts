import { useQuery } from "@tanstack/react-query";
import { api } from "@/api/client";

type UserPublic = {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
};

export function useUsers() {
  return useQuery({
    queryKey: ["users"],
    queryFn: () => api.get<UserPublic[]>("/users"),
  });
}

export function useCurrentUser() {
  return useQuery({
    queryKey: ["users", "me"],
    queryFn: () => api.get<UserPublic & { isAdmin: boolean }>("/users/me"),
  });
}
