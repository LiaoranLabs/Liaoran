import {
  BackofficeSetPlanRequestSchema,
  BackofficeUserDetailResponseSchema,
  BackofficeUserListResponseSchema,
  type BackofficeSetPlanRequest,
  type BackofficeMeResponse,
  type BackofficeUserDetailResponse,
  type BackofficeUserListQuery,
  type BackofficeUserListResponse,
} from "@liaoran/shared";
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  useQuery,
} from "@tanstack/react-query";
import { api } from "@/api/client";
import { useProtectedSession } from "@/lib/session-context";

export const backofficeUsersQueryKey = ["backoffice", "users"] as const;

function userDetailQueryKey(userId: string | null | undefined) {
  return ["backoffice", "users", userId] as const;
}

function backofficeQueryString(query: BackofficeUserListQuery) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === "") continue;
    params.set(key, String(value));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export function useBackofficeMe() {
  const session = useProtectedSession();
  return {
    data: {
      admin: session.user.admin === true,
      email: session.user.email ?? "",
    } satisfies BackofficeMeResponse,
    isLoading: false,
    isError: false,
  } as const;
}

export function useBackofficeUsers(query: BackofficeUserListQuery) {
  const session = useProtectedSession();
  return useQuery({
    queryKey: [...backofficeUsersQueryKey, query],
    queryFn: async (): Promise<BackofficeUserListResponse> => {
      const response = await api.get<BackofficeUserListResponse>(
        `/backoffice/users${backofficeQueryString(query)}`,
      );
      return BackofficeUserListResponseSchema.parse(response);
    },
    enabled: session.user.admin === true,
    staleTime: 15_000,
  });
}

export interface BackofficeUserDataObjectStatus {
  ok?: boolean;
  tables?: string[];
  migrations?: string[] | null;
  syncHeadSeq?: number | null;
  rowCounts?: Record<string, number | string>;
  error?: string;
}

export interface BackofficeAllUserDataObject {
  doId: string;
  hasStoredData: boolean;
  userId: string | null;
  email: string | null;
  status?: BackofficeUserDataObjectStatus | null;
}

export type BackofficeAllUserDataObjectsPage =
  | { available: false; reason: string }
  | {
      available: true;
      namespaceId: string;
      items: BackofficeAllUserDataObject[];
      nextCursor: string | null;
    };

// Debug: page through EVERY DO in the UserData namespace via the Cloudflare
// SDK (orphans included). On-demand, cursor-paginated ("Load more"). Returns
// { available: false } in local dev where the account API isn't configured.
export function useBackofficeAllUserDataObjects(
  enabled: boolean,
  pageSize = 1000,
) {
  const session = useProtectedSession();
  return useInfiniteQuery({
    queryKey: ["backoffice", "user-dos", "all", pageSize],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api.get<BackofficeAllUserDataObjectsPage>(
        `/backoffice/user-dos/all?limit=${pageSize}${
          pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""
        }`,
      ),
    getNextPageParam: (lastPage) =>
      lastPage.available ? (lastPage.nextCursor ?? undefined) : undefined,
    enabled: enabled && session.user.admin === true,
    staleTime: 15_000,
  });
}

// Inspect a single DO's storage/migration state by its raw hex id — works
// for orphan DOs (no owning user) too. Fetches only when a doId is selected.
export function useBackofficeUserDataObjectStatus(doId: string | null) {
  const session = useProtectedSession();
  return useQuery({
    queryKey: ["backoffice", "user-dos", "status", doId],
    queryFn: () =>
      api.get<{ status: BackofficeUserDataObjectStatus | null }>(
        `/backoffice/user-dos/${doId}/status`,
      ),
    enabled: session.user.admin === true && Boolean(doId),
  });
}

// Delete an orphan DO's storage. The server refuses if the DO is owned by a
// live user, so this can only remove genuine orphans. Callers remove the row
// optimistically — the Cloudflare objects list is lagged, so invalidating
// here would just re-show the just-deleted row until the index catches up.
export function useDeleteUserDataObject() {
  return useMutation({
    mutationFn: (doId: string) =>
      api.delete<{ deleted: true }>(`/backoffice/user-dos/${doId}`),
  });
}

export function useBackofficeUserDetail(userId: string | null | undefined) {
  const session = useProtectedSession();
  return useQuery({
    queryKey: userDetailQueryKey(userId),
    queryFn: async (): Promise<BackofficeUserDetailResponse> => {
      if (!userId) throw new Error("Missing backoffice user id");
      const response = await api.get<BackofficeUserDetailResponse>(
        `/backoffice/users/${encodeURIComponent(userId)}`,
      );
      return BackofficeUserDetailResponseSchema.parse(response);
    },
    enabled: session.user.admin === true && Boolean(userId),
  });
}

// Wipe one user's entire UserData DO (business rows + sync state). The store
// re-initializes empty on the user's next request and every client replica
// re-bootstraps. Admin-only and destructive.
export function useWipeBackofficeUserData() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) =>
      api.post<{ wiped: true }>(
        `/backoffice/users/${encodeURIComponent(userId)}/wipe-data`,
      ),
    onSuccess: (_data, userId) => {
      queryClient.invalidateQueries({ queryKey: userDetailQueryKey(userId) });
      queryClient.invalidateQueries({ queryKey: backofficeUsersQueryKey });
    },
  });
}

export function useSetBackofficeUserPlan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      userId,
      plan,
    }: {
      userId: string;
      plan: BackofficeSetPlanRequest["plan"];
    }): Promise<BackofficeUserDetailResponse> => {
      const body = BackofficeSetPlanRequestSchema.parse({ plan });
      const response = await api.post<BackofficeUserDetailResponse>(
        `/backoffice/users/${encodeURIComponent(userId)}/entitlement-override`,
        body,
      );
      return BackofficeUserDetailResponseSchema.parse(response);
    },
    onSuccess: (data, variables) => {
      queryClient.setQueryData(userDetailQueryKey(variables.userId), data);
      queryClient.invalidateQueries({ queryKey: backofficeUsersQueryKey });
    },
  });
}
