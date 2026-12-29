import { queryOptions, useQuery } from "@tanstack/react-query";
import {
  ACCESS_TOKEN_REFRESH_MARGIN_MS,
  accessTokenRefreshDelay,
} from "@liaoran/shared/util/access-token-refresh";
import { queryClient } from "@/query-client";
import { requestAccessToken } from "./access-token-request";
import type { ProtectedSession } from "./session-context";

type AccessTokenResponse = {
  token?: unknown;
  expiresAt?: unknown;
};

type AccessTokenClaims = {
  sub?: unknown;
  email?: unknown;
  name?: unknown;
  admin?: unknown;
  exp?: unknown;
};

type AccessSessionResult = {
  session: ProtectedSession | null;
  expiresAt: number | null;
};

type AccessSessionState = AccessSessionResult & {
  isPending: boolean;
  error: unknown;
};

function decodeBase64Url(value: string): string {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(
    normalized.length + ((4 - (normalized.length % 4)) % 4),
    "=",
  );
  return new TextDecoder().decode(
    Uint8Array.from(atob(padded), (character) => character.charCodeAt(0)),
  );
}

function readAccessTokenSession(token: string): ProtectedSession | null {
  const [, payload] = token.split(".");
  if (!payload) return null;
  const claims = JSON.parse(decodeBase64Url(payload)) as AccessTokenClaims;
  if (typeof claims.sub !== "string" || !claims.sub) return null;
  if (typeof claims.exp === "number" && Date.now() / 1000 > claims.exp) {
    return null;
  }
  return {
    user: {
      id: claims.sub,
      email: typeof claims.email === "string" ? claims.email : "",
      name: typeof claims.name === "string" ? claims.name : "",
      image: null,
      admin: claims.admin === true,
    },
  };
}

async function requestAccessSession(
  signal: AbortSignal,
): Promise<AccessSessionResult> {
  const response = await requestAccessToken(signal);
  if (response.status === 401) {
    return { session: null, expiresAt: null };
  }
  if (!response.ok) {
    throw new Error(`Access token request failed: ${response.status}`);
  }

  const body = (await response
    .json()
    .catch(() => null)) as AccessTokenResponse | null;
  const token = typeof body?.token === "string" ? body.token : null;
  const session = token ? readAccessTokenSession(token) : null;
  const expiresAt =
    typeof body?.expiresAt === "number" && Number.isFinite(body.expiresAt)
      ? body.expiresAt
      : null;
  if (!session || !expiresAt) {
    throw new Error("Invalid access token response");
  }
  return { session, expiresAt };
}

export const accessSessionQuery = queryOptions({
  queryKey: ["access-session"],
  queryFn: ({ signal }) => requestAccessSession(signal),
  staleTime: (query) =>
    accessTokenRefreshDelay(
      (query.state.data?.expiresAt ?? 0) * 1000,
      query.state.dataUpdatedAt,
    ),
  retry: false,
  networkMode: "always",
  refetchOnReconnect: true,
  refetchInterval: (query) => {
    if (query.state.status === "error") return ACCESS_TOKEN_REFRESH_MARGIN_MS;
    const expiresAt = query.state.data?.expiresAt;
    return expiresAt
      ? Math.max(1000, accessTokenRefreshDelay(expiresAt * 1000))
      : false;
  },
});

export function getAccessSession(
  forceRefresh = false,
): Promise<AccessSessionResult> {
  return queryClient.fetchQuery({
    ...accessSessionQuery,
    ...(forceRefresh ? { staleTime: 0 } : {}),
  });
}

export function getRequestAccessSession() {
  const state = queryClient.getQueryState(accessSessionQuery.queryKey);
  if (state?.fetchStatus === "fetching") return getAccessSession(true);
  if (!state?.data?.session) return state?.data;
  return getAccessSession();
}

export function invalidateAccessSession(): void {
  void queryClient.invalidateQueries({
    queryKey: accessSessionQuery.queryKey,
    exact: true,
    refetchType: "none",
  });
}

export function clearAccessSession(): void {
  queryClient.removeQueries({
    queryKey: accessSessionQuery.queryKey,
    exact: true,
  });
}

export function useAccessSession(): AccessSessionState {
  const query = useQuery(accessSessionQuery);
  return {
    ...(query.data ?? { session: null, expiresAt: null }),
    isPending: query.isPending,
    error: query.error,
  };
}
