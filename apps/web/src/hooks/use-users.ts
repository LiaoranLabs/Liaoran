import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

type UserPublic = {
  id: string;
  email: string;
  name: string;
  image: string | null;
  avatarUrl: string | null;
  isAdmin: boolean;
  isBot: boolean;
  /** Set when the user finished the wedge-demo walkthrough. */
  onboardingCompletedAt?: string | null;
  /** Set on each gtd-review run completion. NULL = never reviewed. */
  lastReviewedAt?: string | null;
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

/**
 * Whether the current user has finished the wedge-demo walkthrough.
 * `undefined` while the user query is loading; `false` for new users
 * (onboardingCompletedAt is null); `true` once they've completed it.
 */
export function useOnboardingComplete(): boolean | undefined {
  const { data } = useCurrentUser();
  if (!data) return undefined;
  return Boolean(data.onboardingCompletedAt);
}

export function useMarkOnboardingComplete() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api.post<{ ok: true }>("/users/me/onboarding-complete", {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["users", "me"] });
    },
  });
}

/**
 * Reset onboarding state. Composes the two existing endpoints —
 * clears any sample-tagged tasks via /api/inbox/sample/clear, then
 * unstamps the user via /api/users/me/onboarding-reset.
 */
export function useResetOnboarding() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await api.post<{ deleted: number }>("/inbox/sample/clear", {});
      await api.post<{ ok: true }>("/users/me/onboarding-reset", {});
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["users", "me"] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["sample-inbox"] });
    },
  });
}
