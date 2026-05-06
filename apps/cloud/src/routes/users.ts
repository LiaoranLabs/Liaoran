import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";
import * as control from "../db/control/schema";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import * as userService from "../services/user";

export const usersRouter = new Hono<{ Bindings: RouteEnv }>();

usersRouter.get("/me", (c) =>
  withAuthedUserDb(c, async (user) => {
    const ctrl = drizzle(c.env.liaoran_control, { schema: control });
    const row = await userService.getCurrentUser(ctrl, user.id);
    if (!row) return c.json({ error: "user not found" }, 404);
    return c.json(row);
  }),
);
