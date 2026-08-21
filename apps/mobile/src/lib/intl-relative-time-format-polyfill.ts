import type { Locale } from "../locales";

// Hermes lacks these Intl APIs. Load their standards-compliant implementations
// in dependency order before the app imports any relative-time formatter.
import "@formatjs/intl-locale/polyfill-force.js";
import "@formatjs/intl-pluralrules/polyfill-force.js";
import "@formatjs/intl-pluralrules/locale-data/en.js";
import "@formatjs/intl-pluralrules/locale-data/zh.js";
import "@formatjs/intl-relativetimeformat/polyfill-force.js";
import "@formatjs/intl-relativetimeformat/locale-data/en.js";
import "@formatjs/intl-relativetimeformat/locale-data/zh.js";

// This compile-time contract deliberately breaks when a new product locale is
// added without registering its CLDR data above.
export const LOADED_RELATIVE_TIME_LOCALES = {
  en: true,
  "zh-CN": true,
} satisfies Record<Locale, true>;
