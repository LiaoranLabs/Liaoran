import {
  ACCOUNT_DELETION_CONFIRMATION,
  BackofficeDeleteAccountRequestSchema,
  BackofficeDeleteAccountResponseSchema,
  BackofficeScheduleActionRequestSchema,
  BackofficeScheduleActionResponseSchema,
  BackofficeSchedulesResponseSchema,
  BackofficeSetPlanRequestSchema,
  BackofficeUserDetailResponseSchema,
  BackofficeUserListResponseSchema,
  BackofficeWorkLoopResponseSchema,
  type BackofficeSetPlanRequest,
  type BackofficeScheduleActionRequest,
  type BackofficeSchedulesQuery,
  type BackofficeMeResponse,
  type BackofficeUserDetailResponse,
  type BackofficeUserListQuery,
  type BackofficeUserListResponse,
} from "@liaoran/shared";
import {
  queryOptions,
  useMutation,
  useQueryClient,
  useQuery,
} from "@tanstack/react-query";
import { personalApi as api } from "@/api/client";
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

function schedulesQueryKey(userId: string) {
  return [...userDetailQueryKey(userId), "schedules"] as const;
}

export function backofficeSchedulesQueryOptions(
  userId: string,
  query: BackofficeSchedulesQuery,
) {
  return queryOptions({
    queryKey: [...schedulesQueryKey(userId), query],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({
        scope: query.scope,
        limit: String(query.limit),
      });
      if (query.cursor) params.set("cursor", query.cursor);
      const response = await api.get(
        `/backoffice/users/${encodeURIComponent(userId)}/schedules?${params}`,
        signal,
      );
      return BackofficeSchedulesResponseSchema.parse(response);
    },
    refetchInterval: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
}

export function useBackofficeSchedules(
  userId: string,
  query: BackofficeSchedulesQuery,
) {
  const session = useProtectedSession();
  return useQuery({
    ...backofficeSchedulesQueryOptions(userId, query),
    enabled: session.user.admin === true && Boolean(userId),
  });
}

export function useBackofficeScheduleAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      userId,
      action,
    }: {
      userId: string;
      action: BackofficeScheduleActionRequest["action"];
    }) => {
      const response = await api.post(
        `/backoffice/users/${encodeURIComponent(userId)}/schedules/actions`,
        BackofficeScheduleActionRequestSchema.parse({ action }),
      );
      return BackofficeScheduleActionResponseSchema.parse(response);
    },
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({
        queryKey: schedulesQueryKey(variables.userId),
      });
    },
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
    refetchInterval: (query) => {
      const deletion = query.state.data?.user.deletion;
      return deletion &&
        !deletion.completedAt &&
        (deletion.processingAt || Date.parse(deletion.purgeAfter) <= Date.now())
        ? 3_000
        : false;
    },
  });
}

export function useDeleteBackofficeAccount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (userId: string) =>
      BackofficeDeleteAccountResponseSchema.parse(
        await api.post(
          `/backoffice/users/${encodeURIComponent(userId)}/deletion`,
          BackofficeDeleteAccountRequestSchema.parse({
            confirmation: ACCOUNT_DELETION_CONFIRMATION,
          }),
        ),
      ),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: backofficeUsersQueryKey }),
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

function workLoopQueryKey(userId: string) {
  return [...userDetailQueryKey(userId), "work-loop"] as const;
}

function workLoopPath(userId: string) {
  return `/backoffice/users/${encodeURIComponent(userId)}/work-loop`;
}

export function useBackofficeWorkLoop(userId: string) {
  const session = useProtectedSession();
  return useQuery({
    queryKey: workLoopQueryKey(userId),
    queryFn: async ({ signal }) =>
      BackofficeWorkLoopResponseSchema.parse(
        await api.get(workLoopPath(userId), signal),
      ),
    enabled: session.user.admin === true && Boolean(userId),
  });
}

export function useSyncBackofficeWorkLoop(userId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      BackofficeWorkLoopResponseSchema.parse(
        await api.post(`${workLoopPath(userId)}/sync`),
      ),
    onSuccess: (data) => {
      queryClient.setQueryData(workLoopQueryKey(userId), data);
    },
  });
}
