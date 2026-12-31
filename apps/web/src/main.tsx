import "./lib/crypto-polyfill";

import { finishWebAppAuthorization } from "@liaoran/shared/util/app-authorization";
import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, matchPath } from "react-router";

import { AppRoutes } from "./app-routes";
import { TooltipProvider } from "./components/ui/tooltip";
import { AppThemeProvider } from "./components/theme-provider";
import { DOWNLOAD_PATH } from "./lib/app-store-link";
import { getMobileWebAuthCallbackFallbackURL } from "./lib/auth-redirect";
import { getMobileWebRedirectUrl } from "./lib/mobile-redirect";
import { I18nProvider } from "./lib/i18n";
import { initPostHog } from "./lib/posthog";
import { bootOffline } from "./offline/runtime";
import { queryClient } from "./query-client";
import { retireServiceWorkers } from "./service-worker-retirement";
import "@liaoran/shared/styles/globals.css";
import "./components/task-layout.css";

const mobileWebRedirectURL = finishWebAppAuthorization()
  ? null
  : (getMobileWebAuthCallbackFallbackURL({
      origin: window.location.origin,
      pathname: window.location.pathname,
      search: window.location.search,
      viewportWidth: window.innerWidth,
    }) ?? getMobileWebRedirectUrl(window.location.href, window.innerWidth));

if (mobileWebRedirectURL) {
  window.location.replace(mobileWebRedirectURL);
} else {
  void retireServiceWorkers().catch(() => undefined);
  initPostHog();

  window.addEventListener("vite:preloadError", () => {
    if (sessionStorage.getItem("vite-preload-reloaded")) return;
    sessionStorage.setItem("vite-preload-reloaded", "1");
    window.location.reload();
  });

  if (matchPath(DOWNLOAD_PATH, window.location.pathname)) {
    renderApp();
  } else {
    void bootOffline()
      .catch(() => undefined)
      .finally(renderApp);
  }
}

function renderApp() {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <AppThemeProvider>
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <I18nProvider>
              <TooltipProvider>
                <AppRoutes />
              </TooltipProvider>
            </I18nProvider>
          </BrowserRouter>
        </QueryClientProvider>
      </AppThemeProvider>
    </StrictMode>,
  );
}
