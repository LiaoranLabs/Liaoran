import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router";
import { GuestRoute, ProtectedRoute } from "./router";

const ProtectedAppShell = lazy(() =>
  import("./components/layout/protected-app-shell").then((module) => ({
    default: module.ProtectedAppShell,
  })),
);
const LandingPage = lazy(() => import("./pages/landing"));
const LoginPage = lazy(() => import("./pages/login"));
const InboxPage = lazy(() => import("./pages/inbox"));
const TodayPage = lazy(() => import("./pages/today"));
const CalendarPage = lazy(() => import("./pages/calendar"));
const FiltersPage = lazy(() => import("./pages/filters"));
const FilterDetailPage = lazy(() => import("./pages/filter-detail"));
const LabelDetailPage = lazy(() => import("./pages/label-detail"));
const AgentPage = lazy(() => import("./pages/agent"));
const McpPage = lazy(() => import("./pages/mcp"));
const SkillsPage = lazy(() => import("./pages/skills"));
const SandboxesPage = lazy(() => import("./pages/sandboxes"));
const SandboxDetailPage = lazy(() => import("./pages/sandbox-detail"));
const ProfilePage = lazy(() => import("./pages/profile"));
const ProjectsPage = lazy(() => import("./pages/projects"));
const ProjectDetailPage = lazy(() => import("./pages/project-detail"));
const ProjectSettingsPage = lazy(() => import("./pages/project-settings"));
const ProjectSandboxPage = lazy(() => import("./pages/project-sandbox"));
const BillingPage = lazy(() => import("./pages/billing"));
const BillingUsagePage = lazy(() => import("./pages/billing-usage"));
const BackofficePage = lazy(() => import("./pages/backoffice"));
const BackofficeUserPage = lazy(() => import("./pages/backoffice-user"));
const WorkspacePage = lazy(() => import("./pages/workspace"));

export function RouteFallback() {
  return (
    <div className="flex h-screen items-center justify-center">
      <div className="size-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
    </div>
  );
}

export function AppRoutes() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/" element={<LandingPage />} />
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
            <Route path="/settings/mcp" element={<McpPage />} />
            <Route path="/settings/skills" element={<SkillsPage />} />
            <Route path="/settings/sandboxes" element={<SandboxesPage />} />
            <Route
              path="/settings/sandboxes/:sandboxKey"
              element={<SandboxDetailPage />}
            />
            <Route path="/settings/profile" element={<ProfilePage />} />
            <Route path="/projects" element={<ProjectsPage />} />
            <Route
              path="/projects/:projectId"
              element={<ProjectDetailPage />}
            />
            <Route
              path="/projects/:projectId/settings"
              element={<ProjectSettingsPage />}
            />
            <Route
              path="/projects/:projectId/sandbox"
              element={<ProjectSandboxPage />}
            />
            <Route path="/settings/billing" element={<BillingPage />} />
            <Route
              path="/settings/billing/usage"
              element={<BillingUsagePage />}
            />
            <Route path="/backoffice" element={<BackofficePage />} />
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
