import type { HttpClient } from "./types.ts";

let queue: Promise<unknown> = Promise.resolve();
let lastSentLocale: string | null = null;

/**
 * Mirror the app's locale selection to the account preference — the ONE
 * client-side writer shared by web and mobile, called with each app's
 * wrapped API client so auth headers and 401 refresh come along.
 *
 * Writes are serialized so rapid toggles land in selection order, and a
 * repeat send of the already-sent value is skipped (provider mount
 * effects re-fire on every page load / cold start).
 */
export function persistUserLanguagePreference(
  api: Pick<HttpClient, "put">,
  locale: string,
): Promise<void> {
  if (locale === lastSentLocale) return Promise.resolve();
  lastSentLocale = locale;
  const send = () =>
    api.put<{ locale: string }>("/users/me/preferences/language", { locale });
  const write = queue.then(send, send).then(
    () => undefined,
    (error) => {
      // Let the next call retry a value whose write failed.
      if (lastSentLocale === locale) lastSentLocale = null;
      throw error;
    },
  );
  queue = write.catch(() => undefined);
  return write;
}
