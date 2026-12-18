import { routeAgentRequest } from "agents";
import { AiConsentRequiredError } from "@liaoran/shared";
import { getPreferredLocale } from "@liaoran/shared/locales";
import { landingPaths } from "@liaoran/shared/locales/landing";
import { HTTPException } from "hono/http-exception";
import type { Context, Next } from "hono";
import { Hono } from "hono";
import { isAgentRuntimePath } from "./lib/agent-runtime-path";
import { UnauthenticatedError, getAuthedUser, resolveAuth } from "./lib/auth";
import { corsMiddleware } from "./lib/cors";
import { checkConfiguredModels } from "./lib/ai-provider/health";
import { syncConfiguredModelPrices } from "./lib/ai-provider/pricing/store";
import { reconcileDueSubscriptions } from "./lib/billing/reconcile-subscriptions";
import { syncSandboxPrices } from "./lib/billing/sandbox-prices";
import { pruneAuthRateLimits } from "./lib/auth-rate-limit";

import { getTenantDb } from "./db";
import { emailAdmins } from "./lib/admin-alerts";
import { log } from "./lib/log";
import { runMaintenance } from "./lib/maintenance";
import { instrumentPostgresForSqlLog } from "./lib/sql-log";
import { agentsRouter } from "./routes/agents";
import { aiRouter } from "./routes/ai";
import { authRouter } from "./routes/auth";
import { backofficeRouter } from "./routes/backoffice";
import { billingRouter } from "./routes/billing";
import { meRouter } from "./routes/me";
import { mobileRouter } from "./routes/mobile";
import { notificationsRouter } from "./routes/notifications";
import { sandboxRouter } from "./routes/sandbox";
import { syncRouter } from "./routes/sync";
import { tasksRouter } from "./routes/tasks";
import { usersRouter } from "./routes/users";
import { privacyRouter } from "./routes/privacy";
import { legalRouter } from "./routes/legal";
import { processAccountDeletions } from "./services/account-deletion";
import { BackofficeHttpError } from "./lib/backoffice/admin";
import { DeletedAccountError } from "./db/postgres";
import { workspaceRouter } from "./routes/workspace";
import { workspaceSharesRouter } from "./routes/workspace-shares";
import { organizationsRouter } from "./routes/organizations";
import { processOrganizationDeletions } from "./services/organization";
import { assertTenantRequestAllowed, assertTenantWritable, resolveTenantContext, TenantAccessError, tenantContextForUser } from "./lib/tenant-context";
import * as agentTaskService from "./services/agent-task";

export { LiaoranTaskAgent } from "./agent/liaoran-task-agent";
export { UserWorkspace } from "./agent/user-workspace";
export { UserData } from "./user-data";

export { SandboxBackupGateway } from "./agent/sandbox/backup-gateway";

export { LiaoranSubAgent } from "./agent/liaoran-sub-agent";

export { Sandbox } from "./agent/sandbox/do";

const app = new Hono<{ Bindings: Env }>();
const CROSS_ORIGIN_ISOLATION_HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
} as const;

function routeSegments(pathname: string, resource: string) {
  const prefix = `/api/${resource}`;
  if (pathname === prefix) return [];
  if (!pathname.startsWith(`${prefix}/`)) return null;
  return pathname.slice(prefix.length + 1).split("/");
}

function blockLocalFirstEntityRoutes(
  resource: string,
  blockedSegments: readonly string[] = [],
) {
  return async (c: Context, next: Next) => {
    const segments = routeSegments(new URL(c.req.url).pathname, resource);
    if (
      segments &&
      (segments.length <= 1 || blockedSegments.includes(segments[0]))
    ) {
      return c.json({ error: "Not found" }, 404);
    }
    return next();
  };
}

app.onError((err, c) => {
  if (err instanceof TenantAccessError) return err.getResponse();
  if (err instanceof DeletedAccountError)
    return c.json({ error: err.message }, 401);
  if (err instanceof BackofficeHttpError)
    return c.json({ error: err.message }, err.status);
  if (err instanceof HTTPException)
    return c.json({ error: err.message }, err.status);
  if (err instanceof AiConsentRequiredError)
    return c.json({ error: err.message, code: "ai_consent_required" }, 403);
  const url = new URL(c.req.url);
  log.error("worker", "unhandled error", err, {
    path: url.pathname,
    method: c.req.method,
  });
  return c.json({ error: "Internal server error" }, 500);
});

app.use("*", corsMiddleware);

app.use("*", async (c, next) => {
  instrumentPostgresForSqlLog(c.env);
  return next();
});

app.get("/health", (c) =>
  c.json({ ok: true, source: "worker", ts: Date.now() }),
);

app.get("/api/app-config", (c) => c.json({ isDev: c.env.IS_DEV === "1" }));

app.get("/", async (c) => {
  const locale = getPreferredLocale(c.req.header("Accept-Language"));
  const url = new URL(landingPaths[locale], c.req.url);
  const response = await fetchIsolatedAsset(c.env, new Request(url, c.req.raw));
  response.headers.append("Vary", "Accept-Language");
  response.headers.set("Content-Language", locale);
  return response;
});

app.route("/", authRouter);
app.route("/", meRouter);
app.route("/s", workspaceSharesRouter);
app.route("/api", organizationsRouter);

app.route("/api/ai", aiRouter);
app.route("/api/backoffice", backofficeRouter);
app.route("/api/billing", billingRouter);
app.route("/api/users", usersRouter);
app.route("/api/account", privacyRouter);
app.route("/legal", legalRouter);
app.route("/api/workspace", workspaceRouter);
app.route("/api/agents", agentsRouter);
app.route("/api/mobile", mobileRouter);
app.route("/api/sync", syncRouter);
app.route("/api/notifications", notificationsRouter);
app.route("/api/sandbox", sandboxRouter);
const blockLocalFirstTaskEntityRoutes = blockLocalFirstEntityRoutes("tasks", [
  "query",
  "capture",
]);
app.use("/api/tasks", blockLocalFirstTaskEntityRoutes);
app.use("/api/tasks/*", blockLocalFirstTaskEntityRoutes);
app.route("/api/tasks", tasksRouter);

app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

const TASK_AGENT_PATH = /^\/agents\/liaoran-task-agent\/([^/]+)/;
const USER_WORKSPACE_PATH = /^\/agents\/user-workspace\/([^/]+)(?:\/([^/]+))?/;
app.all("/agents/*", async (c) => {
  const pathname = new URL(c.req.url).pathname;
  if (!isAgentRuntimePath(pathname)) {
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      return c.text("Not found", 404);
    }
    return fetchSpaIndex(c);
  }

  const match = TASK_AGENT_PATH.exec(pathname);
  const workspaceMatch = USER_WORKSPACE_PATH.exec(pathname);
  if (!match && !workspaceMatch) return c.text("Not found", 404);
  if (match) {
    const agentTaskId = match[1];

    const queryToken = new URL(c.req.url).searchParams.get("token");
    let authHeaders = c.req.raw.headers;
    if (queryToken && !c.req.raw.headers.get("authorization")) {
      authHeaders = new Headers(c.req.raw.headers);
      authHeaders.set("Authorization", `Bearer ${queryToken}`);
    }
    let exists = false;
    try {
      const auth = await resolveAuth(c.env, authHeaders);
      const context = await resolveTenantContext(c.env, new Request(c.req.raw, { headers: authHeaders }), auth.user);
      assertTenantRequestAllowed(context, c.req.raw);
      const db = await getTenantDb(context.tenantId, c.env);
      exists = !!(await agentTaskService.getAgentTask(db, agentTaskId));
    } catch (e) {
      if (e instanceof UnauthenticatedError) {
        return c.json({ error: e.message }, 401);
      }
      throw e;
    }
    if (!exists) return c.text("agent_task not found", 404);
  }

  const workspaceCallback = workspaceMatch &&
    pathname === `/agents/user-workspace/${workspaceMatch[1]}/callback` &&
    c.req.method === "GET" && !c.req.header("upgrade");
  if (workspaceMatch && !workspaceCallback) {
    let userId: string;
    try {
      userId = decodeURIComponent(workspaceMatch[1] ?? "");
    } catch {
      return c.text("Not found", 404);
    }
    try {
      const user = await getAuthedUser(c.env, c.req.raw.headers);
      assertTenantWritable(await tenantContextForUser(c.env.HYPERDRIVE, user, userId));
    } catch (e) {
      if (e instanceof UnauthenticatedError) {
        return c.json({ error: e.message }, 401);
      }
      throw e;
    }
  }
  const res = await routeAgentRequest(c.req.raw, c.env);
  return res ?? c.text("Not found", 404);
});

app.all("*", (c) => fetchIsolatedAsset(c.env, c.req.raw));

function fetchSpaIndex(c: { req: { url: string; raw: Request }; env: Env }) {
  const url = new URL(c.req.url);
  url.pathname = "/index.html";
  url.search = "";
  return fetchIsolatedAsset(c.env, new Request(url, c.req.raw));
}

async function fetchIsolatedAsset(
  env: Env,
  request: Request,
): Promise<Response> {
  return withCrossOriginIsolationHeaders(await env.ASSETS.fetch(request));
}

export function withCrossOriginIsolationHeaders(response: Response): Response {
  const next = new Response(response.body, response);
  for (const [name, value] of Object.entries(CROSS_ORIGIN_ISOLATION_HEADERS)) {
    next.headers.set(name, value);
  }
  return next;
}

export { app };
export default {
  fetch: app.fetch,
  async scheduled(_controller, env) {
    await runMaintenance(
      {
        "auth-rate-limits": pruneAuthRateLimits(env.HYPERDRIVE),
        "account-deletions": processAccountDeletions(env),
        "organization-deletions": processOrganizationDeletions(env),
        "subscription-reconciliation": reconcileDueSubscriptions(env),
        "model-prices": env.AI_PROVIDER?.trim()
          ? syncConfiguredModelPrices(env)
          : null,
        "model-health": env.AI_PROVIDER?.trim()
          ? checkConfiguredModels(env)
          : null,
        "sandbox-prices": syncSandboxPrices(env),
      },
      (subject, details) =>
        emailAdmins(env, subject, [
          ...details,
          "This email repeats every hour until the run succeeds.",
        ]),
    );
  },
} satisfies ExportedHandler<Env>;

export { WorkspaceProxy, WorkspaceServiceProxy } from "@cloudflare/computer";
