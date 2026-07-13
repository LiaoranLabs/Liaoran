import { useAccessSession } from "@/lib/access-session";
import { getPostAuthDestination, getRequestedPath } from "@/lib/auth-redirect";
import { identifyPostHogUser } from "@/lib/posthog";
import {
  readCachedSession,
  writeCachedSession,
  type CachedSession,
} from "@/lib/session-cache";
import {
  ProtectedSessionProvider,
  type ProtectedSession,
} from "@/lib/session-context";
import { bindOfflineSession, clearOfflineState } from "@/offline/runtime";
import { useEffect, useState } from "react";
import { Navigate, Outlet, useLocation } from "react-router";

function LoadingScreen() {
  return (
    <div className="flex h-screen items-center justify-center">
      <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
    </div>
  );
}

function sessionFromCache(session: CachedSession): ProtectedSession {
  return {
    user: {
      id: session.userId,
      name: session.name,
      email: session.email,
      image: null,
      admin: session.admin,
    },
  };
}

function ProtectedRoute() {
  const { session, isPending, error } = useAccessSession();
  const location = useLocation();
  const [offlineBoundUserId, setOfflineBoundUserId] = useState<string | null>(null);
  const sessionUserId = session?.user?.id ?? null;
  const sessionUserName = session?.user?.name ?? null;
  const sessionUserEmail = session?.user?.email ?? null;
  const sessionUserAdmin = session?.user?.admin === true;
  const hasSessionError = Boolean(error);

  useEffect(() => {
    if (isPending) return;
    if (sessionUserId) {
      let cancelled = false;
      void (async () => {
        // /api/auth/access-token is the app auth bootstrap. Do not also call
        // Better Auth's separate session endpoint here.
        writeCachedSession({
          userId: sessionUserId,
          name: sessionUserName,
          email: sessionUserEmail,
          admin: sessionUserAdmin,
        });
        void identifyPostHogUser(sessionUserId, {
          name: sessionUserName,
        });
        await bindOfflineSession(sessionUserId);
        if (!cancelled) {
          setOfflineBoundUserId(sessionUserId);
        }
      })();
      return () => {
        cancelled = true;
      };
    }
    if (hasSessionError || !navigator.onLine) {
      return;
    }
    void clearOfflineState().catch(() => undefined);
    setOfflineBoundUserId(null);
  }, [
    hasSessionError,
    isPending,
    sessionUserEmail,
    sessionUserId,
    sessionUserName,
    sessionUserAdmin,
  ]);

  if (isPending) return <LoadingScreen />;
  if (!session) {
    // No session AND the check failed at the network level: we're
    // offline with a previously authenticated user. Boot into the
    // cached app — the auth cookie still authenticates real requests
    // once connectivity returns, and an actually-expired cookie just
    // means pending entity changes hold until the user signs back in.
    const cachedSession = readCachedSession();
    const offlineFallback =
      (hasSessionError || !navigator.onLine) && cachedSession !== null;
    if (offlineFallback) {
      return (
        <ProtectedSessionProvider session={sessionFromCache(cachedSession)}>
          <Outlet />
        </ProtectedSessionProvider>
      );
    }
    return (
      <Navigate
        to="/login"
        replace
        state={{ redirectTo: getRequestedPath(location.pathname, location.search, location.hash) }}
      />
    );
  }

  if (offlineBoundUserId !== session.user.id) return <LoadingScreen />;

  return (
    <ProtectedSessionProvider session={session}>
      <Outlet />
    </ProtectedSessionProvider>
  );
}

function GuestRoute() {
  const { session, isPending } = useAccessSession();
  const location = useLocation();

  if (isPending) return <LoadingScreen />;
  if (session) return <Navigate to={getPostAuthDestination(location.state)} replace />;

  return <Outlet />;
}

export { ProtectedRoute, GuestRoute };
