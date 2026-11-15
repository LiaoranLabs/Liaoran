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
import { useI18n } from "@/lib/i18n";
import { Navigate, Outlet, useLocation } from "react-router";

export function RouteFallback() {
  return (
    <div className="flex h-screen items-center justify-center">
      <div className="size-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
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
  const { t } = useI18n();
  const { session, isPending, error } = useAccessSession();
  const location = useLocation();
  const [offlineBoundUserId, setOfflineBoundUserId] = useState<string | null>(
    null,
  );
  const [bindError, setBindError] = useState<string | null>(null);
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
      })().catch((error: unknown) => {
        if (!cancelled)
          setBindError(error instanceof Error ? error.message : String(error));
      });
      return () => {
        cancelled = true;
      };
    }
    if (hasSessionError) {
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

  if (isPending) return <RouteFallback />;
  if (!session) {
    const cachedSession = readCachedSession();
    const offlineFallback = hasSessionError && cachedSession !== null;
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
        state={{
          redirectTo: getRequestedPath(
            location.pathname,
            location.search,
            location.hash,
          ),
        }}
      />
    );
  }

  if (bindError)
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 p-6">
        <p role="alert">{bindError}</p>
        <button type="button" onClick={() => window.location.reload()}>
          {t("spaces.retry")}
        </button>
      </div>
    );
  if (offlineBoundUserId !== session.user.id) return <RouteFallback />;

  return (
    <ProtectedSessionProvider session={session}>
      <Outlet />
    </ProtectedSessionProvider>
  );
}

function GuestRoute() {
  const { session, isPending } = useAccessSession();
  const location = useLocation();

  if (isPending) return <RouteFallback />;
  if (session)
    return <Navigate to={getPostAuthDestination(location.state)} replace />;

  return <Outlet />;
}

export { ProtectedRoute, GuestRoute };
