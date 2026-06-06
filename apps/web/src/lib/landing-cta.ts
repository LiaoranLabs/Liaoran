const APEX_HOST = "liaoran.com";
const MOBILE_WEB_ORIGIN = "https://m.liaoran.com";
const MOBILE_USER_AGENT =
  /Android.*Mobile|BlackBerry|iPhone|iPod|IEMobile|Mobile|Opera Mini|Windows Phone/i;

type LandingCtaInput = {
  isSignedIn: boolean;
  hostname?: string;
  userAgent?: string;
};

function currentHostname(): string {
  return typeof window === "undefined" ? "" : window.location.hostname;
}

function currentUserAgent(): string {
  return typeof navigator === "undefined" ? "" : navigator.userAgent;
}

export function isMobileApexVisitor({
  hostname = currentHostname(),
  userAgent = currentUserAgent(),
}: Omit<LandingCtaInput, "isSignedIn"> = {}): boolean {
  return hostname === APEX_HOST && MOBILE_USER_AGENT.test(userAgent);
}

export function getLandingCtaHref({
  isSignedIn,
  hostname,
  userAgent,
}: LandingCtaInput): string {
  if (!isSignedIn) return "/login";
  if (isMobileApexVisitor({ hostname, userAgent })) {
    return `${MOBILE_WEB_ORIGIN}/`;
  }
  return "/today";
}

export function isExternalHref(href: string): boolean {
  return /^https?:\/\//i.test(href);
}
