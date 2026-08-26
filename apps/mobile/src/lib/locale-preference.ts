import {
  defaultLocale,
  getPreferredLocale,
  isLocale,
  type Locale,
} from "../locales";
import * as SecureStore from "./secure-storage";

const LOCALE_STORAGE_KEY = "liaoran-mobile-locale";
let localeSnapshot: Locale | null = null;
let localeStorageWriteQueue: Promise<void> = Promise.resolve();

export function getDeviceLocale(): Locale {
  try {
    return getPreferredLocale(Intl.DateTimeFormat().resolvedOptions().locale);
  } catch {
    return defaultLocale;
  }
}

/** Authoritative locale read outside React. The synchronous snapshot makes a
 * just-selected locale visible immediately; awaiting the queue prevents a
 * direct storage read from racing an older pending write. */
export async function getStoredLocalePreference(): Promise<Locale> {
  if (localeSnapshot) return localeSnapshot;
  await localeStorageWriteQueue;
  if (localeSnapshot) return localeSnapshot;
  const stored = await SecureStore.getItemAsync(LOCALE_STORAGE_KEY).catch(
    () => null,
  );
  // An explicit selection may have landed while the async read was in
  // flight. Its synchronous snapshot is newer and must not be overwritten.
  if (localeSnapshot) return localeSnapshot;
  localeSnapshot = stored && isLocale(stored) ? stored : getDeviceLocale();
  return localeSnapshot;
}

export function setStoredLocalePreference(locale: Locale): Promise<void> {
  localeSnapshot = locale;
  const write = localeStorageWriteQueue.then(
    () => SecureStore.setItemAsync(LOCALE_STORAGE_KEY, locale),
    () => SecureStore.setItemAsync(LOCALE_STORAGE_KEY, locale),
  );
  localeStorageWriteQueue = write.catch(() => undefined);
  return write;
}
