import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { and, eq, isNull } from "drizzle-orm";
import { createGlobalDb, getTenantDb } from "../db";
import * as globalSchema from "../db/schema/global";
import { broadcastToUser } from "../lib/broadcast";
import { trustedOriginMiddleware } from "../lib/cors";
import { type RouteEnv, withAuthedTenantDb, withAuthedUser } from "../lib/with-auth";
import * as userService from "../services/user";
import {
  parseUserLanguagePreference,
  setUserLanguagePreference,
} from "../services/user-language-preference";

export const usersRouter = new Hono<{ Bindings: RouteEnv }>();

usersRouter.get("/me", (c) =>
  withAuthedUser(c, async (user) => {
    const globalDb = createGlobalDb(c.env.HYPERDRIVE, { schema: globalSchema });
    const row = await userService.getCurrentUser(globalDb, user.id);
    if (!row) return c.json({ error: "user not found" }, 404);
    return c.json(row);
  }),
);

usersRouter.patch("/me", trustedOriginMiddleware, bodyLimit({ maxSize: 2048 }), (c) =>
  withAuthedUser(c, async (actor) => {
    const { user, tenantIds } = await userService.updateCurrentUserProfile(
      c.env.HYPERDRIVE, actor.id, await c.req.json().catch(() => null),
    );
    c.executionCtx.waitUntil(Promise.all(tenantIds.map((tenantId) =>
      broadcastToUser(c.env.UserData, tenantId, { type: "user.updated", userId: actor.id }),
    )));
    return c.json(user);
  }),
);

usersRouter.put("/me/preferences/language", (c) =>
  withAuthedUser(c, async (user) => {
    const db = await getTenantDb(user.id, c.env);
    const body = await c.req
      .json<{ locale?: unknown }>()
      .catch(() => ({ locale: undefined }));
    const locale = parseUserLanguagePreference(body.locale);
    if (!locale) {
      return c.json({ error: "unsupported locale" }, 400);
    }
    await setUserLanguagePreference(db, locale);
    return c.json({ locale });
  }),
);

usersRouter.get("/", (c) =>
  withAuthedTenantDb(c, async (user, db, space) => {
    const globalDb = createGlobalDb(c.env.HYPERDRIVE, { schema: globalSchema });
    if (space.kind === "organization") {
      const members = await globalDb
        .select({
          id: globalSchema.user.id,
          email: globalSchema.user.email,
          name: globalSchema.user.name,
          createdAt: globalSchema.user.createdAt,
          avatarUrl: globalSchema.user.image,
        })
        .from(globalSchema.organizationMembers)
        .innerJoin(globalSchema.user, eq(globalSchema.user.id, globalSchema.organizationMembers.userId))
        .where(and(
          eq(globalSchema.organizationMembers.organizationId, db.userId),
          eq(globalSchema.user.kind, "person"),
          isNull(globalSchema.user.deletionRequestedAt),
          isNull(globalSchema.user.deletedAt),
        ));
      return c.json(members.map((member) => ({ ...member, email: member.email ?? "", isAdmin: false, isBot: false })));
    }
    const row = await userService.getCurrentUser(globalDb, user.id);
    return c.json(row ? [row] : []);
  }),
);
