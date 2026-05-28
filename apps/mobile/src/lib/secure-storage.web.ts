function getStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export async function getItemAsync(key: string): Promise<string | null> {
  return getStorage()?.getItem(key) ?? null;
}

export async function setItemAsync(key: string, value: string): Promise<void> {
  getStorage()?.setItem(key, value);
}

export async function deleteItemAsync(key: string): Promise<void> {
  getStorage()?.removeItem(key);
}
