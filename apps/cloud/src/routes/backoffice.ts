import {
  BackofficeDeleteAccountRequestSchema,
  BackofficeReportsQuerySchema,
  BackofficeScheduleActionRequestSchema,
  BackofficeSchedulesQuerySchema,
  BackofficeSetPlanRequestSchema,
  BackofficeUserListQuerySchema,
} from "@liaoran/shared";
import { WORKSPACE_ROOT } from "@liaoran/shared/files/workspace-display";
import { getAgentByName } from "agents";
import { desc, eq } from "drizzle-orm";
import type { Context } from "hono";
import { Hono } from "hono";
import type { PostgresBinding } from "../db";

import { purgeSandbox } from "../agent/sandbox/provision";
import { listSandboxes } from "../agent/sandbox/registry";
import { WORKSPACE_RESET_AFTER_WIPE } from "../agent/user-workspace";
import { isTenantAvailable } from "../lib/account-state";
import {
  BackofficeHttpError,
  requireBackofficeAdmin,
  type BackofficeAdmin,
} from "../lib/backoffice/admin";
import {
  getBackofficeUserDetail,
  listBackofficeUsers,
  setBackofficeUserPlanOverride,
} from "../lib/backoffice/service";
import {
  getBackofficeSchedules,
  requestBackofficeScheduleAction,
} from "../lib/backoffice/schedules";
import { refreshWorkspaceUsageSnapshotForUser } from "../lib/billing/usage-periods";
import { broadcastToUser } from "../lib/broadcast";
import { errorMessage, log } from "../lib/log";
import { getWorkLoopStatus, syncWorkLoopTask } from "../services/onboarding";
import { getUserLanguagePreference } from "../services/user-language-preference";
import {
  expediteAccountDeletion,
  processAccountDeletion,
} from "../services/account-deletion";
import { trustedOriginMiddleware } from "../lib/cors";

import { createGlobalDb, getTenantDb } from "../db";
import { contentReports, user } from "../db/schema/global";

type BackofficeBindings = { Bindings: Env };
type BackofficeContext = Context<BackofficeBindings>;

export const backofficeRouter = new Hono<BackofficeBindings>();

async function parseOr422<T>(
  c: BackofficeContext,
  fn: () => T | Promise<T>,
): Promise<T | Response> {
  try {
    return await fn();
  } catch (error) {
    if (
      error instanceof SyntaxError ||
      (error && typeof error === "object" && "issues" in error)
    ) {
      return c.json({ error: "Invalid backoffice request" }, 422);
    }
    throw error;
  }
}

function isResponse(value: unknown): value is Response {
  return value instanceof Response;
}

function withBackofficeAdmin(
  handler: (c: BackofficeContext, actor: BackofficeAdmin) => Promise<Response>,
) {
  return async (c: BackofficeContext) => {
    try {
      const actor = await requireBackofficeAdmin(c.env, c.req.raw.headers);
      return await handler(c, actor);
    } catch (error) {
      if (error instanceof BackofficeHttpError) {
        return c.json({ error: error.message }, error.status);
      }
      throw error;
    }
  };
}

function postgres(c: BackofficeContext): PostgresBinding {
  return c.env.HYPERDRIVE;
}

function withScheduleAdmin(
  handler: (c: BackofficeContext, actor: BackofficeAdmin) => Promise<Response>,
) {
  const authorized = withBackofficeAdmin(handler);
  return (c: BackofficeContext) => {
    c.header("Cache-Control", "no-store");
    return authorized(c);
  };
}

function requiredParam(c: BackofficeContext, name: string): string {
  const value = c.req.param(name);
  if (!value) throw new BackofficeHttpError(404, "backoffice route not found");
  return value;
}

backofficeRouter.get(
  "/me",
  withBackofficeAdmin(async (c, actor) =>
    c.json({ admin: true, email: actor.email }),
  ),
);

backofficeRouter.get(
  "/users",
  withBackofficeAdmin(async (c) => {
    const query = await parseOr422(c, () =>
      BackofficeUserListQuerySchema.parse(c.req.query()),
    );
    if (isResponse(query)) return query;

    return c.json(
      await listBackofficeUsers({
        postgres: postgres(c),
        env: c.env,
        query,
      }),
    );
  }),
);

backofficeRouter.get(
  "/users/:userId/schedules",
  withScheduleAdmin(async (c) => {
    const query = await parseOr422(c, () =>
      BackofficeSchedulesQuerySchema.parse(c.req.query()),
    );
    if (isResponse(query)) return query;
    return c.json(
      await getBackofficeSchedules({
        env: c.env,
        userId: requiredParam(c, "userId"),
        query,
      }),
    );
  }),
);

backofficeRouter.post(
  "/users/:userId/schedules/actions",
  withScheduleAdmin(async (c, actor) => {
    const body = await parseOr422(c, async () =>
      BackofficeScheduleActionRequestSchema.parse(await c.req.json()),
    );
    if (isResponse(body)) return body;
    const userId = requiredParam(c, "userId");
    const audit = { actorId: actor.userId, userId, action: body.action };
    try {
      const result = await requestBackofficeScheduleAction({
        env: c.env,
        userId,
        action: body.action,
      });
      log.info("backoffice", "scheduler action accepted", audit);
      return c.json(result);
    } catch (error) {
      log.warn("backoffice", "scheduler action failed", {
        ...audit,
        error: errorMessage(error),
      });
      if (error instanceof BackofficeHttpError) throw error;
      return c.json({ error: "Scheduler action unavailable" }, 503);
    }
  }),
);

backofficeRouter.get(
  "/users/:userId",
  withBackofficeAdmin(async (c) =>
    c.json(
      await getBackofficeUserDetail({
        postgres: postgres(c),
        env: c.env,
        userId: requiredParam(c, "userId"),
      }),
    ),
  ),
);

backofficeRouter.post(
  "/users/:userId/deletion",
  trustedOriginMiddleware,
  withBackofficeAdmin(async (c, actor) => {
    const body = await parseOr422(c, async () =>
      BackofficeDeleteAccountRequestSchema.parse(await c.req.json()),
    );
    if (isResponse(body)) return body;
    const userId = requiredParam(c, "userId");
    await expediteAccountDeletion(c.env, userId);
    const audit = { actorId: actor.userId, userId };
    log.info("backoffice", "early account deletion accepted", audit);
    c.executionCtx.waitUntil(
      processAccountDeletion(c.env, userId).catch((error) => {
        log.error(
          "backoffice",
          "early account deletion will retry",
          error,
          audit,
        );
      }),
    );
    return c.json({ accepted: true }, 202);
  }),
);

backofficeRouter.post(
  "/users/:userId/entitlement-override",
  withBackofficeAdmin(async (c) => {
    const body = await parseOr422(c, async () =>
      BackofficeSetPlanRequestSchema.parse(await c.req.json()),
    );
    if (isResponse(body)) return body;

    return c.json(
      await setBackofficeUserPlanOverride({
        postgres: postgres(c),
        env: c.env,
        userId: requiredParam(c, "userId"),
        plan: body.plan,
      }),
    );
  }),
);

backofficeRouter.get(
  "/users/:userId/sandboxes",
  withBackofficeAdmin(async (c) => {
    const db = await getTenantDb(requiredParam(c, "userId"), c.env, {
      allowDeletedTenant: true,
    });
    return c.json(
      (await listSandboxes(db)).map((sandbox) => ({
        sandboxKey: sandbox.sandboxKey,
        hasBackup: Boolean(sandbox.backupJson),
        createdAt: sandbox.createdAt,
        lastUsedAt: sandbox.lastUsedAt,
      })),
    );
  }),
);

backofficeRouter.delete(
  "/users/:userId/workspace",
  trustedOriginMiddleware,
  withBackofficeAdmin(async (c, actor) => {
    const userId = requiredParam(c, "userId");
    if (!(await isTenantAvailable(postgres(c), userId)))
      throw new BackofficeHttpError(404, "Account not found or unavailable");

    const workspace = await getAgentByName(c.env.UserWorkspace, userId);
    const { wipedAt } = await workspace.wipe({ restart: true });
    const audit = { actorId: actor.userId, userId };
    log.info("backoffice", "workspace deleted", audit);

    c.executionCtx.waitUntil(
      workspace.resetAfterWipe(wipedAt).catch((error) => {
        const message = errorMessage(error);
        if (message !== WORKSPACE_RESET_AFTER_WIPE)
          log.warn("backoffice", "workspace reset failed", {
            ...audit,
            error: message,
          });
      }),
    );

    await Promise.all([
      broadcastToUser(c.env.UserData, userId, {
        type: "workspace.files-changed",
        path: WORKSPACE_ROOT,
        changeType: "update",
        entryType: "directory",
      }),
      refreshWorkspaceUsageSnapshotForUser({
        env: c.env,
        userId,
        workspace: { getWorkspaceInfo: async () => ({ totalBytes: 0 }) },
        now: new Date(wipedAt),
      }).catch((error) => {
        log.warn("backoffice", "workspace usage snapshot failed", {
          ...audit,
          error: errorMessage(error),
        });
      }),
    ]);
    return c.json({ wiped: true });
  }),
);

backofficeRouter.delete(
  "/users/:userId/sandboxes/:sandboxKey",
  trustedOriginMiddleware,
  withBackofficeAdmin(async (c, actor) => {
    const userId = requiredParam(c, "userId");
    const sandboxKey = requiredParam(c, "sandboxKey");
    const db = await getTenantDb(userId, c.env);
    await purgeSandbox(c.env, db, sandboxKey);
    log.info("backoffice", "sandbox purged", {
      actorId: actor.userId,
      userId,
      sandboxKey,
    });
    return c.json({ purged: true });
  }),
);

async function withWorkLoop(
  c: BackofficeContext,
  run: typeof getWorkLoopStatus,
): Promise<Response> {
  const db = await getTenantDb(requiredParam(c, "userId"), c.env, {
    allowDeletedTenant: c.req.method === "GET",
  });
  const locale = (await getUserLanguagePreference(db))?.locale ?? "en";
  return c.json(await run(db, locale));
}

backofficeRouter.get(
  "/users/:userId/work-loop",
  withBackofficeAdmin((c) => withWorkLoop(c, getWorkLoopStatus)),
);

backofficeRouter.post(
  "/users/:userId/work-loop/sync",
  withBackofficeAdmin(async (c, actor) => {
    const response = await withWorkLoop(c, syncWorkLoopTask);
    log.info("backoffice", "work loop task synced", {
      actorId: actor.userId,
      userId: requiredParam(c, "userId"),
    });
    return response;
  }),
);

backofficeRouter.get(
  "/reports",
  withBackofficeAdmin(async (c) => {
    const query = await parseOr422(c, () =>
      BackofficeReportsQuerySchema.parse(c.req.query()),
    );
    if (isResponse(query)) return query;
    return c.json(
      await createGlobalDb(postgres(c))
        .select({
          id: contentReports.id,
          userId: contentReports.userId,
          userEmail: user.email,
          commentId: contentReports.commentId,
          agentTaskId: contentReports.agentTaskId,
          reason: contentReports.reason,
          details: contentReports.details,
          content: contentReports.content,
          status: contentReports.status,
          createdAt: contentReports.createdAt,
          reviewedAt: contentReports.reviewedAt,
        })
        .from(contentReports)
        .leftJoin(user, eq(user.id, contentReports.userId))
        .where(eq(contentReports.status, query.status))
        .orderBy(
          query.status === "open"
            ? contentReports.createdAt
            : desc(contentReports.reviewedAt),
        )
        .limit(100),
    );
  }),
);

backofficeRouter.post(
  "/reports/:id/review",
  trustedOriginMiddleware,
  withBackofficeAdmin(async (c, actor) => {
    const [row] = await createGlobalDb(postgres(c))
      .update(contentReports)
      .set({ status: "reviewed", reviewedAt: new Date() })
      .where(eq(contentReports.id, requiredParam(c, "id")))
      .returning({ id: contentReports.id });
    if (!row) return c.json({ error: "Report not found" }, 404);
    log.info("backoffice", "content report reviewed", {
      actorId: actor.userId,
      reportId: row.id,
    });
    return c.json(row);
  }),
);
