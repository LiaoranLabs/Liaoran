import { LIAORAN_APP_LINKS } from "@liaoran/shared";

export const DOWNLOAD_PATH = "/download";
const STORE_PARAM = "store";
const GOOGLE_PLAY = "google-play";

export const inWeChat = /MicroMessenger/i.test(navigator.userAgent);

export const appStoreHref = DOWNLOAD_PATH;
export const googlePlayHref = `${DOWNLOAD_PATH}?${STORE_PARAM}=${GOOGLE_PLAY}`;

export function downloadStore(search: string) {
  const googlePlay =
    new URLSearchParams(search).get(STORE_PARAM) === GOOGLE_PLAY ||
    /Android/i.test(navigator.userAgent);
  return googlePlay
    ? ({ store: "googlePlay", href: LIAORAN_APP_LINKS.googlePlay } as const)
    : ({ store: "appStore", href: LIAORAN_APP_LINKS.appStore } as const);
}
