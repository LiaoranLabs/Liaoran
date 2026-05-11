import { useSession } from "@/lib/auth";
import { getPostAuthDestination, getRequestedPath } from "@/lib/auth-redirect";
import { identifyPostHogUser } from "@/lib/posthog";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrentUser } from "@/hooks/use-users";
import { useEffect } from "react";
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
  const { data: session, isPending } = useSession();
  const location = useLocation();
  const {
    data: me,
    isPending: meLoading,
    isError: meError,
  } = useCurrentUser();

  useEffect(() => {
    if (session?.user) {
      void identifyPostHogUser(session.user.id, {
        name: session.user.name,
      });
    }
  }, [session?.user?.id]);

  if (isPending) return <LoadingScreen />;
  if (!session) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ redirectTo: getRequestedPath(location.pathname, location.search, location.hash) }}
      />
    );
  }

  // Onboarding gate. First-time users land at /onboarding regardless
  // of where they were heading — the post-login default already
  // points there for fresh logins, but deep-links (e.g. /inbox →
  // /login → back to /inbox) skip it. The gate covers that case.
  //
  // Loading: wait for `/users/me` so we don't flash the destination
  // before bouncing. Error: fall through; a broken /me endpoint
  // shouldn't lock the user out of the whole app.
  if (meLoading && !meError) return <LoadingScreen />;
  if (
    me &&
    !me.onboardingCompletedAt &&
    location.pathname !== "/onboarding"
  ) {
    return <Navigate to="/onboarding" replace />;
  }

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
