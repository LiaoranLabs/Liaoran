import { landingPaths } from "@liaoran/shared/locales/landing";
import { lazy, Suspense, useEffect } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router";
import {
  GuestRoute,
  ProtectedRoute,
  RouteFallback,
  TrackedOutlet,
} from "./router";
import { DOWNLOAD_PATH } from "./lib/app-store-link";
import { useI18n } from "./lib/i18n";
import { getMobileWebRedirectUrl } from "./lib/mobile-redirect";

const ProtectedAppShell = lazy(() =>
  import("./components/layout/protected-app-shell").then((module) => ({
    default: module.ProtectedAppShell,
  })),
);
const LandingPage = lazy(() => import("./pages/landing"));
const LoginPage = lazy(() => import("./pages/login"));
const DownloadPage = lazy(() => import("./pages/download"));
const InboxPage = lazy(() => import("./pages/inbox"));
const TodayPage = lazy(() => import("./pages/today"));
const CalendarPage = lazy(() => import("./pages/calendar"));
const FiltersPage = lazy(() => import("./pages/filters"));
const FilterDetailPage = lazy(() => import("./pages/filter-detail"));
const LabelDetailPage = lazy(() => import("./pages/label-detail"));
const AgentPage = lazy(() => import("./pages/agent"));
const AppsPage = lazy(() => import("./pages/apps"));
const McpPage = lazy(() => import("./pages/mcp"));
const SkillsPage = lazy(() => import("./pages/skills"));
const SandboxPage = lazy(() => import("./pages/sandbox"));
const SandboxDetailPage = lazy(() => import("./pages/sandbox-detail"));
const ProfilePage = lazy(() => import("./pages/profile"));
const SpacesPage = lazy(() => import("./pages/spaces"));
const ProjectsPage = lazy(() => import("./pages/projects"));
const ProjectDetailPage = lazy(() => import("./pages/project-detail"));
const ProjectSettingsPage = lazy(() => import("./pages/project-settings"));
const BillingPage = lazy(() => import("./pages/billing"));
const BillingUsagePage = lazy(() => import("./pages/billing-usage"));
const BackofficePage = lazy(() => import("./pages/backoffice"));
const BackofficeReportsPage = lazy(() => import("./pages/backoffice-reports"));
const BackofficeUserPage = lazy(() => import("./pages/backoffice-user"));
const WorkspacePage = lazy(() => import("./pages/workspace"));

function LandingRedirect() {
  const { locale } = useI18n();
  const { search, hash } = useLocation();
  return (
    <Navigate to={{ pathname: landingPaths[locale], search, hash }} replace />
  );
}

export function AppRoutes() {
  const location = useLocation();
  const redirectUrl = getMobileWebRedirectUrl(
    `${window.location.origin}${location.pathname}${location.search}${location.hash}`,
    window.innerWidth,
  );

  useEffect(() => {
    if (redirectUrl) window.location.replace(redirectUrl);
  }, [redirectUrl]);

  if (redirectUrl) return <RouteFallback />;

  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/" element={<LandingRedirect />} />
        <Route element={<TrackedOutlet />}>
          {Object.values(landingPaths).map((path) => (
            <Route key={path} path={path} element={<LandingPage />} />
          ))}
          <Route path={DOWNLOAD_PATH} element={<DownloadPage />} />
        </Route>
        <Route element={<GuestRoute />}>
          <Route path="/login" element={<LoginPage />} />
        </Route>
        <Route element={<ProtectedRoute />}>
          <Route element={<ProtectedAppShell />}>
            <Route path="/inbox" element={<InboxPage />} />
            <Route path="/today" element={<TodayPage />} />
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/filters" element={<FiltersPage />} />
            <Route path="/filters/:filterKey" element={<FilterDetailPage />} />
            <Route path="/labels/:labelName" element={<LabelDetailPage />} />
            <Route path="/agent/:agentId" element={<AgentPage />} />
            <Route path="/settings/apps" element={<AppsPage />} />
            <Route path="/settings/mcp" element={<McpPage />} />
            <Route path="/settings/skills" element={<SkillsPage />} />
            <Route path="/settings/sandbox" element={<SandboxPage />} />
            <Route
              path="/settings/sandbox/terminal"
              element={<SandboxDetailPage />}
            />
            <Route path="/settings/profile" element={<ProfilePage />} />
            <Route path="/settings/spaces" element={<SpacesPage />} />
            <Route path="/projects" element={<ProjectsPage />} />
            <Route
              path="/projects/:projectId"
              element={<ProjectDetailPage />}
            />
            <Route
              path="/projects/:projectId/settings"
              element={<ProjectSettingsPage />}
            />
            <Route path="/settings/billing" element={<BillingPage />} />
            <Route
              path="/settings/billing/usage"
              element={<BillingUsagePage />}
            />
            <Route path="/backoffice" element={<BackofficePage />} />
            <Route
              path="/backoffice/reports"
              element={<BackofficeReportsPage />}
            />
            <Route
              path="/backoffice/users/:userId"
              element={<BackofficeUserPage />}
            />
            <Route
              path="/settings"
              element={<Navigate to="/settings/profile" replace />}
            />
            <Route path="/workspace" element={<WorkspacePage />} />
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/inbox" replace />} />
      </Routes>
    </Suspense>
  );
}
