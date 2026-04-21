import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { AppShell } from "./components/layout/app-shell";
import BoardPage from "./pages/board";
import LoginPage from "./pages/login";
import ProjectPage from "./pages/project";
import ProjectSettingsPage from "./pages/project-settings";
import ProjectsPage from "./pages/projects";
import AgentsPage from "./pages/agents";
import AgentPage from "./pages/agent";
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
                <Route path="/projects" element={<ProjectsPage />} />
                <Route path="/projects/:projectId" element={<ProjectPage />} />
                <Route path="/projects/:projectId/settings" element={<ProjectSettingsPage />} />
                <Route path="/projects/:projectId/boards/:boardId" element={<BoardPage />} />
                <Route path="/projects/:projectId/agents/:agentId" element={<AgentPage />} />

                <Route path="/settings" element={<SettingsPage />} />
                <Route path="/agents" element={<AgentsPage />} />
              </Route>
            </Route>
            <Route path="*" element={<Navigate to="/projects" replace />} />
          </Routes>
        </BrowserRouter>
      </I18nProvider>
    </QueryClientProvider>
  </StrictMode>
);
