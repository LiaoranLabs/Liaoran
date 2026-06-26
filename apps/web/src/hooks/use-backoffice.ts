import {
  BackofficeMeResponseSchema,
  BackofficeUserDetailResponseSchema,
  BackofficeUserListResponseSchema,
  type BackofficeMeResponse,
  type BackofficeUserDetailResponse,
  type BackofficeUserListQuery,
  type BackofficeUserListResponse,
} from "@liaoran/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/api/client";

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
  return useQuery({
    queryKey: ["backoffice", "me"],
    queryFn: async (): Promise<BackofficeMeResponse> => {
      const response = await api.get<BackofficeMeResponse>("/backoffice/me");
      return BackofficeMeResponseSchema.parse(response);
    },
    retry: false,
    staleTime: 60_000,
  });
}

export function useBackofficeUsers(query: BackofficeUserListQuery) {
  return useQuery({
    queryKey: [...backofficeUsersQueryKey, query],
    queryFn: async (): Promise<BackofficeUserListResponse> => {
      const response = await api.get<BackofficeUserListResponse>(
        `/backoffice/users${backofficeQueryString(query)}`,
      );
      return BackofficeUserListResponseSchema.parse(response);
    },
    staleTime: 15_000,
  });
}

export function useBackofficeUserDetail(userId: string | null | undefined) {
  return useQuery({
    queryKey: userDetailQueryKey(userId),
    queryFn: async (): Promise<BackofficeUserDetailResponse> => {
      if (!userId) throw new Error("Missing backoffice user id");
      const response = await api.get<BackofficeUserDetailResponse>(
        `/backoffice/users/${encodeURIComponent(userId)}`,
      );
      return BackofficeUserDetailResponseSchema.parse(response);
    },
    enabled: Boolean(userId),
  });
}
