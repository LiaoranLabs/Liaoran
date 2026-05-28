import * as SecureStore from "expo-secure-store";

// Native storage for secrets and user preferences. The web build uses
// secure-storage.web.ts because expo-secure-store has no browser backend.
export async function getItemAsync(key: string): Promise<string | null> {
  return SecureStore.getItemAsync(key);
}

export async function setItemAsync(key: string, value: string): Promise<void> {
  await SecureStore.setItemAsync(key, value);
}

export async function deleteItemAsync(key: string): Promise<void> {
  await SecureStore.deleteItemAsync(key);
}
