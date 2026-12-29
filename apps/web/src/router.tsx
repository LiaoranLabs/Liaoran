import { createGoogleAnalytics } from "@liaoran/shared/util/google-analytics";
import { useQuery } from "@tanstack/react-query";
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
import { clearOfflineState } from "@/offline/runtime";
import { offlineSessionQuery } from "@/offline/session";
import { useUiStore } from "@/stores/ui";
import { useEffect } from "react";
import { useI18n } from "@/lib/i18n";
import { Navigate, Outlet, useLocation } from "react-router";

const trackPage = createGoogleAnalytics(
  import.meta.env.PROD ? import.meta.env.VITE_GA_MEASUREMENT_ID : undefined,
);

export function TrackedOutlet({ tasks = false }: { tasks?: boolean }) {
  const { pathname } = useLocation();
  const taskId = useUiStore((state) => (tasks ? state.taskDetailId : null));
  useEffect(() => {
    if (/^\/settings\/*$/i.test(pathname)) return;
    trackPage(taskId ? `/tasks/${taskId}` : pathname);
  }, [pathname, taskId]);
  return <Outlet />;
}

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
  const sessionUserId = session?.user?.id ?? null;
  const binding = useQuery(offlineSessionQuery(sessionUserId));
  const sessionUserName = session?.user?.name ?? null;
  const sessionUserEmail = session?.user?.email ?? null;
  const sessionUserAdmin = session?.user?.admin === true;
  const hasSessionError = Boolean(error);

  useEffect(() => {
    if (isPending || hasSessionError) return;
    if (!sessionUserId) {
      void clearOfflineState().catch(() => undefined);
      return;
    }
    writeCachedSession({
      userId: sessionUserId,
      name: sessionUserName,
      email: sessionUserEmail,
      admin: sessionUserAdmin,
    });
    void identifyPostHogUser(sessionUserId, { name: sessionUserName });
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
          <TrackedOutlet tasks />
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

  if (binding.isError)
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 p-6">
        <p role="alert">{binding.error.message}</p>
        <button type="button" onClick={() => void binding.refetch()}>
          {t("spaces.retry")}
        </button>
      </div>
    );
  if (binding.data !== session.user.id) return <RouteFallback />;

  return (
    <ProtectedSessionProvider session={session}>
      <TrackedOutlet tasks />
    </ProtectedSessionProvider>
  );
}

function GuestRoute() {
  const { session, isPending } = useAccessSession();
  const location = useLocation();

  if (isPending) return <RouteFallback />;
  if (session)
    return <Navigate to={getPostAuthDestination(location.state)} replace />;

  return <TrackedOutlet />;
}

export { ProtectedRoute, GuestRoute };
