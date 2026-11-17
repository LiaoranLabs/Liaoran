import {
  APEX_WEB_ORIGIN,
  isMobileViewport,
  MOBILE_WEB_ORIGIN,
} from "./mobile-redirect";

const APEX_HOST = new URL(APEX_WEB_ORIGIN).hostname;

type LandingCtaInput = {
  isSignedIn: boolean;
  hostname?: string;
  viewportWidth?: number;
};

function currentHostname(): string {
  return typeof window === "undefined" ? "" : window.location.hostname;
}

function currentViewportWidth(): number {
  return typeof window === "undefined" ? 0 : window.innerWidth;
}

export function isMobileApexVisitor({
  hostname = currentHostname(),
  viewportWidth = currentViewportWidth(),
}: Omit<LandingCtaInput, "isSignedIn"> = {}): boolean {
  return hostname === APEX_HOST && isMobileViewport(viewportWidth);
}

export function getLandingCtaHref({
  isSignedIn,
  hostname,
  viewportWidth,
}: LandingCtaInput): string {
  if (!isSignedIn) return "/login";
  if (isMobileApexVisitor({ hostname, viewportWidth })) {
    return `${MOBILE_WEB_ORIGIN}/`;
  }
  return "/today";
}

export function isExternalHref(href: string): boolean {
  return /^https?:\/\//.test(href);
}
