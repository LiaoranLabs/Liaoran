import { LIAORAN_APP_LINKS } from "@liaoran/shared";

export const DOWNLOAD_PATH = "/download";

export const inWeChat = /MicroMessenger/i.test(navigator.userAgent);

export const appStoreHref = inWeChat
  ? DOWNLOAD_PATH
  : LIAORAN_APP_LINKS.appStore;
