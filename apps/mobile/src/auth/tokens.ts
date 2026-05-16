import * as SecureStore from "expo-secure-store";

// expo-secure-store wraps iOS Keychain / Android Keystore. The
// bearer key is the Better-Auth session token; we read it on every
// authenticated request and pass it as `Authorization: Bearer …`.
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
