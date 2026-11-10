import { Hono } from "hono";
import { sweepUserSandboxes } from "../agent/sandbox/gc";
import {
  destroySandbox,
  getUserSandbox,
  purgeSandbox,
  sandboxKeyForUser,
  sandboxRunState,
} from "../agent/sandbox/provision";
import { dropBackup, getSandboxRow } from "../agent/sandbox/registry";
import { snapshotSandbox } from "../agent/sandbox/snapshot";
import { ensureWorkbenchReady } from "../agent/sandbox/tool-deps";
import type { TenantDb } from "../db";
import {
  BillingLimitError,
  billingLimitErrorToHttpResponse,
} from "../lib/billing/errors";
import { assertCanUseBillingFeature } from "../lib/billing/plan-features";
import { log } from "../lib/log";
import {
  type RouteCtx,
  type RouteEnv,
  withAuthedTenantDb,
} from "../lib/with-auth";

export const sandboxRouter = new Hono<{ Bindings: RouteEnv }>();

async function assertSandboxPlanFeature(
  c: RouteCtx,
  userId: string,
): Promise<Response | null> {
  try {
    await assertCanUseBillingFeature({
      env: c.env,
      postgres: c.env.HYPERDRIVE,
      userId,
      feature: "sandbox",
    });
    return null;
  } catch (error) {
    if (error instanceof BillingLimitError) {
      const r = billingLimitErrorToHttpResponse(error);
      return c.json(r.body, r.status);
    }
    throw error;
  }
}

type SandboxHandler = (
  c: RouteCtx,
  user: { id: string },
  db: TenantDb,
  sandboxKey: string,
) => Promise<Response>;

function route(handler: SandboxHandler, opts: { revives: boolean }) {
  return (c: RouteCtx) =>
    withAuthedTenantDb(c, async (user, db) => {
      if (opts.revives) {
        const blocked = await assertSandboxPlanFeature(c, user.id);
        if (blocked) return blocked;
      }
      return handler(c, user, db, await sandboxKeyForUser(user.id));
    });
}

const ready = (c: RouteCtx, user: { id: string }, db: TenantDb) =>
  ensureWorkbenchReady({ env: c.env, db, userId: user.id });

sandboxRouter.get(
  "/",
  route(
    async (c, user, db, sandboxKey) => {
      c.executionCtx.waitUntil(sweepUserSandboxes(c.env, db, user.id));
      const row = await getSandboxRow(db, sandboxKey);
      return c.json({
        status: row ? await sandboxRunState(c.env, sandboxKey) : "none",
        hasSnapshot: !!row?.backupJson,
        lastUsedAt: row?.lastUsedAt ?? null,
      });
    },
    { revives: false },
  ),
);

sandboxRouter.post(
  "/stop",
  route(
    async (c, _user, _db, sandboxKey) => {
      c.executionCtx.waitUntil(
        getUserSandbox(c.env, sandboxKey)
          .stop()
          .catch((error) =>
            log.error("sandbox", "stop failed", error, { sandboxKey }),
          ),
      );
      return c.json({ ok: true }, 202);
    },
    { revives: false },
  ),
);

sandboxRouter.post(
  "/restart",
  route(
    async (c, user, db, sandboxKey) => {
      if ((await sandboxRunState(c.env, sandboxKey)) === "stopping")
        return c.json(
          { error: "the sandbox is stopping", code: "sandbox_stopping" },
          409,
        );
      await dropBackup(c.env, db, sandboxKey);
      await destroySandbox(c.env, db, sandboxKey);
      await ready(c, user, db);
      return c.json({ ok: true });
    },
    { revives: true },
  ),
);

sandboxRouter.get(
  "/terminal",
  route(
    async (c, user, db, sandboxKey) =>
      (await ready(c, user, db)).fetch(c.req.raw),
    { revives: true },
  ),
);

sandboxRouter.post(
  "/snapshot",
  route(
    async (c, _user, db, sandboxKey) => {
      await snapshotSandbox(c.env, db, sandboxKey);
      return c.json({ ok: true });
    },
    { revives: false },
  ),
);

sandboxRouter.delete(
  "/",
  route(
    async (c, _user, db, sandboxKey) => {
      await purgeSandbox(c.env, db, sandboxKey);
      return c.json({ ok: true });
    },
    { revives: false },
  ),
);
