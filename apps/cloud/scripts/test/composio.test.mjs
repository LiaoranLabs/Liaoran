import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Hono } from "hono";
import { createTestSourceLoader } from "../lib/test-source-loader.mjs";

const load = createTestSourceLoader(
  fileURLToPath(new URL("../../", import.meta.url)),
);
const { ComposioApps } = load("src/lib/composio.ts");
const base = "https://backend.composio.dev";
const session = {
  session_id: "trs_1",
  config: { user_id: "alice" },
  mcp: { url: base + "/session/mcp" },
};
const gmail = {
  name: "Gmail",
  slug: "gmail",
  composio_managed_auth_schemes: ["OAUTH2"],
  meta: {
    logo: "https://logos.composio.dev/api/gmail",
    categories: [{ name: "Email" }],
    description: "Mail",
  },
};
const account = { id: "ca_1", user_id: "alice", status: "ACTIVE" };

function fixture(t, respond) {
  const data = new Map();
  const apps = new ComposioApps("alice", "test-key", {
    get: (key) => data.get(key),
    put: (key, value) => data.set(key, value),
    delete: (key) => data.delete(key),
  });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    assert.equal(url.origin, base);
    assert.equal(req.headers.get("x-api-key"), "test-key");
    const body = await req.text();
    const call = {
      path: url.pathname.replace(/^\/api\/v3\.1/, ""),
      method: req.method,
      params: Object.fromEntries(url.searchParams),
      body: body ? JSON.parse(body) : undefined,
    };
    calls.push(call);
    const result = await respond(call);
    if (result instanceof Response) return result;
    if (result) return Response.json(result);
    if (call.path === "/tool_router/session" && call.method === "POST")
      return Response.json(session);
    if (call.path === "/toolkits/categories")
      return Response.json({ items: [{ id: "email", name: "Email" }] });
    throw new Error("Unexpected request " + req.url);
  });
  return { apps, data, calls };
}

test("app catalog merges this session's accounts and fetches actions on demand", async (t) => {
  const { apps, data, calls } = fixture(t, ({ path, params }) => {
    if (path === "/toolkits") {
      assert.equal(params.search, "mail");
      assert.equal(params.category, "email");
      return { items: [gmail], next_cursor: "more" };
    }
    if (path === "/tool_router/session/trs_1/toolkits")
      return { items: [{ ...gmail, connected_account: account }] };
    if (path === "/toolkits/multi") return { items: [gmail] };
    if (path === "/tools") {
      assert.equal(params.toolkit_slug, "gmail");
      assert.equal(params.query, "draft");
      assert.equal(params.cursor, "next");
      return {
        items: [
          {
            slug: "GMAIL_DRAFT",
            name: "Draft",
            description: "Compose",
            private: 1,
          },
        ],
      };
    }
  });
  assert.deepEqual(await apps.listTools(), []);
  assert.equal(calls.length, 0);
  const page = await apps.directory({ search: "mail", category: "email" });
  assert.equal(page.nextCursor, "more");
  assert.equal(page.items[0].logo, "/api/ai/apps/icons/gmail.svg");
  assert.equal(page.items[0].status, "connected");
  assert.equal(page.items[0].accountId, "ca_1");
  assert.deepEqual(page.categories, [{ slug: "email", name: "Email" }]);
  assert.equal(
    calls.some(({ path }) => path === "/tools"),
    false,
  );
  const connected = await apps.directory({ connected: true });
  assert.deepEqual(connected.items, page.items);
  assert.equal(
    calls.filter(({ path }) => path === "/tool_router/session").length,
    1,
  );
  assert.doesNotMatch(JSON.stringify([page, ...data.values()]), /test-key/);
  assert.deepEqual(
    await apps.actions("gmail", { cursor: "next", search: "draft" }),
    {
      items: [{ slug: "GMAIL_DRAFT", name: "Draft", description: "Compose" }],
      nextCursor: null,
    },
  );
});

test("the app directory deduplicates categories before caching and returning them", async (t) => {
  const { apps, calls } = fixture(t, ({ path }) => {
    if (path === "/toolkits") return { items: [] };
    if (path === "/toolkits/categories")
      return {
        items: [
          { id: "crm", name: "CRM" },
          { id: "", name: "Empty" },
          ...Array(68000).fill({ id: "email", name: "Email" }),
          { id: "crm", name: "Crm" },
          { id: "calendar", name: "Calendar" },
        ],
      };
  });
  const categories = [
    { slug: "crm", name: "CRM" },
    { slug: "email", name: "Email" },
    { slug: "calendar", name: "Calendar" },
  ];
  assert.deepEqual((await apps.directory({})).categories, categories);
  assert.deepEqual(
    (await apps.directory({ search: "mail" })).categories,
    categories,
  );
  assert.deepEqual((await apps.directory({ cursor: "next" })).categories, []);
  assert.equal(
    calls.filter(({ path }) => path === "/toolkits/categories").length,
    1,
  );
});

test("app icons use the catalog logo key and keep external HTTPS images", async (t) => {
  const toolkit = (slug, logo) => ({
    ...gmail,
    slug,
    meta: { ...gmail.meta, logo },
  });
  const { apps } = fixture(t, ({ path }) => {
    if (path === "/toolkits")
      return {
        items: [
          toolkit("notion_mcp", "https://logos.composio.dev/api/notion"),
          toolkit("other", "https://example.com/logo.png"),
          toolkit("missing", ""),
          toolkit("invalid", "http://example.com/insecure.svg"),
        ],
      };
    if (path.endsWith("/toolkits"))
      return { items: [toolkit("missing", gmail.meta.logo)] };
  });
  const page = await apps.directory({});
  assert.deepEqual(
    page.items.map((app) => app.logo),
    [
      "/api/ai/apps/icons/notion.svg",
      "https://example.com/logo.png",
      "/api/ai/apps/icons/gmail.svg",
      null,
    ],
  );
});

test("public app icons only serve SVGs from the Composio logo host", async () => {
  const calls = [];
  const { appsRouter } = load(
    "src/routes/apps.ts",
    {
      agents: {},
      "../lib/billing/plan-features": {},
      "../lib/billing/errors": {},
      "../lib/with-auth": {},
    },
    async (input, init) => {
      const req = new Request(input, init);
      calls.push(req);
      if (req.url.endsWith("/redirect"))
        return Response.redirect("https://example.com/icon.svg");
      if (req.url.endsWith("/missing"))
        return new Response(null, { status: 404 });
      if (req.url.endsWith("/offline")) throw new TypeError("fetch failed");
      return new Response("<svg/>", {
        headers: {
          "Content-Type": req.url.endsWith("/gmail")
            ? "image/svg+xml; charset=utf-8"
            : "text/html",
          "Set-Cookie": "untrusted=1",
        },
      });
    },
  );
  const router = new Hono().route("/api/ai/apps", appsRouter);
  const request = (file) =>
    router.request("/api/ai/apps/icons/" + file, {
      headers: { Cookie: "private=1", Authorization: "Bearer private" },
    });
  const res = await request("gmail.svg");
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "<svg/>");
  assert.equal(res.headers.get("Content-Type"), "image/svg+xml");
  assert.equal(res.headers.get("Cross-Origin-Resource-Policy"), "cross-origin");
  assert.match(res.headers.get("Cache-Control"), /public/);
  assert.match(res.headers.get("Content-Security-Policy"), /sandbox/);
  assert.equal(res.headers.has("Set-Cookie"), false);
  assert.equal(calls[0].url, "https://logos.composio.dev/api/gmail");
  assert.equal(calls[0].redirect, "manual");
  assert.equal(calls[0].headers.has("Authorization"), false);
  assert.equal(calls[0].headers.has("Cookie"), false);
  assert.equal((await request("gmail%2Fother.svg")).status, 404);
  assert.equal((await request("gmail.png")).status, 404);
  assert.equal(calls.length, 1);
  assert.equal((await request("missing.svg")).status, 404);
  for (const file of ["redirect.svg", "html.svg", "offline.svg"]) {
    const failed = await request(file);
    assert.equal(failed.status, 502);
    assert.equal(failed.headers.get("Cache-Control"), "no-store");
    assert.equal(failed.headers.has("Location"), false);
  }
});

test("OAuth only opens hosted links and disconnect checks the user, app and account", async (t) => {
  const callback = "https://liaoran.com/settings/apps?app_callback=1";
  let current = null;
  let redirect = "https://other.example.com/link/secret";
  const { apps, calls } = fixture(t, ({ path, method, body }) => {
    if (path.endsWith("/toolkits"))
      return { items: [{ ...gmail, connected_account: current }] };
    if (path.endsWith("/link")) {
      assert.deepEqual(body, { toolkit: "gmail", callback_url: callback });
      return { redirect_url: redirect, link_token: "private" };
    }
    if (method === "DELETE") return { success: true };
  });
  await assert.rejects(
    apps.connect("gmail", callback),
    /Invalid app authorization/,
  );
  redirect = "https://connect.composio.dev/link/valid";
  assert.deepEqual(await apps.connect("gmail", callback), { url: redirect });
  current = { ...account, user_id: "other" };
  assert.equal(await apps.disconnect("gmail", "ca_1"), false);
  current = account;
  assert.equal(await apps.disconnect("notion", "ca_1"), false);
  assert.equal(await apps.disconnect("gmail", "ca_2"), false);
  assert.equal(
    calls.some(({ method }) => method === "DELETE"),
    false,
  );
  assert.equal(await apps.disconnect("gmail", "ca_1"), true);
  assert.equal(calls.at(-1).path, "/connected_accounts/ca_1");
  assert.equal(calls.at(-1).params.revoke_on_delete, "true");
});

test("session MCP discovers tools and invokes them once with a server-only credential", async (t) => {
  let executions = 0;
  const { apps, calls } = fixture(t, ({ path, method, body }) => {
    if (path.endsWith("/toolkits")) return { items: [] };
    if (path !== "/session/mcp") return;
    if (method === "GET") return new Response(null, { status: 405 });
    if (body.method === "notifications/initialized")
      return new Response(null, { status: 202 });
    let result;
    if (body.method === "initialize") {
      result = {
        protocolVersion: "2025-11-25",
        capabilities: { tools: {} },
        serverInfo: { name: "mock", version: "1" },
      };
    } else if (body.method === "tools/list") {
      result = {
        tools: [
          { name: "COMPOSIO_SEARCH_TOOLS", inputSchema: { type: "object" } },
        ],
      };
    } else {
      assert.equal(body.method, "tools/call");
      assert.deepEqual(body.params, {
        name: "COMPOSIO_SEARCH_TOOLS",
        arguments: { queries: [] },
      });
      if (++executions > 1) return new Response(null, { status: 503 });
      result = { content: [{ type: "text", text: "found" }] };
    }
    return { jsonrpc: "2.0", id: body.id, result };
  });
  await apps.directory({ connected: true });
  const [tool] = await apps.listTools();
  assert.equal(tool.serverId, "composio");
  const config = calls.find(({ path }) => path === "/tool_router/session").body;
  assert.equal(config.user_id, "alice");
  assert.equal(config.workbench.enable, false);
  const input = { name: tool.name, arguments: { queries: [] } };
  assert.equal((await apps.callTool(input)).content[0].text, "found");
  await assert.rejects(apps.callTool(input));
  assert.equal(executions, 2);
});

test("invalid MCP endpoints are rejected before saving a session or sending a key", async (t) => {
  const { apps, data, calls } = fixture(t, ({ path }) => {
    if (path === "/tool_router/session")
      return { ...session, mcp: { url: "https://example.org/mcp" } };
  });
  await assert.rejects(
    apps.directory({ connected: true }),
    /Invalid app session/,
  );
  assert.equal(data.size, 0);
  assert.equal(
    calls.some(({ path }) => path === "/mcp"),
    false,
  );
});

test("a missing session is recreated on read, and final purge removes only the user's private accounts", async (t) => {
  let reads = 0;
  const { apps, data, calls } = fixture(t, ({ path, method, params }) => {
    if (path.endsWith("/toolkits")) {
      if (!reads++) return Response.json({}, { status: 404 });
      return { items: [] };
    }
    if (path === "/connected_accounts") {
      assert.equal(params.user_ids, "alice");
      assert.equal(params.account_type, "PRIVATE");
      return params.cursor
        ? { items: [{ id: "ca_2" }] }
        : { items: [account], next_cursor: "pg_2" };
    }
    if (method === "DELETE") return { success: true };
  });
  await apps.directory({ connected: true });
  assert.equal(reads, 2);
  await apps.purge();
  assert.equal(data.size, 0);
  assert.deepEqual(
    calls.filter(({ method }) => method === "DELETE").map(({ path }) => path),
    [
      "/connected_accounts/ca_1",
      "/connected_accounts/ca_2",
      "/tool_router/session/trs_1",
    ],
  );
});

test("app connections return to a trusted frontend or the fixed native callback", async () => {
  const callbacks = [];
  const { appsRouter } = load("src/routes/apps.ts", {
    agents: {
      getAgentByName: async () => ({
        connectApp: async (slug, url) => {
          assert.equal(slug, "github");
          callbacks.push(url);
          return { url: "https://connect.composio.dev/link/test" };
        },
      }),
    },
    "../lib/billing/plan-features": {
      assertCanUseBillingFeature: async () => {},
    },
    "../lib/billing/errors": {},
    "../lib/with-auth": {
      withAuthedTenantDb: (_, fn) =>
        fn({ id: "alice" }, { userId: "alice" }, { kind: "personal" }),
    },
  });
  const api = "https://liaoran.com/api/ai/apps";
  const router = new Hono().route("/api/ai/apps", appsRouter);
  const connect = (origin, env = {}) =>
    router.request(
      api + "/github/connect?callback_url=https://untrusted.example",
      { method: "POST", headers: { Origin: origin } },
      {
        COMPOSIO_API_KEY: "test",
        BETTER_AUTH_URL: "https://liaoran.com",
        ...env,
      },
    );
  assert.equal((await connect("https://liaoran.com")).status, 200);
  assert.equal((await connect("https://m.liaoran.com")).status, 200);
  assert.equal((await connect("liaoran://")).status, 200);
  assert.equal((await connect("http://localhost:5173")).status, 403);
  assert.equal(
    (await connect("http://localhost:5173", { IS_DEV: "1" })).status,
    200,
  );
  assert.equal(
    (await connect("https://liaoran.com.untrusted.example")).status,
    403,
  );
  assert.deepEqual(callbacks, [
    "https://liaoran.com/settings/apps?app_callback=1",
    "https://m.liaoran.com/settings/apps?app_callback=1",
    api + "/callback/native",
    "http://localhost:5173/settings/apps?app_callback=1",
  ]);
  const result = await router.request(
    callbacks[2] +
      "?status=success&connected_account_id=private&next=https://untrusted.example",
  );
  assert.equal(result.status, 302);
  assert.equal(result.headers.get("Location"), "liaoran://apps/callback");
  assert.equal(result.headers.get("Cache-Control"), "no-store");
  assert.equal(result.headers.has("Set-Cookie"), false);
});

test("apps routes reject team requests, enforce the plan only for connecting and handle missing keys", async () => {
  let kind = "organization";
  let calls = 0;
  class BillingLimitError extends Error {}
  const { appsRouter } = load("src/routes/apps.ts", {
    agents: {
      getAgentByName: async (_, id) => {
        assert.equal(id, "alice");
        calls++;
        return {
          appDirectory: async () => ({ configured: true }),
          disconnectApp: async () => true,
        };
      },
    },
    "../lib/billing/plan-features": {
      assertCanUseBillingFeature: async () => {
        throw new BillingLimitError();
      },
    },
    "../lib/billing/errors": {
      BillingLimitError,
      billingLimitErrorToHttpResponse: () => ({ status: 402, body: {} }),
    },
    "../lib/with-auth": {
      withAuthedTenantDb: (_, fn) =>
        fn({ id: "alice" }, { userId: "alice" }, { kind }),
    },
  });
  const router = new Hono().route("/ai/apps", appsRouter);
  const request = (path, method = "GET", key = "test") =>
    router.request("/ai/apps" + path, { method }, { COMPOSIO_API_KEY: key });
  assert.equal((await request("")).status, 403);
  kind = "personal";
  assert.equal((await (await request("", "GET", "")).json()).configured, false);
  assert.equal((await request("/gmail/connect", "POST")).status, 402);
  assert.equal((await request("/gmail%2Fbad/connect", "POST")).status, 400);
  assert.equal(calls, 0);
  assert.equal((await request("")).status, 200);
  assert.equal(
    (await request("/gmail/connections/ca_1", "DELETE")).status,
    200,
  );
});
