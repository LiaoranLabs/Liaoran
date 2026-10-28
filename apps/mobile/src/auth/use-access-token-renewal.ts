import { queryOptions, useQuery } from "@tanstack/react-query";
import {
  ACCESS_TOKEN_REFRESH_MARGIN_MS,
  accessTokenRefreshDelay,
} from "@liaoran/shared/util/access-token-refresh";
import { runApiRequestWithSignal } from "../api/request-gate";
import { refreshAccessToken } from "./access-token";
import { accessTokenExpiresAt, isAccessTokenFresh } from "./jwt";
import { tokens } from "./tokens";

export const accessTokenRenewalQuery = queryOptions({
  queryKey: ["access-token-renewal"],
  queryFn: async ({ signal }) => {
    const token = await tokens.getAccessToken();
    if (!token || isAccessTokenFresh(token)) return token;
    const refreshed = await runApiRequestWithSignal(
      (requestSignal) => refreshAccessToken(requestSignal),
      signal,
    );
    return refreshed ? tokens.getAccessToken() : null;
  },
  staleTime: (query) =>
    accessTokenRefreshDelay(
      accessTokenExpiresAt(query.state.data ?? null),
      query.state.dataUpdatedAt,
    ),
  retry: false,
  networkMode: "always",
  refetchOnReconnect: true,
  refetchInterval: (query) => {
    if (query.state.status === "error") return ACCESS_TOKEN_REFRESH_MARGIN_MS;
    return query.state.data
      ? Math.max(
          1000,
          accessTokenRefreshDelay(accessTokenExpiresAt(query.state.data)),
        )
      : false;
  },
});

export function useAccessTokenRenewal(enabled: boolean): void {
  useQuery({ ...accessTokenRenewalQuery, enabled });
}
