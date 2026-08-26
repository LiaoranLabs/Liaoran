import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";
import * as control from "../db/control/schema";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import * as userService from "../services/user";
import {
  parseUserLanguagePreference,
  setUserLanguagePreference,
} from "../services/user-language-preference";

export const usersRouter = new Hono<{ Bindings: RouteEnv }>();

usersRouter.get("/me", (c) =>
  withAuthedUserDb(c, async (user) => {
    const ctrl = drizzle(c.env.liaoran_control, { schema: control });
    const row = await userService.getCurrentUser(ctrl, user.id);
    if (!row) return c.json({ error: "user not found" }, 404);
    return c.json(row);
  }),
);

usersRouter.put("/me/preferences/language", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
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

// List users for member assignment. Per-user-D1 only knows about the
// authed user (humans live in the control DB; bots are agents). Surface
// just the current user so apps/web's assignee-picker has a non-empty
// list without paraphrasing apps/server's full project-scoped merge.
usersRouter.get("/", (c) =>
  withAuthedUserDb(c, async (user) => {
    const ctrl = drizzle(c.env.liaoran_control, { schema: control });
    const row = await userService.getCurrentUser(ctrl, user.id);
    return c.json(row ? [row] : []);
  }),
);
