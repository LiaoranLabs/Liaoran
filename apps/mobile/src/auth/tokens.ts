import * as SecureStore from "../lib/secure-storage";

// Native uses iOS Keychain / Android Keystore through the storage adapter.
// Web uses localStorage because expo-secure-store has no browser backend.
const ACCESS_TOKEN_KEY = "accessToken";
const SESSION_TOKEN_KEY = "sessionToken";

let tokenMutationQueue: Promise<void> = Promise.resolve();

function mutateTokens(run: () => Promise<void>): Promise<void> {
  const mutation = tokenMutationQueue.then(run, run);
  tokenMutationQueue = mutation.catch(() => undefined);
  return mutation;
}

export const tokens = {
  async setAccessToken(token: string): Promise<void> {
    await mutateTokens(() => SecureStore.setItemAsync(ACCESS_TOKEN_KEY, token));
  },
  async getAccessToken(): Promise<string | null> {
    return SecureStore.getItemAsync(ACCESS_TOKEN_KEY);
  },
  async setSessionToken(token: string): Promise<void> {
    await mutateTokens(() => SecureStore.setItemAsync(SESSION_TOKEN_KEY, token));
  },
  async getSessionToken(): Promise<string | null> {
    return SecureStore.getItemAsync(SESSION_TOKEN_KEY);
  },
  async clearSessionToken(): Promise<void> {
    await mutateTokens(() => SecureStore.deleteItemAsync(SESSION_TOKEN_KEY));
  },
  async clear(): Promise<void> {
    await mutateTokens(async () => {
      await Promise.all([
        SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY),
        SecureStore.deleteItemAsync(SESSION_TOKEN_KEY),
      ]);
    });
  },
};
