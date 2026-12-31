import {
  APP_CALLBACK_PARAM,
  APP_CALLBACK_PATH,
  NATIVE_APP_CALLBACK,
} from "@liaoran/shared/agent/composio";
import { getAgentByName } from "agents";
import { Hono } from "hono";
import { z } from "zod";
import type { UserWorkspace } from "../agent/user-workspace";
import {
  BillingLimitError,
  billingLimitErrorToHttpResponse,
} from "../lib/billing/errors";
import { assertCanUseBillingFeature } from "../lib/billing/plan-features";
import { COMPOSIO_LOGO_BASE, composioApiKey } from "../lib/composio";
import { log } from "../lib/log";
import {
  isDevHttpOrigin,
  originOf,
  trustedFrontendOrigins,
} from "../lib/origin";
import { assertTenantOwner } from "../lib/tenant-context";
import {
  type RouteCtx,
  type RouteEnv,
  withAuthedTenantDb,
} from "../lib/with-auth";

const slugPattern = /^[a-zA-Z0-9_-]{1,128}$/;
const querySchema = z.object({
  search: z.string().trim().max(200).optional(),
  cursor: z.string().max(1024).optional(),
  category: z.string().max(128).optional(),
  connected: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => value === "true"),
});

function withApps(
  c: RouteCtx,
  action: (
    workspace: DurableObjectStub<UserWorkspace>,
    query: z.infer<typeof querySchema>,
    canManage: boolean,
  ) => Promise<Response>,
) {
  return withAuthedTenantDb(c, async (_, db, context) => {
    if (c.req.method !== "GET" && c.req.method !== "HEAD")
      assertTenantOwner(context);
    const query = querySchema.safeParse(c.req.query());
    if (
      !query.success ||
      Object.values(c.req.param()).some((value) => !slugPattern.test(value))
    )
      return c.json({ error: "Invalid app request." }, 400);
    c.header("Cache-Control", "private, no-store");
    if (!composioApiKey(c.env)) {
      if (c.req.method === "GET" && !c.req.param("slug"))
        return c.json({
          configured: false,
          items: [],
          categories: [],
          nextCursor: null,
        });
      return c.json({ error: "Apps are unavailable." }, 503);
    }
    try {
      if (c.req.method === "POST") {
        await assertCanUseBillingFeature({
          env: c.env,
          postgres: c.env.HYPERDRIVE,
          userId: db.userId,
          feature: "mcpAccess",
        });
      }
      const workspace = await getAgentByName<Env, UserWorkspace>(
        c.env.UserWorkspace,
        db.userId,
      );
      return await action(workspace, query.data, context.role === "owner");
    } catch (error) {
      if (error instanceof BillingLimitError) {
        const response = billingLimitErrorToHttpResponse(error);
        return c.json(response.body, response.status);
      }
      log.warn("Apps", "App request failed", {
        method: c.req.method,
        slug: c.req.param("slug"),
      });
      return c.json(
        { error: "App service unavailable. Please try again." },
        502,
      );
    }
  });
}

function appCallbackUrl(c: RouteCtx) {
  const env = c.env as RouteEnv & { BETTER_AUTH_TRUSTED_ORIGINS?: string };
  const base = originOf(env.BETTER_AUTH_URL) ?? new URL(c.req.url).origin;
  const origin = c.req.header("Origin") ?? base;
  if (origin === "liaoran://") {
    const api = env.IS_DEV === "1" ? new URL(c.req.url).origin : base;
    return `${api}/api/ai/apps/callback/native`;
  }
  if (originOf(origin) !== origin) return null;
  if (
    origin !== base &&
    !trustedFrontendOrigins(env.BETTER_AUTH_TRUSTED_ORIGINS).includes(origin) &&
    !(env.IS_DEV === "1" && isDevHttpOrigin(origin))
  )
    return null;
  const callback = new URL(APP_CALLBACK_PATH, origin);
  callback.searchParams.set(APP_CALLBACK_PARAM, "1");
  return callback.href;
}

export const appsRouter = new Hono<{ Bindings: RouteEnv }>();

appsRouter.get("/callback/native", (c) => {
  c.header("Cache-Control", "no-store");
  c.header("Referrer-Policy", "no-referrer");
  return c.redirect(NATIVE_APP_CALLBACK);
});

appsRouter.get("/", (c) =>
  withApps(c, async (workspace, query, canManage) => {
    const page = await workspace.appDirectory(query);
    if (!canManage) {
      for (const app of page.items) app.accountId = null;
    }
    return c.json(page);
  }),
);

appsRouter.get("/:slug/actions", (c) =>
  withApps(c, async (workspace, query) =>
    c.json(await workspace.appActions(c.req.param("slug"), query)),
  ),
);

appsRouter.get("/icons/:file", async (c) => {
  const key = /^([\w-]{1,128})\.svg$/.exec(c.req.param("file"))?.[1];
  if (!key) return c.notFound();
  const icon = await fetch(COMPOSIO_LOGO_BASE + key, {
    redirect: "manual",
    signal: AbortSignal.timeout(5_000),
    cf: { cacheEverything: true },
  }).catch(() => null);
  if (icon?.status === 404) return c.notFound();
  if (
    icon?.status !== 200 ||
    !/^image\/svg\+xml(?:;|$)/i.test(icon.headers.get("Content-Type") ?? "")
  )
    return c.body(null, 502, { "Cache-Control": "no-store" });
  return new Response(icon.body, {
    headers: {
      "Content-Type": "image/svg+xml",
      "Cache-Control": "public, max-age=86400",
      "Cross-Origin-Resource-Policy": "cross-origin",
      "Content-Security-Policy":
        "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

appsRouter.post("/:slug/connect", (c) =>
  withApps(c, async (workspace) => {
    const callbackUrl = appCallbackUrl(c);
    if (!callbackUrl) return c.json({ error: "Untrusted app origin." }, 403);
    const link = await workspace.connectApp(c.req.param("slug"), callbackUrl);
    return link
      ? c.json(link)
      : c.json({ error: "This app cannot be connected." }, 409);
  }),
);

appsRouter.delete("/:slug/connections/:accountId", (c) =>
  withApps(c, async (workspace) => {
    const ok = await workspace.disconnectApp(
      c.req.param("slug"),
      c.req.param("accountId"),
    );
    return ok
      ? c.json({ ok })
      : c.json({ error: "App connection not found." }, 404);
  }),
);
