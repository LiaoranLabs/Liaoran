import { useSession } from "@/lib/auth";
import { getPostAuthDestination, getRequestedPath } from "@/lib/auth-redirect";
import { identifyPostHogUser } from "@/lib/posthog";
import { Skeleton } from "@/components/ui/skeleton";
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
