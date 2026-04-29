export const supportedLocales = ["en", "zh-CN"] as const;

export type Locale = (typeof supportedLocales)[number];

export const defaultLocale: Locale = "en";

export const localeLabels: Record<Locale, string> = {
  en: "English",
  "zh-CN": "简体中文",
};

export const messageKeys = [
  "common.language",
  "common.loading",
  "common.cancel",
  "common.save",
  "common.saving",

  "header.toggleSidebar",
  "header.signOut",
  "header.settings",

  "sidebar.inbox",
  "sidebar.next",
  "sidebar.waiting",
  "sidebar.someday",
  "sidebar.reference",
  "sidebar.settings",

  "auth.signIn",
  "auth.signInTitle",
  "auth.signUpTitle",
  "auth.email",
  "auth.password",
  "auth.name",
  "auth.create",
  "auth.signUp",
  "auth.haveAccount",
  "auth.noAccount",
  "auth.signInError",
  "auth.signUpError",

  "settings.title",
  "settings.account",
  "settings.appearance",
  "settings.theme",
  "settings.themeDark",
  "settings.themeLight",
  "settings.language",

  "settings.agents",
  "settings.agentsDescription",
  "settings.providers",
  "settings.providersDescription",
  "settings.agent.none",
  "settings.agent.unbound",
  "settings.agent.provider",
  "settings.agent.model",
  "settings.agent.pickProvider",
  "settings.agent.pickProviderFirst",
  "settings.agent.pickModel",
  "settings.agent.noConfiguredProviders",
  "settings.agent.saved",
  "settings.agent.add",
  "settings.agent.create",
  "settings.agent.edit",
  "settings.agent.createHint",
  "settings.agent.name",
  "settings.agent.persona",
  "settings.agent.pickPersona",
  "settings.agent.delete",
  "settings.agent.deleteConfirm",
  "settings.agent.systemPrompt",
  "settings.agent.loadPreset",

  "toolSelect.tools",
  "toolSelect.toolsSelected",
  "toolSelect.searchPlaceholder",
  "toolSelect.visibleSelected",
  "toolSelect.selectAll",
  "toolSelect.clear",
  "toolSelect.noToolsMatch",
  "toolSelect.readOnly",
  "toolSelect.instructions",

  "skills.title",
  "skills.refresh",
  "skills.openDirectory",
  "skills.empty",
  "skills.deleteConfirm",
  "settings.provider.configured",
  "settings.provider.notConfigured",
  "settings.provider.apiKey",
  "settings.provider.baseUrl",
  "settings.provider.oauthHint",
  "settings.provider.noAuth",
  "settings.provider.saveFailed",

  "provider.provider",
  "provider.selectProvider",
  "provider.host",
  "provider.apiKey",
  "provider.configured",
  "provider.disconnect",
  "provider.loginWith",
  "provider.waitingForLogin",
  "provider.enterCode",
  "provider.completeLogin",
  "provider.pasteCallbackLabel",
  "provider.pasteCallbackPlaceholder",
  "provider.pasteCallbackSubmit",
  "provider.pasteCallbackHint",
  "provider.model",
  "provider.selectModel",
  "provider.modelPlaceholder",
  "provider.selectProviderFirst",
  "provider.test",
  "provider.testFailed",
  "provider.unknownError",
  "provider.modelResponded",
  "provider.failedToSaveApiKey",
  "provider.failedToConnect",

  "inbox.title",
  "inbox.empty",
  "inbox.placeholder",

  "next.title",
  "next.empty",
  "waiting.title",
  "waiting.empty",
  "someday.title",
  "someday.empty",
  "reference.title",
  "reference.empty",

  "task.delete",
  "task.markDone",
  "task.statusChanged",
  "task.moveTo",
  "task.status.inbox",
  "task.status.next",
  "task.status.waiting",
  "task.status.in_progress",
  "task.status.blocked",
  "task.status.someday",
  "task.status.reference",
  "task.status.done",
  "task.status.archived",

  "task.priority.low",
  "task.priority.medium",
  "task.priority.high",
  "task.priority.urgent",
  "task.energy.low",
  "task.energy.medium",
  "task.energy.high",
  "task.time.5min",
  "task.time.15min",
  "task.time.30min",
  "task.time.1hr",
  "task.time.2hr",
  "task.time.4hr",
  "task.time.4hr+",

  "task.detail.status",
  "task.detail.priority",
  "task.detail.energy",
  "task.detail.timeEstimate",
  "task.detail.dueDate",
  "task.detail.startDate",
  "task.detail.project",
  "task.detail.section",
  "task.detail.area",
  "task.detail.assignee",
  "task.detail.none",
  "task.detail.run.title",
  "task.detail.run.cta",
  "task.detail.run.stop",
  "task.detail.run.notBound",
  "task.detail.run.noProject",
  "task.detail.run.statusGate",
  "task.detail.run.alreadyActive",
  "task.detail.description",
  "task.detail.descriptionPlaceholder",
  "task.detail.noDescription",
  "task.detail.contexts",
  "task.detail.addContext",
  "task.detail.checklist",
  "task.detail.addChecklistItem",
  "task.detail.comments",
  "task.detail.noComments",
  "task.detail.addComment",
  "task.detail.post",
  "task.detail.blockerReasonPlaceholder",

  "capture.placeholder",
  "capture.submit",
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
