import { persistUserLanguagePreference as persistViaApi } from "@liaoran/shared/http";
import { api } from "../api/client";
import type { Locale } from "../locales";

/** The api client supplies the Bearer token, Origin CSRF workaround,
 * locale header, request gate, and 401 refresh. */
export function persistUserLanguagePreference(locale: Locale): Promise<void> {
  return persistViaApi(api, locale);
}
