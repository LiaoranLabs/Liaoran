import type { AgreementStorage } from "@liaoran/shared/hooks/use-registration-agreement";

const AGREEMENT_STORAGE_KEY = "liaoran:agreement-version";

export const agreementStorage: AgreementStorage = {
  load: () => window.localStorage.getItem(AGREEMENT_STORAGE_KEY),
  save: (version) =>
    version
      ? window.localStorage.setItem(AGREEMENT_STORAGE_KEY, version)
      : window.localStorage.removeItem(AGREEMENT_STORAGE_KEY),
};
