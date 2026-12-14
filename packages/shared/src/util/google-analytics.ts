import { createPageTracker } from "./analytics-page.ts";

function referrerOrigin() {
  if (!document.referrer) return "";
  try {
    const url = new URL(document.referrer);
    return /^https?:$/.test(url.protocol) ? `${url.origin}/` : "";
  } catch {
    return "";
  }
}

export function createGoogleAnalytics(measurementId?: string) {
  const id = measurementId?.trim();
  if (!id || !/^G-[A-Z0-9]+$/.test(id) || typeof window === "undefined") {
    return () => {};
  }

  const { hostname, origin } = window.location;
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]" ||
    hostname === "host.docker.internal"
  ) {
    return () => {};
  }

  const browser = window as Window & {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  };
  let previousLocation: string | undefined;
  let disabled = false;
  return createPageTracker(({ path, name }) => {
    if (disabled) return;
    try {
      const page = {
        page_location: origin + path,
        page_title: name,
        page_referrer: previousLocation ?? referrerOrigin(),
      };
      const dataLayer = (browser.dataLayer ??= []);
      const gtag = (browser.gtag ??= function () {
        dataLayer.push(arguments);
      });
      if (!previousLocation) {
        gtag("consent", "default", {
          ad_storage: "denied",
          ad_user_data: "denied",
          ad_personalization: "denied",
        });
        gtag("js", new Date());
        const script = document.createElement("script");
        script.async = true;
        script.crossOrigin = "anonymous";
        script.referrerPolicy = "no-referrer";
        script.src = `https://www.googletagmanager.com/gtag/js?id=${id}`;
        script.onerror = () => {
          disabled = true;
        };
        document.head.appendChild(script);
      }
      gtag("set", page);
      if (!previousLocation) {
        gtag("config", id, {
          send_page_view: false,
          allow_google_signals: false,
          allow_ad_personalization_signals: false,
        });
      }
      gtag("event", "page_view", { ...page, send_to: id });
      previousLocation = page.page_location;
    } catch {
      disabled = true;
    }
  });
}
