import { Hono } from "hono";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import * as agentReviewService from "../services/agent-review";

export const toReviewRouter = new Hono<{ Bindings: RouteEnv }>();

// Mounted at /api/to-review. Sidebar badge counter.
toReviewRouter.get("/count", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const count = await agentReviewService.countUnreviewedTasks(db);
    return c.json({ count });
  }),
);
