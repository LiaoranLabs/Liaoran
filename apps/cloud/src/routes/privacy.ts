import {
  AccountDeletionInputSchema,
  ContentReportInputSchema,
  DAY_MS,
} from "@liaoran/shared";
import { zValidator } from "@hono/zod-validator";
import { and, eq, gte, isNotNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createGlobalDb, getTenantDb } from "../db";
import * as global from "../db/schema/global";
import * as tenant from "../db/schema/tenant";
import {
  accountDeletionInfo,
  requestAccountDeletion,
} from "../services/account-deletion";
import { withAuthedUser } from "../lib/with-auth";
import { requestedTenantId, tenantContextForUser } from "../lib/tenant-context";
import { trustedOriginMiddleware } from "../lib/cors";

export const privacyRouter = new Hono<{ Bindings: Env }>();
privacyRouter.use("*", bodyLimit({ maxSize: 128 * 1024 }));

privacyRouter.use("*", trustedOriginMiddleware);

privacyRouter.get("/deletion", (c) =>
  withAuthedUser(c, async (user) =>
    c.json(await accountDeletionInfo(c.env, user.id)),
  ),
);
privacyRouter.post(
  "/deletion",
  zValidator("json", AccountDeletionInputSchema),
  (c) =>
    withAuthedUser(c, async (user) => {
      await requestAccountDeletion(
        c.env,
        user.id,
        c.req.valid("json").appleAuthorizationCode,
      );
      return c.json({ accepted: true }, 202);
    }),
);

privacyRouter.post(
  "/reports",
  zValidator("json", ContentReportInputSchema),
  (c) =>
    withAuthedUser(c, async (user) => {
      const input = c.req.valid("json");
      const context = await tenantContextForUser(
        c.env.HYPERDRIVE,
        user,
        input.spaceId ?? requestedTenantId(c.req.raw) ?? user.id,
      );
      const db = await getTenantDb(context.tenantId, c.env);
      let content: string;
      let agentTaskId = input.agentTaskId;
      if (input.commentId) {
        const [row] = await db
          .select({
            text: tenant.comments.text,
            agentTaskId: tenant.comments.agentTaskId,
          })
          .from(tenant.comments)
          .innerJoin(
            tenant.agents,
            eq(tenant.agents.id, tenant.comments.userId),
          )
          .where(
            and(
              eq(tenant.comments.id, input.commentId),
              isNotNull(tenant.agents.botConfig),
            ),
          )
          .limit(1);
        if (!row) return c.json({ error: "AI comment not found" }, 404);
        content = row.text;
        agentTaskId = row.agentTaskId ?? undefined;
      } else {
        const [run] = await db
          .select()
          .from(tenant.agentTasks)
          .where(eq(tenant.agentTasks.id, input.agentTaskId!))
          .limit(1);
        if (!run) return c.json({ error: "AI run not found" }, 404);
        content =
          input.content ?? run.runSummary ?? run.summary ?? run.logs ?? "";
      }
      const globalDb = createGlobalDb(c.env.HYPERDRIVE);
      const [usage] = await globalDb
        .select({ count: sql<number>`count(*)::int` })
        .from(global.contentReports)
        .where(
          and(
            eq(global.contentReports.userId, user.id),
            gte(global.contentReports.createdAt, new Date(Date.now() - DAY_MS)),
          ),
        );
      if (usage.count >= 20)
        return c.json({ error: "Daily report limit reached" }, 429);
      const id = crypto.randomUUID();
      await globalDb.insert(global.contentReports).values({
        id,
        userId: user.id,
        commentId: input.commentId,
        agentTaskId,
        reason: input.reason,
        details: input.details,
        content: content.slice(0, 100_000),
        createdAt: new Date(),
      });
      return c.json({ id, received: true }, 201);
    }),
);
