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

export interface AppDirectory extends AppPage<AppIntegration> {
  categories: { slug: string; name: string }[];
  configured: boolean;
}
