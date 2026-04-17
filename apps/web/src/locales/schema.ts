export const supportedLocales = ["en", "zh-CN"] as const;

export type Locale = (typeof supportedLocales)[number];

export const defaultLocale: Locale = "en";

export const localeLabels: Record<Locale, string> = {
  en: "English",
  "zh-CN": "简体中文",
};

export const messageKeys = [
  "common.language",
  "header.toggleSidebar",
  "header.signOut",
  "sidebar.projects",
  "sidebar.newProject",
  "sidebar.createProject",
  "sidebar.projectName",
  "sidebar.projectNamePlaceholder",
  "sidebar.projectSettings",
  "sidebar.agentTemplates",
  "sidebar.templates",
  "sidebar.resizeSidebar",
  "login.logoAlt",
  "login.title",
  "login.subtitle",
  "login.namePlaceholder",
  "login.signingIn",
  "login.continue",
  "login.failed",
  "projects.title",
  "projects.showArchived",
  "projects.hideArchived",
  "projects.archivedBadge",
  "projects.newProject",
  "projects.createProject",
  "projects.projectName",
  "projects.projectNamePlaceholder",
  "projects.create",
  "project.fallbackTitle",
  "project.badge",
  "project.archivedBanner",
  "project.showArchived",
  "project.hideArchived",
  "project.settings",
  "project.noBoardsTitle",
  "project.noBoardsDescription",
  "project.newBoard",
  "project.unarchive",
  "onboarding.logoAlt",
  "onboarding.title",
  "onboarding.subtitle",
  "onboarding.stepCreateAgent",
  "onboarding.stepStartProject",
  "onboarding.templateTitle",
  "onboarding.templateDescription",
  "onboarding.templatesReadySingular",
  "onboarding.templatesReadyPlural",
  "onboarding.addAnother",
  "onboarding.createTemplate",
  "onboarding.continue",
  "onboarding.projectTitle",
  "onboarding.projectDescription",
  "onboarding.projectName",
  "onboarding.projectNamePlaceholder",
  "onboarding.addAgents",
  "onboarding.selectAgentsHint",
  "onboarding.creatingProject",
  "onboarding.createProjectAndGo",
] as const;

export type TranslationKey = (typeof messageKeys)[number];
export type TranslationDictionary = Record<TranslationKey, string>;

export function isLocale(value: string): value is Locale {
  return supportedLocales.includes(value as Locale);
}

export function resolveLocale(value?: string | null): Locale {
  if (value && isLocale(value)) return value;
  return defaultLocale;
}

export function getPreferredLocale(value?: string | null): Locale {
  if (!value) return defaultLocale;
  if (value.toLowerCase().startsWith("zh")) return "zh-CN";
  return resolveLocale(value);
}
