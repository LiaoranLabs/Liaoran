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

function fixture(t, respond, spaceId = "alice") {
  const data = new Map();
  const apps = new ComposioApps(spaceId, "test-key", {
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
      return Response.json({ ...session, config: { user_id: spaceId } });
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

test("a team's Composio session only exposes and revokes its own accounts", async (t) => {
  let current = account;
  const { apps, calls } = fixture(
    t,
    ({ path, method }) => {
      if (path === "/toolkits") return { items: [gmail] };
      if (path.endsWith("/toolkits"))
        return { items: [{ ...gmail, connected_account: current }] };
      if (method === "DELETE") return { success: true };
    },
    "team-1",
  );
  for (const user_id of ["alice", "team-2"]) {
    current = { ...account, user_id };
    const [item] = (await apps.directory({})).items;
    assert.equal(item.status, "disconnected");
    assert.equal(item.accountId, null);
    assert.equal(await apps.disconnect("gmail", account.id), false);
  }
  const config = calls.find(({ path }) => path === "/tool_router/session").body;
  assert.equal(config.user_id, "team-1");
  assert.equal(config.manage_connections.enable, false);
  assert.equal(
    calls.some(({ method }) => method === "DELETE"),
    false,
  );
  current = { ...account, user_id: "team-1" };
  assert.equal((await apps.directory({})).items[0].accountId, account.id);
  assert.equal(await apps.disconnect("gmail", account.id), true);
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
        fn(
          { id: "alice" },
          { userId: "alice" },
          { kind: "personal", role: "owner" },
        ),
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

test("apps routes use the current space, require owners for changes and enforce its plan only for connecting", async () => {
  let tenantId = "team-1";
  let role = "owner";
  let allowed = false;
  const calls = [];
  const plans = [];
  class BillingLimitError extends Error {}
  const { appsRouter } = load("src/routes/apps.ts", {
    agents: {
      getAgentByName: async (_, id) => {
        calls.push(id);
        return {
          appDirectory: async () => ({
            configured: true,
            items: [{ status: "connected", accountId: "ca_" + id }],
          }),
          appActions: async () => ({ items: [] }),
          connectApp: async () => ({
            url: "https://connect.composio.dev/link/test",
          }),
          disconnectApp: async () => true,
        };
      },
    },
    "../lib/billing/plan-features": {
      assertCanUseBillingFeature: async ({ userId, feature }) => {
        assert.equal(feature, "mcpAccess");
        plans.push(userId);
        if (!allowed) throw new BillingLimitError();
      },
    },
    "../lib/billing/errors": {
      BillingLimitError,
      billingLimitErrorToHttpResponse: () => ({ status: 402, body: {} }),
    },
    "../lib/with-auth": {
      withAuthedTenantDb: (_, fn) =>
        fn(
          { id: "alice" },
          { userId: tenantId },
          {
            kind: tenantId === "alice" ? "personal" : "organization",
            role,
          },
        ),
    },
  });
  const router = new Hono().route("/ai/apps", appsRouter);
  const request = (path, method = "GET", key = "test") =>
    router.request("/ai/apps" + path, { method }, { COMPOSIO_API_KEY: key });
  const first = async () => (await (await request("")).json()).items[0];
  assert.equal((await (await request("", "GET", "")).json()).configured, false);
  assert.equal((await request("/gmail/connect", "POST")).status, 402);
  assert.equal((await request("/gmail%2Fbad/connect", "POST")).status, 400);
  assert.deepEqual(calls, []);
  assert.equal((await first()).accountId, "ca_team-1");
  assert.equal(
    (await request("/gmail/connections/ca_1", "DELETE")).status,
    200,
  );
  allowed = true;
  assert.equal((await request("/gmail/connect", "POST")).status, 200);
  assert.deepEqual(calls, ["team-1", "team-1", "team-1"]);
  for (role of ["editor", "viewer"]) {
    assert.deepEqual(await first(), { status: "connected", accountId: null });
    assert.equal((await request("/gmail/actions")).status, 200);
    const before = calls.length;
    assert.equal((await request("/gmail/connect", "POST")).status, 403);
    assert.equal(
      (await request("/gmail/connections/ca_1", "DELETE")).status,
      403,
    );
    assert.equal(calls.length, before);
  }
  assert.deepEqual(plans, ["team-1", "team-1"]);
  role = "owner";
  tenantId = "team-2";
  assert.equal((await first()).accountId, "ca_team-2");
  tenantId = "alice";
  assert.equal((await first()).accountId, "ca_alice");
  assert.equal((await request("/gmail/connect", "POST")).status, 200);
  assert.equal(plans.at(-1), "alice");
});

test("only scheduled dispatches and their delegated tasks can use the space automation identity", () => {
  const { agentActorForTurn, needsDispatchMarker } = load("src/agent/actor.ts");
  const alice = { kind: "member", userId: "alice" };
  const reply = { actorUserId: "alice" };
  const manual = { initiatedByUserId: "bob" };
  assert.deepEqual(agentActorForTurn(manual, reply, false), alice);
  assert.deepEqual(agentActorForTurn(manual, {}, false), {
    kind: "member",
    userId: "bob",
  });
  for (const meta of [
    { scheduledAutomation: true },
    { delegatedAutomation: true },
  ]) {
    assert.equal(needsDispatchMarker(meta), true);
    assert.deepEqual(agentActorForTurn(meta, {}, true), { kind: "automation" });
    assert.deepEqual(agentActorForTurn(meta, reply, true), alice);
    assert.deepEqual(agentActorForTurn(meta, reply, false), alice);
    assert.equal(
      agentActorForTurn(meta, { automation: true }, false),
      undefined,
    );
  }
  assert.equal(
    agentActorForTurn({ quietScheduledAutomation: true }, {}, true),
    undefined,
  );
});

test("app tool calls recheck membership and reject revoked, read-only and missing team identities", async () => {
  let role = "owner";
  let active = true;
  const { assertAppToolAccess, agentActorForTurn } = load(
    "src/agent/actor.ts",
    {
      "../db/postgres": {
        PostgresStore: class {
          sql = {
            exec: async (sql, actor, tenant) => {
              if (sql.includes("kind = 'person'") && !tenant)
                return actor === "alice" ? [{ id: actor, name: "Alice" }] : [];
              if (!tenant) {
                assert.equal(actor, "team-1");
                return active ? [{ id: actor }] : [];
              }
              assert.equal(actor, "alice");
              assert.equal(tenant, "team-1");
              return role ? [{ role, name: "Team" }] : [];
            },
          };
        },
      },
    },
  );
  const alice = agentActorForTurn(
    { scheduledAutomation: true },
    { actorUserId: "alice" },
    false,
  );
  const run = (actor) => assertAppToolAccess({}, "team-1", actor);
  await run(alice);
  role = "editor";
  await run(alice);
  role = "viewer";
  await assert.rejects(run(alice), { status: 403 });
  role = null;
  await assert.rejects(run(alice), { status: 403 });
  await assert.rejects(run(undefined), { status: 401 });
  await assert.rejects(run({ kind: "member", userId: "team-1" }), {
    status: 401,
  });
  await assertAppToolAccess({}, "alice", alice);
  await assertAppToolAccess({}, "alice");
  await run({ kind: "automation" });
  active = false;
  await assert.rejects(run({ kind: "automation" }), /unavailable/);
});
