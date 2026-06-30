import { useEffect, useState } from "react";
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

let cachedAccessSession: AccessSessionResult | null = null;
let accessSessionPromise: Promise<AccessSessionResult> | null = null;

function decodeBase64Url(value: string): string {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(
    normalized.length + ((4 - (normalized.length % 4)) % 4),
    "=",
  );
  return atob(padded);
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

function canReuseCachedAccessSession(): boolean {
  if (!cachedAccessSession?.session || !cachedAccessSession.expiresAt) {
    return false;
  }
  return Date.now() / 1000 < cachedAccessSession.expiresAt - 30;
}

async function requestAccessSession(): Promise<AccessSessionResult> {
  const response = await fetch("/api/auth/access-token", {
    method: "POST",
    credentials: "include",
  });
  if (response.status === 401) {
    return { session: null, expiresAt: null };
  }
  if (!response.ok) {
    throw new Error(`Access token request failed: ${response.status}`);
  }

  const body = (await response.json().catch(() => null)) as
    | AccessTokenResponse
    | null;
  const token = typeof body?.token === "string" ? body.token : null;
  const session = token ? readAccessTokenSession(token) : null;
  const expiresAt =
    typeof body?.expiresAt === "number" && Number.isFinite(body.expiresAt)
      ? body.expiresAt
      : null;
  return { session, expiresAt };
}

export function getAccessSession(): Promise<AccessSessionResult> {
  if (canReuseCachedAccessSession()) {
    return Promise.resolve(cachedAccessSession!);
  }
  accessSessionPromise ??= requestAccessSession()
    .then((result) => {
      cachedAccessSession = result;
      return result;
    })
    .finally(() => {
      accessSessionPromise = null;
    });
  return accessSessionPromise;
}

export function clearAccessSession(): void {
  cachedAccessSession = null;
  accessSessionPromise = null;
}

export function useAccessSession(): AccessSessionState {
  const [state, setState] = useState<AccessSessionState>(() => ({
    ...(cachedAccessSession ?? { session: null, expiresAt: null }),
    isPending: !canReuseCachedAccessSession(),
    error: null,
  }));

  useEffect(() => {
    let cancelled = false;
    if (canReuseCachedAccessSession()) {
      setState({
        ...cachedAccessSession!,
        isPending: false,
        error: null,
      });
      return;
    }
    setState((current) => ({ ...current, isPending: true, error: null }));
    void getAccessSession()
      .then((result) => {
        if (cancelled) return;
        setState({ ...result, isPending: false, error: null });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setState({ session: null, expiresAt: null, isPending: false, error });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}
