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
  useMutation,
  useQueryClient,
  useQuery,
  type QueryClient,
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
  /** Next DO alarm time (ISO), or null when nothing is armed. */
  reminderAlarm?: string | null;
  /** Alarm-driving queues: task reminders and push-receipt checks. */
  reminders?: {
    taskId: string;
    triggerAt: string;
    title?: string;
    source?: string;
    dispatchOnly?: boolean;
  }[];
  pushReceipts?: {
    receiptId: string;
    deviceId: string;
    checkAfterAt: string;
  }[];
  /** Worker alarms of the user's live agent-run DOs. */
  agentAlarms?: {
    agentTaskId: string;
    kind: string;
    status: string;
    alarm?: string | null;
    schedules?: {
      id: string;
      callback: string | null;
      type: string;
      nextAt: string | null;
      intervalSeconds: number | null;
    }[];
    error?: string;
  }[];
  agentAlarmsError?: string;
  error?: string;
}

// Inspect a single DO's storage/migration state by its raw hex id.
// Fetches only when a doId is selected.
export function useBackofficeUserDataObjectStatus(
  doId: string | null,
  options: { refetchIntervalMs?: number } = {},
) {
  const session = useProtectedSession();
  return useQuery({
    queryKey: ["backoffice", "user-dos", "status", doId],
    queryFn: () =>
      api.get<{ status: BackofficeUserDataObjectStatus | null }>(
        `/backoffice/user-dos/${doId}/status`,
      ),
    enabled: session.user.admin === true && Boolean(doId),
    refetchInterval: options.refetchIntervalMs ?? false,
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

function invalidateBackofficeUser(queryClient: QueryClient, userId: string) {
  queryClient.invalidateQueries({ queryKey: userDetailQueryKey(userId) });
  queryClient.invalidateQueries({ queryKey: backofficeUsersQueryKey });
}

// Wipe one user's entire UserData DO (business rows + sync state). The store
// re-initializes empty and every client replica re-bootstraps. Admin-only
// and destructive.
export function useWipeBackofficeUserData() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) =>
      api.post<{ wiped: true }>(
        `/backoffice/users/${encodeURIComponent(userId)}/wipe-data`,
      ),
    onSuccess: (_data, userId) =>
      invalidateBackofficeUser(queryClient, userId),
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
