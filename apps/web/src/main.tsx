import "./lib/crypto-polyfill";

import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";

import { AppRoutes } from "./app-routes";
import { TooltipProvider } from "./components/ui/tooltip";
import { AppThemeProvider } from "./components/theme-provider";
import { I18nProvider } from "./lib/i18n";
import { initPostHog } from "./lib/posthog";
import { bootOffline } from "./offline/runtime";
import { registerServiceWorker } from "./pwa";
import { queryClient } from "./query-client";
import "@liaoran/shared/styles/globals.css";

initPostHog();
registerServiceWorker();

function renderApp() {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <AppThemeProvider>
        <QueryClientProvider client={queryClient}>
          <I18nProvider>
            <TooltipProvider>
              <BrowserRouter>
                <AppRoutes />
              </BrowserRouter>
            </TooltipProvider>
          </I18nProvider>
        </QueryClientProvider>
      </AppThemeProvider>
    </StrictMode>,
  );
}

// Hydrate the persisted local-db snapshot + start pending SQL op sync
// before first paint so an offline cold start renders cached data
// instead of an empty shell. Never let sync plumbing block the app.
bootOffline().catch(() => undefined).finally(renderApp);
