import "./lib/crypto-polyfill";

import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";

import { AppRoutes } from "./app-routes";
import { TooltipProvider } from "./components/ui/tooltip";
import { AppThemeProvider } from "./components/theme-provider";
import { getMobileWebAuthCallbackFallbackURL } from "./lib/auth-redirect";
import { I18nProvider } from "./lib/i18n";
import { initPostHog } from "./lib/posthog";
import { bootOffline } from "./offline/runtime";
import { queryClient } from "./query-client";
import { retireServiceWorkers } from "./service-worker-retirement";
import "@liaoran/shared/styles/globals.css";

const mobileWebAuthCallbackFallbackURL = getMobileWebAuthCallbackFallbackURL({
  origin: window.location.origin,
  pathname: window.location.pathname,
  search: window.location.search,
  userAgent: window.navigator.userAgent,
});

if (mobileWebAuthCallbackFallbackURL) {
  window.location.replace(mobileWebAuthCallbackFallbackURL);
} else {
  void retireServiceWorkers().catch(() => undefined);
  initPostHog();

  window.addEventListener("vite:preloadError", () => {
    if (sessionStorage.getItem("vite-preload-reloaded")) return;
    sessionStorage.setItem("vite-preload-reloaded", "1");
    window.location.reload();
  });

  bootOffline()
    .catch(() => undefined)
    .finally(renderApp);
}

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
