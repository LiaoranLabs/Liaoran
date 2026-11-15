import { useEffect, useState } from "react";
import { subscribeSessionInvalidation } from "./access-token";
import { resolveInitialAccessToken } from "./bootstrap";
import { useAccessTokenRenewal } from "./use-access-token-renewal";

export type AppAuthStatus = "checking" | "signed-in" | "signed-out";

export function useAppAuthStatus(): AppAuthStatus {
  const [status, setStatus] = useState<AppAuthStatus>("checking");

  useAccessTokenRenewal(status === "signed-in");

  useEffect(
    () => subscribeSessionInvalidation(() => setStatus("signed-out")),
    [],
  );

  useEffect(() => {
    let cancelled = false;
    void resolveInitialAccessToken()
      .then((token) => {
        if (!cancelled) setStatus(token ? "signed-in" : "signed-out");
      })
      .catch(() => {
        if (!cancelled) setStatus("signed-out");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return status;
}
