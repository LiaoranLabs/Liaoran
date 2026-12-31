import Composio, { Auth, NotFoundError } from "@composio/client";
import { paginate } from "@composio/client/pagination";
import type {
  SessionToolkitsParams,
  SessionToolkitsResponse,
} from "@composio/client/resources/tool-router/session";
import type { ToolkitListResponse } from "@composio/client/resources/toolkits";
import {
  uniqueAppCategories,
  type AppAction,
  type AppDirectory,
  type AppIntegration,
  type AppPage,
} from "@liaoran/shared/agent/composio";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import type { McpToolCallParams, McpToolDescriptor } from "./agent-tools/mcp";

export const COMPOSIO_LOGO_BASE = "https://logos.composio.dev/api/";
const PAGE_SIZE = 24;
const SESSION_KEY = "composio:session";
const LINK_ORIGINS = new Set([
  "https://connect.composio.dev",
  "https://app.composio.dev",
]);
type AppSession = { id: string; url: string };
type Toolkit = ToolkitListResponse["items"][number];
type SessionToolkit = SessionToolkitsResponse["items"][number];

export interface AppFilters {
  search?: string;
  cursor?: string;
  category?: string;
  connected?: boolean;
}

export function composioApiKey(env: Env) {
  return (env as Env & { COMPOSIO_API_KEY?: string }).COMPOSIO_API_KEY?.trim();
}

function appLogo(logo?: string) {
  if (!logo?.startsWith("https://")) return null;
  if (!logo.startsWith(COMPOSIO_LOGO_BASE)) return logo;
  const key = logo.slice(COMPOSIO_LOGO_BASE.length).split(/[?#]/, 1)[0];
  return /^[\w-]{1,128}$/.test(key) ? `/api/ai/apps/icons/${key}.svg` : null;
}

function appView(
  app: Toolkit,
  connection: SessionToolkit | undefined,
  userId: string,
): AppIntegration {
  const account = connection?.connected_account;
  const own = account?.user_id === userId ? account : null;
  let status: AppIntegration["status"] = "unsupported";
  if (own?.status === "ACTIVE") status = "connected";
  else if (own && ["EXPIRED", "INACTIVE"].includes(own.status))
    status = "expired";
  else if (app.no_auth || connection?.is_no_auth) status = "available";
  else if (connection?.composio_managed_auth_schemes?.length)
    status = "disconnected";
  return {
    slug: app.slug,
    name: app.name,
    logo: appLogo(app.meta.logo) ?? appLogo(connection?.meta?.logo),
    description: app.meta.description,
    categories: app.meta.categories.map((item) => item.name),
    status,
    accountId:
      own && (status === "connected" || status === "expired") ? own.id : null,
  };
}

export class ComposioApps {
  private readonly client: Composio;
  private creating?: Promise<AppSession>;
  private categories?: AppDirectory["categories"];
  private tools?: { items: McpToolDescriptor[]; until: number };

  constructor(
    private readonly userId: string,
    private readonly apiKey: string,
    private readonly storage: DurableObjectStorage,
  ) {
    this.client = new Composio({
      auth: Auth.project(apiKey),
      timeout: 10_000,
      maxRetries: 0,
      logLevel: "off",
    });
  }

  private async createSession() {
    const result = await this.client.toolRouter.session.create({
      user_id: this.userId,
      instant: false,
      manage_connections: { enable: false },
      workbench: { enable: false },
      proxy_execute: { enable: false },
    });
    const session = { id: result.session_id, url: result.mcp.url };
    if (
      result.config.user_id !== this.userId ||
      !this.validEndpoint(session.url)
    )
      throw new Error("Invalid app session");
    await this.storage.put(SESSION_KEY, session);
    return session;
  }

  private validEndpoint(url: string) {
    const target = new URL(url);
    return (
      target.origin === new URL(this.client.baseURL).origin &&
      target.protocol === "https:" &&
      !target.username &&
      !target.password
    );
  }

  private async session() {
    const saved = await this.storage.get<AppSession>(SESSION_KEY);
    if (saved) return saved;
    return (this.creating ??= this.createSession().finally(() => {
      this.creating = undefined;
    }));
  }

  private async toolkits(params: SessionToolkitsParams) {
    const { id } = await this.session();
    try {
      return await this.client.toolRouter.session.toolkits(id, params);
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
      const saved = await this.storage.get<AppSession>(SESSION_KEY);
      if (saved?.id === id) await this.storage.delete(SESSION_KEY);
      this.tools = undefined;
      const replacement = await this.session();
      return this.client.toolRouter.session.toolkits(replacement.id, params);
    }
  }

  private async directoryPage({
    search,
    category,
    cursor,
    connected,
  }: AppFilters) {
    const catalog = this.client.toolkits;
    if (connected) {
      const accounts = await this.toolkits({
        is_connected: true,
        search,
        cursor,
        limit: PAGE_SIZE,
      });
      const slugs = accounts.items.map((app) => app.slug);
      const apps = slugs.length
        ? (
            await catalog.retrieveMulti({
              toolkits: slugs,
              category,
              limit: PAGE_SIZE,
            })
          ).items
        : [];
      return { apps, accounts, cursor: accounts.next_cursor };
    }
    const page = await catalog.list({
      type: "native",
      search,
      category,
      cursor,
      limit: PAGE_SIZE,
    });
    const slugs = page.items.map((app) => app.slug);
    const accounts = slugs.length
      ? await this.toolkits({ toolkits: slugs, limit: PAGE_SIZE })
      : { items: [] };
    return { apps: page.items, accounts, cursor: page.next_cursor };
  }

  private async listCategories() {
    if (this.categories) return this.categories;
    const { items } = await this.client.toolkits.retrieveCategories();
    this.categories = uniqueAppCategories(items);
    return this.categories;
  }

  async directory(filters: AppFilters): Promise<AppDirectory> {
    const [page, categories] = await Promise.all([
      this.directoryPage(filters),
      filters.cursor ? [] : this.listCategories(),
    ]);
    const bySlug = new Map(page.accounts.items.map((app) => [app.slug, app]));
    const items = page.apps
      .map((app) => appView(app, bySlug.get(app.slug), this.userId))
      .filter((app) => !filters.connected || app.status === "connected");
    return {
      items,
      configured: true,
      categories,
      nextCursor: page.cursor ?? null,
    };
  }

  async actions(
    slug: string,
    { search, cursor }: AppFilters,
  ): Promise<AppPage<AppAction>> {
    const page = await this.client.tools.list({
      toolkit_slug: slug,
      toolkit_versions: "latest",
      query: search,
      cursor,
      limit: PAGE_SIZE,
    });
    return {
      items: page.items.map(({ slug, name, description }) => ({
        slug,
        name,
        description,
      })),
      nextCursor: page.next_cursor ?? null,
    };
  }

  private async connection(slug: string) {
    const { items } = await this.toolkits({ toolkits: [slug] });
    return items.find((item) => item.slug === slug);
  }

  async connect(slug: string, callbackUrl: string) {
    const app = await this.connection(slug);
    if (
      !app?.composio_managed_auth_schemes?.length ||
      app.is_no_auth ||
      app.connected_account?.status === "ACTIVE"
    )
      return null;
    const session = await this.session();
    const link = await this.client.toolRouter.session.link(session.id, {
      toolkit: slug,
      callback_url: callbackUrl,
    });
    const url = new URL(link.redirect_url);
    if (
      !LINK_ORIGINS.has(url.origin) ||
      !url.pathname.startsWith("/link/") ||
      url.username ||
      url.password
    )
      throw new Error("Invalid app authorization URL");
    return { url: url.href };
  }

  async disconnect(slug: string, accountId: string) {
    const app = await this.connection(slug);
    const account = app?.connected_account;
    if (!account || account.id !== accountId || account.user_id !== this.userId)
      return false;
    await this.removeAccount(accountId);
    return true;
  }

  private async removeAccount(id: string) {
    try {
      const result = await this.client.connectedAccounts.delete(id, {
        revoke_on_delete: true,
      });
      if (!result.success) throw new Error("Failed to disconnect app");
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
    }
  }

  async purge() {
    const session = await this.storage.get<AppSession>(SESSION_KEY);
    if (!session) return;
    const accounts = await paginate(({ cursor }) =>
      this.client.connectedAccounts.list({
        user_ids: [this.userId],
        account_type: "PRIVATE",
        cursor,
      }),
    ).toArray();
    for (const account of accounts) {
      if (account.user_id && account.user_id !== this.userId)
        throw new Error("Invalid app account");
      await this.removeAccount(account.id);
    }
    try {
      await this.client.toolRouter.session.delete(session.id);
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
    }
    await this.storage.delete(SESSION_KEY);
    this.tools = undefined;
  }

  private async withMcp<T>(
    session: AppSession,
    run: (mcp: Client) => Promise<T>,
  ) {
    if (!this.validEndpoint(session.url))
      throw new Error("Invalid app session");
    const mcp = new Client({ name: "liaoran", version: "1" });
    const transport = new StreamableHTTPClientTransport(new URL(session.url), {
      requestInit: { headers: { "x-api-key": this.apiKey } },
    });
    try {
      await mcp.connect(transport, { timeout: 6_000 });
      return await run(mcp);
    } finally {
      await mcp.close();
    }
  }

  async listTools(): Promise<McpToolDescriptor[]> {
    const session = await this.storage.get<AppSession>(SESSION_KEY);
    if (!session) return [];
    if (this.tools && this.tools.until > Date.now()) return this.tools.items;
    const result = await this.withMcp(session, (mcp) =>
      mcp.listTools({}, { timeout: 6_000 }),
    );
    const items = result.tools.map(({ name, description, inputSchema }) => ({
      serverId: "composio",
      name,
      description,
      inputSchema,
    }));
    this.tools = { items, until: Date.now() + 300_000 };
    return items;
  }

  async callTool({ name, arguments: args }: McpToolCallParams) {
    const session = await this.storage.get<AppSession>(SESSION_KEY);
    if (!session) throw new Error("Apps are unavailable");
    return this.withMcp(session, (mcp) =>
      mcp.callTool({ name, arguments: args }),
    );
  }
}
