export interface AppIntegration {
  slug: string;
  name: string;
  logo: string | null;
  description: string;
  categories: string[];
  status: "connected" | "disconnected" | "expired" | "available" | "unsupported";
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
