import { useSession } from "@/lib/auth";
import { posthog } from "@/lib/posthog";
import { Skeleton } from "@/components/ui/skeleton";
import { useEffect } from "react";
import { Navigate, Outlet } from "react-router";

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

  useEffect(() => {
    if (session?.user) {
      posthog.identify(session.user.id, {
        name: session.user.name,
        email: session.user.email,
      });
    }
  }, [session?.user?.id]);

  if (isPending) return <LoadingScreen />;
  if (!session) return <Navigate to="/login" replace />;

  return <Outlet />;
}

function GuestRoute() {
  const { data: session, isPending } = useSession();

  if (isPending) return <LoadingScreen />;
  if (session) return <Navigate to="/projects" replace />;

  return <Outlet />;
}

export { ProtectedRoute, GuestRoute };
