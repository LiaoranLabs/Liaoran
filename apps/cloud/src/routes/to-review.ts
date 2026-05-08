import { Hono } from "hono";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import * as clarifyService from "../services/clarify";

export const toReviewRouter = new Hono<{ Bindings: RouteEnv }>();

// Mounted at /api/to-review. Sidebar badge counter.
toReviewRouter.get("/count", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const count = await clarifyService.countUnreviewedTasks(db);
    return c.json({ count });
  }),
);
