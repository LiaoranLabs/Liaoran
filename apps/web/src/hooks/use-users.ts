import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, personalApi } from "@/api/client";
import { getAccessSession } from "@/lib/access-session";
import { useI18n } from "@/lib/i18n";
import { applyProfileName } from "@/lib/profile-cache";
import { useProtectedSession } from "@/lib/session-context";
import { getBoundActorId, isSpaceTransitioning } from "@/lib/space-session";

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
    queryFn: () =>
      personalApi.get<UserPublic & { isAdmin: boolean }>("/users/me"),
  });
}

export function useUpdateUserProfile() {
  const { user } = useProtectedSession();
  const { t } = useI18n();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ name }: { name: string }) => {
      const actorId = user.id;
      const isCurrentActor = () => {
        const current = queryClient.getQueryData<{
          session: { user: { id: string } } | null;
        }>(["access-session"]);
        return (
          getBoundActorId() === actorId &&
          current?.session?.user.id === actorId &&
          !isSpaceTransitioning()
        );
      };
      if (!isCurrentActor()) throw new Error(t("profile.nameSaveFailed"));
      const profile = await personalApi.patch<UserPublic>("/users/me", {
        name,
      });
      if (profile.id !== actorId || !isCurrentActor()) return null;
      const applied = await applyProfileName(
        queryClient,
        profile,
        isCurrentActor,
      );
      if (!applied) return null;
      void getAccessSession(true).catch(() => undefined);
      return profile;
    },
  });
}
