import { APP_CALLBACK_PARAM, APP_CALLBACK_PATH } from "../agent/composio.ts";

const channelName = "liaoran.app-authorization";

export function finishWebAppAuthorization() {
  const { pathname, search } = window.location;
  if (
    pathname !== APP_CALLBACK_PATH ||
    new URLSearchParams(search).get(APP_CALLBACK_PARAM) !== "1"
  )
    return false;
  window.history.replaceState(null, "", pathname);
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel(channelName);
    channel.postMessage("refresh");
    channel.close();
  }
  window.close();
  return true;
}

export function onAppAuthorization(refresh: () => void) {
  if (
    typeof document === "undefined" ||
    typeof BroadcastChannel === "undefined"
  )
    return;
  const channel = new BroadcastChannel(channelName);
  channel.onmessage = ({ data }) => {
    if (data === "refresh") refresh();
  };
  return () => channel.close();
}
