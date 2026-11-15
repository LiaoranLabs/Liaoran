import { useQuery } from "@tanstack/react-query";
import { useSpaceSnapshot } from "../stores/space-store";
import { useSpaceApi } from "./space-api";

export interface OrganizationPerson {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string | null;
}

export function useOrganizationPeople() {
  const api = useSpaceApi();
  const { space, userId } = useSpaceSnapshot();
  return useQuery({
    queryKey: ["organization-people", userId, space?.id],
    queryFn: ({ signal }) => api.get<OrganizationPerson[]>("/users", signal),
    enabled: space?.kind === "organization",
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
}
