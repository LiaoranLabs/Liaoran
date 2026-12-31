export const NATIVE_APP_CALLBACK = "liaoran://apps/callback";
export const APP_CALLBACK_PATH = "/settings/apps";
export const APP_CALLBACK_PARAM = "app_callback";

export interface AppIntegration {
  slug: string;
  name: string;
  logo: string | null;
  description: string;
  categories: string[];
  status:
    | "connected"
    | "disconnected"
    | "expired"
    | "available"
    | "unsupported";
  accountId: string | null;
}

export interface AppAction {
  slug: string;
  name: string;
  description: string;
}

export interface AppPage<T> {
  items: T[];
  nextCursor: string | null;
}

export interface AppCategory {
  slug: string;
  name: string;
}

export function uniqueAppCategories(
  items: readonly (AppCategory | { id: string; name: string })[],
): AppCategory[] {
  const categories = new Map<string, AppCategory>();
  for (const item of items) {
    const slug = ("slug" in item ? item.slug : item.id).trim();
    if (!slug || categories.has(slug)) continue;
    const name = item.name.trim();
    if (name) categories.set(slug, { slug, name });
  }
  return [...categories.values()];
}

export interface AppDirectory extends AppPage<AppIntegration> {
  categories: AppCategory[];
  configured: boolean;
}
