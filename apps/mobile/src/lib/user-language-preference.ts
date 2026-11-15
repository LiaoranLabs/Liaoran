import { persistUserLanguagePreference as persistViaApi } from "@liaoran/shared/http";
import { personalApi as api } from "../api/client";
import type { Locale } from "../locales";

export function persistUserLanguagePreference(locale: Locale): Promise<void> {
  return persistViaApi(api, locale);
}
