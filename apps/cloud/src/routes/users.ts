import { Hono } from "hono";
import { createGlobalDb } from "../db";
import * as globalSchema from "../db/schema/global";
import { type RouteEnv, withAuthedTenantDb } from "../lib/with-auth";
import * as userService from "../services/user";
import {
  parseUserLanguagePreference,
  setUserLanguagePreference,
} from "../services/user-language-preference";

export const usersRouter = new Hono<{ Bindings: RouteEnv }>();

usersRouter.get("/me", (c) =>
  withAuthedTenantDb(c, async (user) => {
    const globalDb = createGlobalDb(c.env.HYPERDRIVE, { schema: globalSchema });
    const row = await userService.getCurrentUser(globalDb, user.id);
    if (!row) return c.json({ error: "user not found" }, 404);
    return c.json(row);
  }),
);

usersRouter.put("/me/preferences/language", (c) =>
  withAuthedTenantDb(c, async (_user, db) => {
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
  withAuthedTenantDb(c, async (user) => {
    const globalDb = createGlobalDb(c.env.HYPERDRIVE, { schema: globalSchema });
    const row = await userService.getCurrentUser(globalDb, user.id);
    return c.json(row ? [row] : []);
  }),
);
