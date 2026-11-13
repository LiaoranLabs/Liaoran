import type { AgreementStorage } from "@liaoran/shared/hooks/use-registration-agreement";
import * as SecureStore from "./secure-storage";

const AGREEMENT_STORAGE_KEY = "liaoran-mobile-agreement-version";

export const agreementStorage: AgreementStorage = {
  load: () => SecureStore.getItemAsync(AGREEMENT_STORAGE_KEY),
  save: (version) =>
    version
      ? SecureStore.setItemAsync(AGREEMENT_STORAGE_KEY, version)
      : SecureStore.deleteItemAsync(AGREEMENT_STORAGE_KEY),
};
