import { useSession } from "@/lib/auth";
import { getPostAuthDestination, getRequestedPath } from "@/lib/auth-redirect";
import { identifyPostHogUser } from "@/lib/posthog";
import { readCachedSession, writeCachedSession } from "@/lib/session-cache";
import { bindOfflineSession } from "@/offline/runtime";
import { Skeleton } from "@/components/ui/skeleton";
import { useEffect, useState } from "react";
import { Navigate, Outlet, useLocation } from "react-router";

function LoadingScreen() {
  return (
    <div className="flex h-screen items-center justify-center">
      <div className="flex flex-col items-center gap-4">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        <Skeleton className="h-4 w-24" />
      </div>
    </div>
  );
}

function ProtectedRoute() {
  const { data: session, isPending, error } = useSession();
  const location = useLocation();
  const [offlineBoundUserId, setOfflineBoundUserId] = useState<string | null>(null);

  useEffect(() => {
    if (session?.user) {
      let cancelled = false;
      // Cache the identity so an offline cold start can (a) scope the
      // persisted snapshot per user and (b) boot without the session
      // endpoint. Cleared on sign-out via clearOfflineState().
      writeCachedSession({
        userId: session.user.id,
        name: session.user.name,
        email: session.user.email,
      });
      void identifyPostHogUser(session.user.id, {
        name: session.user.name,
      });
      void bindOfflineSession(session.user.id).finally(() => {
        if (!cancelled) setOfflineBoundUserId(session.user.id);
      });
      return () => {
        cancelled = true;
      };
    }
    setOfflineBoundUserId(null);
  }, [session?.user?.id]);

  if (isPending) return <LoadingScreen />;
  if (!session) {
    // No session AND the check failed at the network level: we're
    // offline with a previously authenticated user. Boot into the
    // cached app — the auth cookie still authenticates real requests
    // once connectivity returns, and an actually-expired cookie just
    // means the outbox holds (401) until the user signs back in.
    const offlineFallback =
      (Boolean(error) || !navigator.onLine) && readCachedSession() !== null;
    if (offlineFallback) return <Outlet />;
    return (
      <Navigate
        to="/login"
        replace
        state={{ redirectTo: getRequestedPath(location.pathname, location.search, location.hash) }}
      />
    );
  }

  if (offlineBoundUserId !== session.user.id) return <LoadingScreen />;

  return <Outlet />;
}

function GuestRoute() {
  const { data: session, isPending } = useSession();
  const location = useLocation();

  if (isPending) return <LoadingScreen />;
  if (session) return <Navigate to={getPostAuthDestination(location.state)} replace />;

  return <Outlet />;
}

export { ProtectedRoute, GuestRoute };
