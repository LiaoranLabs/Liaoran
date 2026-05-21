import "./lib/crypto-polyfill";

import { QueryClientProvider } from "@tanstack/react-query";
import { CollectionProvider } from "@liaoran/shared";
import { setAgentResolvers } from "@liaoran/shared/agent/tool-format";
import { ThemeProvider } from "next-themes";
import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";

import {
  getAgentName,
  getProjectName,
  getTaskTitle,
} from "./components/agent/tools/resolve-names";
import { commentsCollection, loadCommentsForTask } from "./collections/comments";
import { labelsCollection } from "./collections/labels";
import { projectsCollection } from "./collections/projects";
import { sectionsCollection } from "./collections/sections";
import { tasksCollection } from "./collections/tasks";
import { queryClient } from "./query-client";
import { GuestRoute, ProtectedRoute } from "./router";
import { initPostHog } from "./lib/posthog";
import { I18nProvider } from "./lib/i18n";
import { TooltipProvider } from "./components/ui/tooltip";
import "./styles/globals.css";

initPostHog();
setAgentResolvers({ getTaskTitle, getProjectName, getAgentName });

const AppShell = lazy(() =>
  import("./components/layout/app-shell").then((module) => ({ default: module.AppShell }))
);
const LoginPage = lazy(() => import("./pages/login"));
const InboxPage = lazy(() => import("./pages/inbox"));
const OnboardingPage = lazy(() => import("./pages/onboarding"));
const TodayPage = lazy(() => import("./pages/today"));
const CalendarPage = lazy(() => import("./pages/calendar"));
const FiltersPage = lazy(() => import("./pages/filters"));
const FilterDetailPage = lazy(() => import("./pages/filter-detail"));
const LabelDetailPage = lazy(() => import("./pages/label-detail"));
const AgentPage = lazy(() => import("./pages/agent"));
const ProjectsPage = lazy(() => import("./pages/projects"));
const ProjectDetailPage = lazy(() => import("./pages/project-detail"));
const ProjectSettingsPage = lazy(() => import("./pages/project-settings"));
const SettingsPage = lazy(() => import("./pages/settings"));
const WorkspacePage = lazy(() => import("./pages/workspace"));

function RouteFallback() {
  return (
    <div className="flex h-screen items-center justify-center">
      <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider
      attribute="class"
      defaultTheme="dark"
      enableSystem
      disableTransitionOnChange
    >
    <QueryClientProvider client={queryClient}>
      <CollectionProvider
        value={{
          tasks: tasksCollection,
          projects: projectsCollection,
          sections: sectionsCollection,
          labels: labelsCollection,
          comments: commentsCollection,
          loaders: { loadCommentsForTask },
        }}
      >
        <I18nProvider>
          <TooltipProvider>
            <BrowserRouter>
              <Suspense fallback={<RouteFallback />}>
                <Routes>
                  <Route element={<GuestRoute />}>
                    <Route path="/login" element={<LoginPage />} />
                  </Route>
                  <Route element={<ProtectedRoute />}>
                    <Route element={<AppShell />}>
                      <Route path="/onboarding" element={<OnboardingPage />} />
                      <Route path="/inbox" element={<InboxPage />} />
                      <Route path="/today" element={<TodayPage />} />
                      <Route path="/calendar" element={<CalendarPage />} />
                      <Route path="/filters" element={<FiltersPage />} />
                      <Route path="/filters/:filterKey" element={<FilterDetailPage />} />
                      <Route path="/labels/:labelName" element={<LabelDetailPage />} />
                      <Route path="/agent/:agentId" element={<AgentPage />} />
                      <Route path="/projects" element={<ProjectsPage />} />
                      <Route path="/projects/:projectId" element={<ProjectDetailPage />} />
                      <Route path="/projects/:projectId/settings" element={<ProjectSettingsPage />} />
                      <Route path="/settings" element={<SettingsPage />} />
                      <Route path="/workspace" element={<WorkspacePage />} />
                    </Route>
                  </Route>
                  <Route path="*" element={<Navigate to="/inbox" replace />} />
                </Routes>
              </Suspense>
            </BrowserRouter>
          </TooltipProvider>
        </I18nProvider>
      </CollectionProvider>
    </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>
);
