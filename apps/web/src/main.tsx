import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { AppShell } from "./components/layout/app-shell";
import LoginPage from "./pages/login";
import InboxPage from "./pages/inbox";
import OnboardingPage from "./pages/onboarding";
import TodayPage from "./pages/today";
import FiltersPage from "./pages/filters";
import FilterDetailPage from "./pages/filter-detail";
import LabelDetailPage from "./pages/label-detail";
import AgentPage from "./pages/agent";
import ProjectsPage from "./pages/projects";
import ProjectDetailPage from "./pages/project-detail";
import ProjectSettingsPage from "./pages/project-settings";
import SettingsPage from "./pages/settings";

import { GuestRoute, ProtectedRoute } from "./router";
import { initPostHog } from "./lib/posthog";
import { I18nProvider } from "./lib/i18n";
import "./styles/globals.css";

initPostHog();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60,
      retry: 1,
    },
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <BrowserRouter>
          <Routes>
            <Route element={<GuestRoute />}>
              <Route path="/login" element={<LoginPage />} />
            </Route>
            <Route element={<ProtectedRoute />}>
              <Route element={<AppShell />}>
                <Route path="/onboarding" element={<OnboardingPage />} />
                <Route path="/inbox" element={<InboxPage />} />
                <Route path="/today" element={<TodayPage />} />
                <Route path="/filters" element={<FiltersPage />} />
                <Route path="/filters/:filterKey" element={<FilterDetailPage />} />
                <Route path="/labels/:labelName" element={<LabelDetailPage />} />
                <Route path="/agents/:agentId" element={<AgentPage />} />
                <Route path="/projects" element={<ProjectsPage />} />
                <Route path="/projects/:projectId" element={<ProjectDetailPage />} />
                <Route path="/projects/:projectId/settings" element={<ProjectSettingsPage />} />
                <Route path="/settings" element={<SettingsPage />} />
              </Route>
            </Route>
            <Route path="*" element={<Navigate to="/inbox" replace />} />
          </Routes>
        </BrowserRouter>
      </I18nProvider>
    </QueryClientProvider>
  </StrictMode>
);
