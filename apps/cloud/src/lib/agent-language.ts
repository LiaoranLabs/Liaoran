import { LOCALE_HEADER, type Locale } from "@liaoran/shared/locales";

export const RESPONSE_LANGUAGE_HEADER = LOCALE_HEADER;
const RESPONSE_LANGUAGE_MARKER =
  /<!--\s*liaoran:response-language=([A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*)\s*-->/i;

/** Writer side of RESPONSE_LANGUAGE_MARKER — the one place the marker
 * grammar is emitted, so seeder and parser can't drift. */
export function responseLanguageMarker(locale: string): string {
  return `<!-- liaoran:response-language=${locale} -->`;
}

const LOCALE_LANGUAGES: Record<string, string> = {
  en: "English",
  "en-US": "English",
  "en-GB": "English",
  zh: "Simplified Chinese (zh-CN)",
  "zh-CN": "Simplified Chinese (zh-CN)",
  "zh-Hans": "Simplified Chinese (zh-CN)",
  "zh-Hans-CN": "Simplified Chinese (zh-CN)",
};

export function normalizeResponseLanguage(
  value: string | null | undefined,
): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  const mapped = LOCALE_LANGUAGES[raw];
  if (mapped) return mapped;
  const lower = raw.toLowerCase();
  if (lower.includes("chinese") || lower.includes("中文")) {
    return "Simplified Chinese (zh-CN)";
  }
  if (lower.includes("english") || lower === "en") return "English";
  return raw;
}

function collectText(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(collectText);
  if (!value || typeof value !== "object") return [];

  const obj = value as Record<string, unknown>;
  const text: string[] = [];
  if (typeof obj.text === "string") text.push(obj.text);
  if (typeof obj.content === "string") text.push(obj.content);
  if (Array.isArray(obj.content)) text.push(...collectText(obj.content));
  if (Array.isArray(obj.parts)) text.push(...collectText(obj.parts));
  return text;
}

export function latestUserTextFromMessages(
  messages: readonly unknown[] | undefined,
): string | null {
  if (!messages) return null;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (!message || typeof message !== "object") continue;
    const obj = message as Record<string, unknown>;
    if (obj.role !== "user") continue;
    const text = collectText(obj.parts ?? obj.content).join("\n").trim();
    if (text) return text;
  }
  return null;
}

export function inferResponseLanguageFromText(
  text: string | null | undefined,
): string {
  const value = text?.trim() ?? "";
  if (!value) return "English";

  // Scheduled runs have no live request header. Built-in recurring tasks
  // persist the signup locale in an invisible BCP-47 marker so every future
  // locale works without a language-name table or script guessing.
  const declaredLocale = RESPONSE_LANGUAGE_MARKER.exec(value)?.[1];
  if (declaredLocale) {
    try {
      const canonical = new Intl.Locale(declaredLocale).toString();
      return normalizeResponseLanguage(canonical) ?? canonical;
    } catch {
      // Ignore a malformed edited marker and continue with best-effort text
      // inference for ordinary user-authored scheduled tasks.
    }
  }

  if (/(?:用|使用|请用|以)(?:简体中文|中文|汉语)/.test(value)) {
    return "Simplified Chinese (zh-CN)";
  }
  if (/\b(?:respond|reply|answer|write)\s+in\s+english\b/i.test(value)) {
    return "English";
  }

  if (/[\u3040-\u30ff]/.test(value)) return "Japanese";
  if (/[\uac00-\ud7af]/.test(value)) return "Korean";
  if (/[\u4e00-\u9fff]/.test(value)) return "Simplified Chinese (zh-CN)";
  if (/[\u0400-\u04ff]/.test(value)) return "Russian";
  if (/[\u0600-\u06ff]/.test(value)) return "Arabic";
  if (/[\u0590-\u05ff]/.test(value)) return "Hebrew";
  if (/[\u0e00-\u0e7f]/.test(value)) return "Thai";
  if (/[\u0900-\u097f]/.test(value)) return "Hindi";
  return "English";
}

export function resolveResponseLanguage({
  preferredLocale,
  responseLanguage,
  messages,
  fallbackText,
}: {
  preferredLocale?: Locale | null;
  responseLanguage?: string | null;
  messages?: readonly unknown[];
  fallbackText?: string | null;
}): string {
  const preferred = normalizeResponseLanguage(preferredLocale);
  if (preferred) return preferred;
  const explicit = normalizeResponseLanguage(responseLanguage);
  if (explicit) return explicit;
  return inferResponseLanguageFromText(
    latestUserTextFromMessages(messages) ?? fallbackText,
  );
}

/** Decide whether the durable account preference is newer/more authoritative
 * than a request-language snapshot stored on the run. Scheduled work has no
 * live request, so a valid account preference always wins there. */
export function shouldUseStoredLanguagePreference({
  preferenceUpdatedAt,
  responseLanguage,
  responseLanguageObservedAt,
}: {
  preferenceUpdatedAt: string;
  responseLanguage?: string | null;
  responseLanguageObservedAt: number;
}): boolean {
  if (!responseLanguage) return true;
  const preferenceTime = new Date(preferenceUpdatedAt).getTime();
  return (
    !Number.isFinite(preferenceTime) ||
    preferenceTime >= responseLanguageObservedAt
  );
}

export function buildLanguageContract(responseLanguage: string): string {
  return [
    "## Language Contract",
    `User-facing response language: ${responseLanguage}`,
    "",
    "All user-visible prose, plans, summaries, task comments, clarification questions, and generated HTML/document artifacts must be written in the user-facing response language, regardless of the language used in this system prompt.",
    "Preserve code, identifiers, commands, logs, API names, file paths, and quoted source text in their original language.",
    "If the user's latest message explicitly asks for another output language, follow that latest user request.",
    "Before finalizing, check user-visible prose and rewrite it into the required language when needed; do not rewrite code/logs/paths.",
  ].join("\n");
}

export function buildAgentSystemPrompt({
  baseSystem,
  workspacePrimer,
  responseLanguage,
}: {
  baseSystem: string;
  workspacePrimer: string;
  responseLanguage: string;
}): string {
  return [
    baseSystem.trimEnd(),
    buildLanguageContract(responseLanguage),
    workspacePrimer.trim(),
  ]
    .filter(Boolean)
    .join("\n\n");
}
