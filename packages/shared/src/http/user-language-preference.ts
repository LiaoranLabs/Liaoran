import type { HttpClient } from "./types.ts";

let queue: Promise<unknown> = Promise.resolve();
let lastSentLocale: string | null = null;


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

      if (lastSentLocale === locale) lastSentLocale = null;
      throw error;
    },
  );
  queue = write.catch(() => undefined);
  return write;
}
