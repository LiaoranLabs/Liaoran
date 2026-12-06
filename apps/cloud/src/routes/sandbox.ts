import { Hono } from "hono";
import { z } from "zod";
import { sweepUserSandboxes } from "../agent/sandbox/gc";
import {
  destroySandbox,
  getUserSandbox,
  isSandboxStopping,
  purgeSandbox,
  isSandboxNotReady,
  sandboxKeyForUser,
  sandboxRunState,
} from "../agent/sandbox/provision";
import { getSandboxRow } from "../agent/sandbox/registry";
import { snapshotSandbox } from "../agent/sandbox/snapshot";
import { ensureWorkbenchReady } from "../agent/sandbox/tool-deps";
import type { TenantDb } from "../db";
import {
  asBillingLimitError,
  billingLimitErrorToHttpResponse,
} from "../lib/billing/errors";
import { assertCanUseBillingFeature } from "../lib/billing/plan-features";
import { log } from "../lib/log";
import { ACTOR_USER_ID_HEADER, assertTenantWritable } from "../lib/tenant-context";
import {
  type RouteCtx,
  type RouteEnv,
  withAuthedTenantDb,
} from "../lib/with-auth";

export const sandboxRouter = new Hono<{ Bindings: RouteEnv }>();

type SandboxHandler = (
  c: RouteCtx,
  user: { id: string },
  db: TenantDb,
  sandboxKey: string,
) => Promise<Response>;

function sandboxStopping(c: RouteCtx) {
  return c.json(
    { error: "the sandbox is stopping", code: "sandbox_stopping" },
    409,
  );
}

function jobIdParam(c: RouteCtx) {
  const parsed = z.uuid().safeParse(c.req.param("jobId"));
  return parsed.success ? parsed.data : null;
}

function jobNotFound(c: RouteCtx) {
  return c.json({ error: "Sandbox job not found" }, 404);
}

function route(handler: SandboxHandler, opts: { revives: boolean; writable?: boolean }) {
  return (c: RouteCtx) =>
    withAuthedTenantDb(c, async (user, db, space) => {
      try {
        if (opts.revives || opts.writable) assertTenantWritable(space);
        if (opts.revives) {
          await assertCanUseBillingFeature({
            env: c.env,
            postgres: c.env.HYPERDRIVE,
            userId: db.userId,
            feature: "sandbox",
          });
        }
        return await handler(c, user, db, await sandboxKeyForUser(db.userId));
      } catch (error) {
        if (isSandboxStopping(error)) return sandboxStopping(c);
        if (isSandboxNotReady(error))
          return c.json(
            { error: "the sandbox workspace is not ready", code: "sandbox_not_ready" },
            503,
          );
        const billing = asBillingLimitError(error);
        if (!billing) throw error;
        const response = billingLimitErrorToHttpResponse(billing);
        return c.json(response.body, response.status);
      }
    });
}

const ready = (c: RouteCtx, user: { id: string }, db: TenantDb) =>
  ensureWorkbenchReady({ env: c.env, db, userId: db.userId });

sandboxRouter.get(
  "/",
  route(
    async (c, user, db, sandboxKey) => {
      c.executionCtx.waitUntil(sweepUserSandboxes(c.env, db, db.userId));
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

sandboxRouter.get(
  "/jobs",
  route(
    async (c, _user, _db, sandboxKey) => {
      c.header("Cache-Control", "no-store");
      return c.json(await getUserSandbox(c.env, sandboxKey).listSandboxCommandJobs());
    },
    { revives: false, writable: true },
  ),
);

sandboxRouter.get(
  "/jobs/:jobId",
  route(
    async (c, _user, _db, sandboxKey) => {
      const jobId = jobIdParam(c);
      const output = jobId && await getUserSandbox(c.env, sandboxKey).sandboxCommandJobOutput(jobId);
      if (!output) return jobNotFound(c);
      c.header("Cache-Control", "no-store");
      return c.json(output);
    },
    { revives: false, writable: true },
  ),
);

sandboxRouter.post(
  "/jobs/:jobId/stop",
  route(
    async (c, _user, _db, sandboxKey) => {
      const jobId = jobIdParam(c);
      const job = jobId && await getUserSandbox(c.env, sandboxKey).stopSandboxCommandJob(jobId);
      if (!job) return jobNotFound(c);
      return c.json(job, job.status === "stopping" ? 202 : 200);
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
        return sandboxStopping(c);
      await destroySandbox(c.env, sandboxKey);
      await ready(c, user, db);
      return c.json({ ok: true });
    },
    { revives: true },
  ),
);

sandboxRouter.get(
  "/terminal",
  route(
    async (c, user, db, sandboxKey) => {
      const headers = new Headers(c.req.raw.headers);
      headers.set(ACTOR_USER_ID_HEADER, user.id);
      return (await ready(c, user, db)).fetch(new Request(c.req.raw, { headers }));
    },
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
