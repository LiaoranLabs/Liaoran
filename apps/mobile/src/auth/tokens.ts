import * as SecureStore from "../lib/secure-storage";

// Native uses iOS Keychain / Android Keystore through the storage adapter.
// Web uses localStorage because expo-secure-store has no browser backend.
// The bearer key is read on every authenticated request and passed as
// `Authorization: Bearer ...`.
const BEARER_KEY = "bearer";

export const tokens = {
  async setBearer(token: string): Promise<void> {
    await SecureStore.setItemAsync(BEARER_KEY, token);
  },
  async getBearer(): Promise<string | null> {
    return SecureStore.getItemAsync(BEARER_KEY);
  },
  async clear(): Promise<void> {
    await SecureStore.deleteItemAsync(BEARER_KEY);
  },
};
