import { persistUserLanguagePreference as persistViaApi } from "@liaoran/shared/http";
import { personalApi } from "@/api/client";
import type { Locale } from "@/locales";

export function persistUserLanguagePreference(locale: Locale): Promise<void> {
  return persistViaApi(personalApi, locale);
}
