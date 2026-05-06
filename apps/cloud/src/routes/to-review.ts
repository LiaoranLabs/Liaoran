import { Hono } from "hono";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import * as liaoranService from "../services/liaoran";

export const toReviewRouter = new Hono<{ Bindings: RouteEnv }>();

// Mounted at /api/to-review. Sidebar badge counter.
toReviewRouter.get("/count", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const count = await liaoranService.countUnreviewedTasks(db);
    return c.json({ count });
  }),
);
