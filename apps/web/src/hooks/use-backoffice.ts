import {
  BackofficeUserDetailResponseSchema,
  BackofficeUserListResponseSchema,
  type BackofficeMeResponse,
  type BackofficeUserDetailResponse,
  type BackofficeUserListQuery,
  type BackofficeUserListResponse,
} from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
  oplogHeadSeq?: number | null;
  rowCounts?: Record<string, number | string>;
  error?: string;
}

export interface BackofficeUserDataObject {
  userId: string;
  email: string;
  createdAt: string;
  doId: string;
  status: BackofficeUserDataObjectStatus | null;
}

export interface BackofficeUserDataObjectsResponse {
  count: number;
  scannedUsers: number;
  items: BackofficeUserDataObject[];
}

// Debug: enumerate every user DO with its storage/migration state. Fans out
// one DO subrequest per user server-side, so it's loaded on demand (enabled)
// rather than eagerly.
export function useBackofficeUserDataObjects(enabled: boolean, limit = 500) {
  const session = useProtectedSession();
  return useQuery({
    queryKey: ["backoffice", "user-dos", limit],
    queryFn: () =>
      api.get<BackofficeUserDataObjectsResponse>(
        `/backoffice/user-dos?limit=${limit}`,
      ),
    enabled: enabled && session.user.admin === true,
    staleTime: 15_000,
  });
}

export interface BackofficeAllUserDataObject {
  doId: string;
  hasStoredData: boolean;
  userId: string | null;
  email: string | null;
  status?: BackofficeUserDataObjectStatus | null;
}

export interface BackofficeAllUserDataObjectsResponse {
  namespaceId: string;
  totalObjects: number;
  ownedObjects: number;
  orphanObjects: number;
  truncated: boolean;
  items: BackofficeAllUserDataObject[];
}

// Debug: enumerate EVERY DO in the UserData namespace via the Cloudflare
// REST API (orphans included). On-demand; one account-API call plus a
// control-DB scan server-side.
export function useBackofficeAllUserDataObjects(
  enabled: boolean,
  limit = 1000,
) {
  const session = useProtectedSession();
  return useQuery({
    queryKey: ["backoffice", "user-dos", "all", limit],
    queryFn: () =>
      api.get<BackofficeAllUserDataObjectsResponse>(
        `/backoffice/user-dos/all?limit=${limit}`,
      ),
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
// live user, so this can only remove genuine orphans.
export function useDeleteUserDataObject() {
  const session = useProtectedSession();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (doId: string) =>
      api.delete<{ deleted: true }>(`/backoffice/user-dos/${doId}`),
    onSuccess: () => {
      if (session.user.admin === true) {
        void qc.invalidateQueries({ queryKey: ["backoffice", "user-dos"] });
      }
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
  });
}
